import { animate, style, transition, trigger } from '@angular/animations';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, auditTime, catchError, map, mergeMap, range, takeUntil, tap } from 'rxjs';
import { PlaybackService } from '../playback.service';
import { PlayerComponent } from '../player/player.component';
import { ConfidenceComponent } from '../proposals/confidence.component';
import { SuggestionsService } from '../proposals/suggestions.service';
import { PlaylistContentService } from '../playlist-content.service';
import {
  ORDER_KEY,
  normalize,
  ownPlaylistPages,
  readGroups,
  readStrings,
  searchEntries,
  storeGroups,
  toEntries,
  toggleCollapsed,
} from '../playlist-list';
import { PrimengPlaylistComponent } from '../primeng-playlist/primeng-playlist.component';
import { SettingsComponent } from '../settings/settings.component';
import { SourcePickerComponent } from '../source-picker/source-picker.component';
import { Playlist, Track, isSameTrack, toTrack } from '../spotify.models';
import { SpotifyService, TRACKS_PAGE_SIZE } from '../spotify.service';

/** Pendant un défilement rapide, on ne charge les pages traversées que par intervalles. */
const SCROLL_LOAD_INTERVAL_MS = 150;
/** Pages chargées en même temps pour une recherche : au-delà, Spotify limite vite les requêtes. */
const MAX_PARALLEL_PAGES = 4;

/** Le lecteur monte du bas de l'écran en poussant les listes, et redescend de même. */
const playerHidden = style({ height: 0, marginTop: 0, opacity: 0 });
const playerAnimation = trigger('player', [
  transition(':enter', [playerHidden, animate('450ms cubic-bezier(0.22, 1, 0.36, 1)')]),
  transition(':leave', [animate('300ms ease-in-out', playerHidden)]),
]);

/**
 * Présentation « titre par titre » : une liste de titres et, à côté, toutes les playlists
 * avec un interrupteur qui indique si le titre visé s'y trouve.
 */
