import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  concat,
  debounceTime,
  defer,
  exhaustMap,
  filter,
  fromEvent,
  ignoreElements,
  merge,
  switchMap,
  tap,
  timer,
} from 'rxjs';
import { SpotifyPlaybackState, Track, toTrack } from './spotify.models';
import { SpotifyService } from './spotify.service';

/** Spotify ne prévient pas des changements de titre : on lui demande régulièrement. */
export const POLL_INTERVAL_MS = 5000;
/** Temps laissé à Spotify pour appliquer une commande avant de relire son état. */
export const COMMAND_DELAY_MS = 600;
/** Pendant que le curseur du volume bouge, on n'envoie sa valeur que lorsqu'il s'arrête un instant. */
export const VOLUME_DELAY_MS = 250;
/** Nombre maximal de titres envoyés à la fois, pour que la lecture s'enchaîne. */
const MAX_QUEUED_TRACKS = 50;

/**
 * Suit et pilote la lecture sur l'appareil Spotify actif (téléphone, ordinateur, enceinte…).
 * À fournir par le composant qui l'utilise : le suivi s'arrête avec lui.
 */
@Injectable()
export class PlaybackService {
  private readonly api = inject(SpotifyService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<SpotifyPlaybackState | null>(null);
  readonly error = signal<string | null>(null);

  /** Titre en cours, même en pause ; null pour un podcast ou une publicité. */
  readonly track = computed<Track | null>(() => {
    const item = this.state()?.item;
    if (!item?.id || (item.type && item.type !== 'track')) return null;
    return { ...toTrack(item), id: item.linked_from?.id ?? item.id };
  });
  readonly isPlaying = computed(() => !!this.state()?.is_playing);
  readonly duration = computed(() => this.state()?.item?.duration_ms ?? 0);
  readonly canControl = computed(() => {
    const device = this.state()?.device;
    return !!device && !device.is_restricted;
  });

  readonly canSetVolume = computed(() => {
    const device = this.state()?.device;
    return this.canControl() && device?.supports_volume !== false && device?.volume_percent != null;
  });
  /** Volume demandé, tant que Spotify ne l'a pas confirmé. */
  private readonly requestedVolume = signal<number | null>(null);
  readonly volume = computed(() => this.requestedVolume() ?? this.state()?.device?.volume_percent ?? 0);
  private readonly volumeChanges = new Subject<number>();

  private readonly receivedAt = signal(0);
  private readonly now = signal(0);
  /** Position dans le titre, estimée entre deux réponses de Spotify. */
  readonly position = computed(() => {
    const elapsed = this.isPlaying() ? Math.max(0, this.now() - this.receivedAt()) : 0;
    return Math.min((this.state()?.progress_ms ?? 0) + elapsed, this.duration());
  });

  private readonly trackEnd = new Subject<number>();

  constructor() {
    merge(
      timer(0, POLL_INTERVAL_MS),
      fromEvent(document, 'visibilitychange'),
      this.trackEnd.pipe(switchMap((delay) => timer(delay)))
    )
      .pipe(
        filter(() => !document.hidden),
        // Une demande en attente n'est jamais remplacée : elle respecte peut-être un délai
        // imposé par Spotify.
        exhaustMap(() => this.refresh()),
        takeUntilDestroyed()
      )
      .subscribe();

    this.volumeChanges
      .pipe(
        debounceTime(VOLUME_DELAY_MS),
        switchMap((volume) =>
          concat(
            this.guard(this.api.setVolume(volume), 'Spotify a refusé de changer le volume de cet appareil.'),
            defer(() => {
              // Le curseur a pu bouger à nouveau entre-temps.
              if (this.requestedVolume() === volume) this.requestedVolume.set(null);
              return EMPTY;
            })
          )
        ),
        takeUntilDestroyed()
      )
      .subscribe();

    timer(0, 1000)
      .pipe(
        filter(() => this.isPlaying() && !document.hidden),
        takeUntilDestroyed()
      )
      .subscribe(() => this.now.set(Date.now()));
  }

  /** Lance le premier titre donné ; les suivants s'enchaînent. */
  playTracks(tracks: (Track | null)[]): Observable<never> {
    const ids = tracks.flatMap((track) => track?.id || []).slice(0, MAX_QUEUED_TRACKS);
    return this.command(this.api.play(ids, this.state()?.device?.id ?? null));
  }

  togglePlay(): void {
    const wasPlaying = this.isPlaying();
    // On fige la position affichée, qui sert de point de départ au nouvel état.
    const position = this.position();
    this.setState({ ...this.state()!, is_playing: !wasPlaying, progress_ms: position });
    this.run(wasPlaying ? this.api.pause() : this.api.play([], null));
  }

  skip(direction: 'next' | 'previous'): void {
    this.run(this.api.skip(direction));
  }

  seek(position: number): void {
    this.setState({ ...this.state()!, progress_ms: position });
    this.run(this.api.seek(position));
  }

  setVolume(percent: number): void {
    this.requestedVolume.set(percent);
    this.volumeChanges.next(percent);
  }

  private run(request$: Observable<unknown>): void {
    this.guard(request$, 'Spotify a refusé la commande. Le lecteur nécessite un compte Premium.')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();
  }

  /** Envoie la commande ; si Spotify la refuse, affiche le message et l'état réel. */
  private guard(request$: Observable<unknown>, message: string): Observable<never> {
    return this.command(request$).pipe(
      catchError((error) => {
        console.error('Commande de lecture refusée', error);
        this.error.set(message);
        return this.refresh();
      })
    );
  }

  /** Envoie la commande, puis relit l'état de la lecture. */
  private command(request$: Observable<unknown>): Observable<never> {
    this.error.set(null);
    return concat(
      request$.pipe(ignoreElements()),
      timer(COMMAND_DELAY_MS).pipe(switchMap(() => this.refresh()))
    );
  }

  private refresh(): Observable<never> {
    return this.api.getPlaybackState().pipe(
      tap((state) => this.setState(state)),
      ignoreElements(),
      catchError((error) => {
        // Erreur sans doute passagère : on garde l'état connu jusqu'à la prochaine demande.
        console.error('Lecture en cours inconnue', error);
        return EMPTY;
      })
    );
  }

  private setState(state: SpotifyPlaybackState | null): void {
    const now = Date.now();
    this.receivedAt.set(now);
    this.now.set(now);
    this.state.set(state);

    // Le titre se termine avant la prochaine demande : on l'avance pour afficher le suivant.
    const remaining = this.duration() - this.position();
    if (this.isPlaying() && remaining > 0 && remaining < POLL_INTERVAL_MS) {
      this.trackEnd.next(remaining + COMMAND_DELAY_MS);
    }
  }
}