@Component({
  selector: 'app-focus-view',
  templateUrl: './focus-view.component.html',
  styleUrl: './focus-view.component.css',
  standalone: true,
  imports: [
    ConfidenceComponent,
    NgTemplateOutlet,
    PlayerComponent,
    PrimengPlaylistComponent,
    ScrollingModule,
    SettingsComponent,
    SourcePickerComponent,
  ],
  providers: [PlaybackService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [playerAnimation],
  host: {
    '(document:keydown)': 'onKeydown($event)',
    '(document:pointerdown)': 'onPointerdown()',
    '[@.disabled]': 'reducedMotion',
  },
})
export class FocusViewComponent implements OnInit, AfterViewInit {
  private readonly api = inject(SpotifyService);
  private readonly destroyRef = inject(DestroyRef);
  readonly contents = inject(PlaylistContentService);
  readonly playback = inject(PlaybackService);
  readonly suggestions = inject(SuggestionsService);

  readonly rowHeight = 64;
  readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Titre en lecture ou en pause ; une publicité est en lecture mais n'a pas de titre. */
  readonly isPlayerVisible = computed(() => {
    const state = this.playback.state();
    return !!state && (state.is_playing || !!state.item);
  });

  // --- TITRES ---

  /** Playlist dont on affiche les titres ; vide pour les titres likés. */
  readonly source = signal('');
  /** Une entrée par titre, null tant que sa page n'est pas chargée. */
  readonly tracks = signal<(Track | null)[]>([]);
  /** Titres retirés ici de la playlist affichée. */
  private readonly removed = signal<Track[]>([]);
  /**
   * Titres sans ceux retirés. Un titre revient à sa place si Spotify refuse le retrait, ou si
   * on le remet dans la playlist.
   */
  readonly listedTracks = computed(() =>
    this.removed().length ? this.tracks().filter((track) => !this.isRemoved(track)) : this.tracks()
  );
  readonly isLoaded = signal(false);
  readonly hasError = signal(false);
  readonly popupBlocked = signal(false);

  readonly trackSearch = signal('');
  readonly isSearching = computed(() => !!this.trackSearch().trim());
  /** Titres affichés : tous, ou ceux dont le titre et l'artiste contiennent chaque mot cherché. */
  readonly shownTracks = computed(() => {
    if (!this.isSearching()) return this.listedTracks();
    const words = normalize(this.trackSearch()).split(/\s+/);
    return this.listedTracks().filter((track) => {
      const text = track && normalize(`${track.name} ${track.artist}`);
      return !!text && words.every((word) => text.includes(word));
    });
  });
  readonly loadedCount = computed(() => this.tracks().filter((track) => track).length);

  /** Toute la liste a été demandée, pour une recherche. */
  private isLoadingAll = false;
  private readonly requestedPages = new Set<number>();
  private readonly sourceChanged = new Subject<void>();
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  // --- TITRE VISÉ ---

  /** Titre choisi dans la liste ; null pour suivre la lecture. */
  readonly selected = signal<Track | null>(null);
  /** Titre lancé depuis la liste, que Spotify n'annonce parfois qu'après quelques secondes. */
  private readonly launched = signal<Track | null>(null);
  /** Dernière place choisie dans la liste : un titre peut y figurer plusieurs fois. */
  private selectedIndex = 0;
  readonly target = computed(() => this.selected() ?? this.playback.track());
  readonly isTargetPlaying = computed(() => isSameTrack(this.target(), this.playback.track()));
  readonly isSameTrack = isSameTrack;

  // --- PLAYLISTS ---

  readonly playlists = signal<Playlist[]>([]);
  readonly arePlaylistsLoading = signal(false);
  readonly playlistsFailed = signal(false);
  readonly search = signal('');
  private readonly groups = signal(readGroups());
  private readonly order = signal(readStrings(ORDER_KEY));
  /** L'ordre et les groupes sont en cours de modification, à la place des interrupteurs. */
  readonly isEditing = signal(false);
  /** Même ordre et mêmes groupes que dans la présentation en tableau. */
  readonly entries = computed(() => toEntries(this.playlists(), this.groups(), this.order()));
  readonly visibleEntries = computed(() =>
    searchEntries(this.entries(), this.search()).filter(({ playlists }) => playlists.length)
  );

  /** Playlists dont le contenu n'est pas encore connu. */
  readonly remaining = computed(() => {
    const status = this.contents.status();
    return this.playlists().filter(({ id }) => status.get(id) === 'loading').length;
  });
  readonly containing = computed(() => {
    const target = this.target();
    return this.playlists().filter(({ id }) => this.contents.has(id, target)).length;
  });

  // --- PROPOSITIONS DE L'IA ---

  /** Ce que l'IA propose pour le titre visé ; null sans titre, ou si elle n'est pas disponible. */
  readonly suggestion = computed(() => {
    const id = this.target()?.id;
    return id && this.suggestions.isAvailable ? this.suggestions.get(id) : null;
  });
  /** Playlists proposées, sauf celles supprimées depuis. */
  readonly suggested = computed(() =>
    (this.suggestion()?.proposals ?? []).flatMap(({ playlistId, confidence }) => {
      const playlist = this.playlists().find(({ id }) => id === playlistId);
      return playlist ? [{ playlist, confidence }] : [];
    })
  );

  constructor() {
    effect(
      () => {
        const id = this.target()?.id;
        if (id) untracked(() => this.suggestions.load(id));
      },
      { allowSignalWrites: true }
    );
    // Dès que le titre lancé est en lecture, on suit celle-ci, qui passera aux suivants.
    effect(
      () => {
        const launched = this.launched();
        if (!launched || !isSameTrack(launched, this.playback.track())) return;
        this.launched.set(null);
        this.selected.update((selected) => (selected === launched ? null : selected));
      },
      { allowSignalWrites: true }
    );
  }

  ngOnInit(): void {
    this.loadPage(0);
    this.loadPlaylists();
  }

  ngAfterViewInit(): void {
    // La liste change de hauteur avec le lecteur, ce que le CDK ne détecte pas de lui-même.
    const resizes = new ResizeObserver(() => this.viewport().checkViewportSize());
    resizes.observe(this.viewport().elementRef.nativeElement);
    this.destroyRef.onDestroy(() => resizes.disconnect());

    this.viewport()
      .renderedRangeStream.pipe(auditTime(SCROLL_LOAD_INTERVAL_MS), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // Après une erreur, seul le bouton « Réessayer » relance le chargement.
        if (!this.hasError()) this.loadVisibleTracks();
      });
  }

  changeSource(source: string): void {
    this.sourceChanged.next();
    this.source.set(source);
    this.tracks.set([]);
    this.removed.set([]);
    this.isLoaded.set(false);
    this.hasError.set(false);
    this.requestedPages.clear();
    this.trackSearch.set('');
    this.isLoadingAll = false;
    this.viewport().scrollToOffset(0);
    this.loadPage(0);
  }

  /** Charge les pages affichées à l'écran qui ne l'ont pas encore été. */
  loadVisibleTracks(): void {
    this.hasError.set(false);
    if (this.needsAllTracks() && this.tracks().length) return this.loadAllTracks();
    const { start, end } = this.viewport().getRenderedRange();
    const lastPage = Math.floor(Math.max(start, end - 1) / TRACKS_PAGE_SIZE);
    for (let page = Math.floor(start / TRACKS_PAGE_SIZE); page <= lastPage; page++) this.loadPage(page);
  }

  /**
   * L'API Spotify ne sait pas chercher parmi les titres likés ni dans une playlist : on
   * charge donc toute la liste, une seule fois, pour y chercher ici.
   */
  searchTracks(search: string): void {
    this.trackSearch.set(search);
    this.viewport().scrollToOffset(0);
    if (this.isSearching()) this.loadAllTracks();
  }

  /**
   * Une playlist est aussi chargée en entier : en retirer un titre décale les suivants chez
   * Spotify, et une page demandée après coup en sauterait un.
   */
  private needsAllTracks(): boolean {
    return this.isSearching() || !!this.source();
  }

  private loadAllTracks(): void {
    // Sans la première page, le nombre de titres est inconnu : la recherche reprend à son arrivée.
    if (this.isLoadingAll || !this.tracks().length) return;
    this.isLoadingAll = true;
    range(0, Math.ceil(this.tracks().length / TRACKS_PAGE_SIZE))
      .pipe(
        mergeMap((page) => (this.hasError() ? EMPTY : this.requestPage(page)), MAX_PARALLEL_PAGES),
        takeUntil(this.sourceChanged),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe();
  }

  private loadPage(page: number): void {
    this.requestPage(page)
      .pipe(takeUntil(this.sourceChanged), takeUntilDestroyed(this.destroyRef))
      .subscribe();
  }

  /** Charge une page, sauf si elle l'a déjà été ou est en train de l'être. */
  private requestPage(page: number): Observable<unknown> {
    if (this.requestedPages.has(page)) return EMPTY;
    this.requestedPages.add(page);

    return this.fetchPage(page).pipe(
      tap(({ items, total }) => {
        this.isLoaded.set(true);
        this.tracks.update((current) => {
          // La liste prend sa taille définitive dès la première page.
          const tracks = current.length ? [...current] : new Array<Track | null>(total).fill(null);
          const offset = page * TRACKS_PAGE_SIZE;
          items.slice(0, tracks.length - offset).forEach((track, i) => (tracks[offset + i] = track));
          return tracks;
        });
        if (this.needsAllTracks()) this.loadAllTracks();
      }),
      catchError((error) => {
        console.error('Erreur lors de la récupération des titres', error);
        this.requestedPages.delete(page);
        this.isLoadingAll = false;
        this.hasError.set(true);
        return EMPTY;
      })
    );
  }

  private fetchPage(page: number): Observable<{ items: Track[]; total: number }> {
    const source = this.source();
    return source
      ? this.api.getPlaylistTracks(source, page).pipe(
          map(({ items, total }) => ({
            items: items.map((entry) => toTrack(entry?.item ?? entry?.track)),
            total,
          }))
        )
      : this.api.getUserLikedTracks(page).pipe(
          map(({ items, total }) => ({ items: items.map((entry) => toTrack(entry?.track)), total }))
        );
  }

  // --- SÉLECTION ---

  /** Vise ce titre ; revenir sur celui en cours de lecture reprend le suivi. */
  select(track: Track, index: number): void {
    this.selected.set(isSameTrack(track, this.playback.track()) ? null : track);
    this.selectedIndex = index;
  }

  /** Le titre visé vient d'être choisi avec les flèches : Entrée le lance. */
  hasJustMoved = false;

  /** Ne renvoie rien : Angular annulerait l'événement sur `false`, ce qui bloque le glisser-déposer. */
  onPointerdown(): void {
    this.hasJustMoved = false;
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && this.hasJustMoved) return this.playWithEnter(event);
    this.hasJustMoved = false;
    this.moveWithArrows(event);
  }

  /** Lance le titre visé, même si le focus est resté sur un bouton : celui-ci n'est pas activé. */
  private playWithEnter(event: KeyboardEvent): void {
    // Dans un formulaire, comme le nom d'un groupe, Entrée garde son rôle.
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('form'))) return;
    if (document.querySelector('dialog[open], :popover-open')) return;
    const index = this.targetIndex();
    const track = this.shownTracks()[index];
    if (!track) return;
    event.preventDefault();
    // Garder la touche enfoncée ne relance pas le titre en boucle.
    if (!event.repeat) this.play(event, track, index);
  }

  /** Les flèches haut et bas changent de titre, où que soit le focus dans la page. */
  private moveWithArrows(event: KeyboardEvent): void {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    // Une flèche déjà utilisée, par exemple pour déplacer une playlist, ne change pas de titre.
    if (!step || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    // La fenêtre des paramètres et la liste des playlists gardent leurs propres flèches.
    if (document.querySelector('dialog[open], :popover-open')) return;
    event.preventDefault();

    const tracks = this.shownTracks();
    let index = this.targetIndex();
    if (index < 0) {
      // Le titre visé vient d'être retiré : on part de sa place, prise par le suivant. S'il n'est
      // pas dans la liste, on part du premier affiché.
      index = this.isRemoved(this.target())
        ? this.selectedIndex - (step > 0 ? 1 : 0)
        : Math.ceil(this.viewport().measureScrollOffset('top') / this.rowHeight) - (step > 0 ? 1 : -1);
    }
    do index += step;
    while (tracks[index]?.id === '');
    if (index < 0 || index >= tracks.length) return;

    // Le focus resterait sinon sur l'ancienne ligne, que Entrée ou Espace sélectionnerait.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest('.row')) focused.blur();

    // Si la page n'est pas encore chargée, le défilement la demande.
    this.scrollTo(index);
    const track = tracks[index];
    if (!track) return;
    this.select(track, index);
    this.hasJustMoved = true;
  }

  /** Place du titre visé parmi les titres chargés, ou -1. */
  private targetIndex(): number {
    const target = this.target();
    const tracks = this.shownTracks();
    return isSameTrack(tracks[this.selectedIndex], target)
      ? this.selectedIndex
      : tracks.findIndex((track) => isSameTrack(track, target));
  }

  /** Défile juste assez pour que la ligne soit entièrement visible. */
  private scrollTo(index: number): void {
    const viewport = this.viewport();
    const top = index * this.rowHeight;
    const lowest = top + this.rowHeight - viewport.getViewportSize();
    const offset = viewport.measureScrollOffset('top');
    if (offset > top) viewport.scrollToOffset(top);
    else if (offset < lowest) viewport.scrollToOffset(lowest);
  }

  /** Ajoute ou retire le titre visé. Retiré de la playlist affichée, il quitte aussi la liste. */
  setPresence(playlistId: string, present: boolean): void {
    const target = this.target();
    if (!target) return;
    if (!present && playlistId === this.source()) {
      const index = this.targetIndex();
      if (index >= 0) this.selectedIndex = index;
      this.removed.update((removed) => [...removed, target]);
    }
    this.contents.toggle(playlistId, target, present);
  }

  private isRemoved(track: Track | null): boolean {
    return (
      this.removed().some((other) => isSameTrack(other, track)) && !this.contents.has(this.source(), track)
    );
  }

  /** Le titre visé est-il dans toutes ces playlists ? */
  isInAll(playlists: Playlist[]): boolean {
    const target = this.target();
    return playlists.every(({ id }) => this.contents.has(id, target));
  }

  isInSome(playlists: Playlist[]): boolean {
    const target = this.target();
    return playlists.some(({ id }) => this.contents.has(id, target));
  }

  /** Il faut que tout soit modifiable : une playlist pas encore lue serait sinon oubliée. */
  canToggleAll(playlists: Playlist[]): boolean {
    const target = this.target();
    return !playlists.some(({ id }) => this.contents.isLocked(id, target));
  }

  /** Ajoute le titre visé aux playlists où il manque, ou le retire de toutes. */
  toggleAll(playlists: Playlist[], present: boolean): void {
    const target = this.target();
    for (const { id } of playlists) {
      if (this.contents.has(id, target) !== present) this.setPresence(id, present);
    }
  }

  /** Replie ou déplie le groupe, ici comme dans l'éditeur et le tableau. */
  toggleCollapsed(name: string): void {
    this.groups.set(toggleCollapsed(this.groups(), name));
    storeGroups(this.groups());
  }

  /** Reprend l'ordre et les groupes, que l'éditeur a enregistrés dans le navigateur. */
  stopEditing(): void {
    this.groups.set(readGroups());
    this.order.set(readStrings(ORDER_KEY));
    this.isEditing.set(false);
  }

  loadPlaylists(): void {
    this.playlists.set([]);
    this.playlistsFailed.set(false);
    this.arePlaylistsLoading.set(true);
    ownPlaylistPages(this.api)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (playlists) => {
          this.playlists.update((current) => [...current, ...playlists]);
          this.contents.load(playlists);
        },
        error: (error) => {
          console.error('Erreur lors de la récupération des playlists', error);
          this.arePlaylistsLoading.set(false);
          this.playlistsFailed.set(true);
        },
        complete: () => this.arePlaylistsLoading.set(false),
      });
  }

  /** Demande à l'IA où ranger le titre visé ; sa réponse s'affichera en haut de la liste. */
  suggest(list: HTMLElement): void {
    const target = this.target();
    if (!target) return;
    this.suggestions.ask(target);
    list.scrollTo({ top: 0, behavior: this.reducedMotion ? 'auto' : 'smooth' });
  }

  // --- LECTURE ---

  /** Le lien reste un vrai lien : Ctrl+clic ou clic molette ouvrent Spotify comme d'habitude. */
  play(event: MouseEvent | KeyboardEvent, track: Track, index: number): void {
    if (!track.id || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    this.select(track, index);
    if (!this.playback.canControl()) return this.openInSpotify(track);

    this.playback
      .playTracks(this.shownTracks().slice(index))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        complete: () => this.launched.set(track),
        error: (error) => {
          console.error('Lecture à distance impossible', error);
          this.openInSpotify(track);
        },
      });
  }

  private openInSpotify(track: Track): void {
    const opened = window.open(track.songUrl, '_blank');
    if (opened) opened.opener = null;
    this.popupBlocked.set(!opened);
  }
}
