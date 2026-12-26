import { Injectable, inject, signal } from '@angular/core';
import { EMPTY, Subject, catchError, expand, finalize, mergeMap, tap } from 'rxjs';
import { Playlist, TrackRef, recordingKeys } from './spotify.models';
import { SpotifyService } from './spotify.service';

export type LoadStatus = 'loading' | 'loaded' | 'error';

/** Playlists lues en même temps : au-delà, Spotify limite vite les requêtes. */
const MAX_PARALLEL_LOADS = 4;
const CACHE_PREFIX = 'playlistContent:';

type Contents = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * Sait quels titres contient chaque playlist, et les ajoute ou les retire.
 * Partagé par les deux présentations : passer de l'une à l'autre ne recharge rien.
 */
@Injectable({ providedIn: 'root' })
export class PlaylistContentService {
  private readonly api = inject(SpotifyService);

  /** État de chargement du contenu de chaque playlist, par id. */
  readonly status = signal<ReadonlyMap<string, LoadStatus>>(new Map());
  readonly updateError = signal<string | null>(null);

  /** Titres de chaque playlist, et ceux dont la modification est en cours d'envoi. */
  private readonly contents = signal<Contents>(new Map());
  private readonly pending = signal<Contents>(new Map());

  /** Version de chaque playlist lors de sa dernière lecture. */
  private readonly snapshots = new Map<string, string | undefined>();
  private readonly requests = new Subject<string>();
  /** Ids des éditions connues de chaque enregistrement, par repère. */
  private readonly editions = new Map<string, Set<string>>();

  constructor() {
    this.requests.pipe(mergeMap((id) => this.fetch(id), MAX_PARALLEL_LOADS)).subscribe();
  }

  /** Lit les playlists inconnues, en échec, ou modifiées depuis leur dernière lecture. */
  load(playlists: Playlist[]): void {
    for (const { id, snapshotId } of playlists) {
      const status = this.status().get(id);
      const isKnown = status && this.snapshots.get(id) === snapshotId;
      if (status === 'loading' || (isKnown && status === 'loaded')) continue;

      this.snapshots.set(id, snapshotId);
      const cached = readCache(id, snapshotId);
      if (cached && !this.pending().get(id)?.size) {
        cached.forEach((track) => this.addEdition(track));
        this.setContent(id, new Set(cached.map((track) => track.id)));
        this.setStatus(id, 'loaded');
      } else {
        this.reload(id);
      }
    }
  }

  reload(playlistId: string): void {
    this.setStatus(playlistId, 'loading');
    this.requests.next(playlistId);
  }

  /** La playlist contient-elle ce titre, dans cette édition ou une autre ? */
  has(playlistId: string, track: TrackRef | null): boolean {
    return this.editionsIn(this.contents(), playlistId, track).length > 0;
  }

  /**
   * Un titre n'est modifiable qu'une fois la playlist entièrement chargée (sinon un
   * titre déjà présent paraît absent et serait ajouté en double), et tant qu'aucune
   * modification n'est en cours d'envoi pour ce même titre.
   */
  isLocked(playlistId: string, track: TrackRef | null): boolean {
    return (
      !track?.id ||
      this.status().get(playlistId) !== 'loaded' ||
      this.editionsIn(this.pending(), playlistId, track).length > 0
    );
  }

  toggle(playlistId: string, track: TrackRef, present: boolean): void {
    if (this.isLocked(playlistId, track) || this.has(playlistId, track) === present) return;

    this.addEdition(track);
    // La playlist peut contenir une autre édition que celle affichée : c'est elle qu'on retire.
    const ids = present ? [track.id] : this.editionsIn(this.contents(), playlistId, track);

    this.updateError.set(null);
    localStorage.removeItem(CACHE_PREFIX + playlistId);
    this.pending.update((all) => withTracks(all, playlistId, ids, true));
    // Mise à jour immédiate de l'affichage, annulée si Spotify refuse.
    this.contents.update((all) => withTracks(all, playlistId, ids, present));

    const request$ = present
      ? this.api.addTrackToPlaylist(playlistId, track.id)
      : this.api.removeTracksFromPlaylist(playlistId, ids);

    request$
      .pipe(finalize(() => this.pending.update((all) => withTracks(all, playlistId, ids, false))))
      .subscribe({
        error: (error) => {
          console.error('Erreur lors de la modification de la playlist', error);
          this.contents.update((all) => withTracks(all, playlistId, ids, !present));
          this.updateError.set("La modification de la playlist n'a pas été enregistrée.");
        },
      });
  }

  private fetch(playlistId: string) {
    const snapshotId = this.snapshots.get(playlistId);
    // Spotify peut répondre sans les modifications encore en cours d'envoi : on garde leur
    // état affiché. Il ne peut pas y en avoir de nouvelles pendant la lecture.
    const unsure = [...(this.pending().get(playlistId) ?? [])];
    const loaded = new Set<string>();
    const tracks: TrackRef[] = [];

    return this.api.getPlaylistItems(playlistId, null).pipe(
      expand(({ next }) => (next ? this.api.getPlaylistItems(playlistId, next) : EMPTY)),
      tap({
        next: ({ items }) => {
          for (const entry of items) {
            const item = entry?.item ?? entry?.track;
            if (!item?.id || loaded.has(item.id)) continue;
            const track = { id: item.id, keys: recordingKeys(item) };
            loaded.add(track.id);
            tracks.push(track);
            this.addEdition(track);
          }
          this.setContent(playlistId, new Set([...(this.contents().get(playlistId) ?? []), ...loaded]));
        },
        complete: () => {
          for (const id of unsure) {
            if (this.contents().get(playlistId)?.has(id)) loaded.add(id);
            else loaded.delete(id);
          }
          this.setContent(playlistId, loaded);
          this.setStatus(playlistId, 'loaded');
          if (!unsure.length) writeCache(playlistId, snapshotId, tracks);
        },
      }),
      catchError((error) => {
        console.error(`Erreur lors du chargement de la playlist ${playlistId}`, error);
        this.setStatus(playlistId, 'error');
        return EMPTY;
      })
    );
  }

  private addEdition({ id, keys }: TrackRef): void {
    for (const key of keys ?? []) {
      const ids = this.editions.get(key);
      if (ids) ids.add(id);
      else this.editions.set(key, new Set([id]));
    }
  }

  /** Ids sous lesquels le titre figure dans la playlist. */
  private editionsIn(all: Contents, playlistId: string, track: TrackRef | null): string[] {
    const content = all.get(playlistId);
    if (!content || !track?.id) return [];
    const ids = new Set([track.id]);
    for (const key of track.keys ?? []) this.editions.get(key)?.forEach((id) => ids.add(id));
    return [...ids].filter((id) => content.has(id));
  }

  private setContent(playlistId: string, trackIds: ReadonlySet<string>): void {
    this.contents.update((all) => new Map(all).set(playlistId, trackIds));
  }

  private setStatus(playlistId: string, status: LoadStatus): void {
    this.status.update((all) => new Map(all).set(playlistId, status));
  }
}

function withTracks(all: Contents, playlistId: string, ids: string[], present: boolean): Contents {
  const tracks = new Set(all.get(playlistId));
  for (const id of ids) {
    if (present) tracks.add(id);
    else tracks.delete(id);
  }
  return new Map(all).set(playlistId, tracks);
}

/** Contenu enregistré dans le navigateur, s'il correspond à la version actuelle de la playlist. */
function readCache(playlistId: string, snapshotId: string | undefined): TrackRef[] | null {
  if (!snapshotId) return null;
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_PREFIX + playlistId) ?? 'null');
    // Les anciens enregistrements n'ont que des ids, sans `tracks` : la playlist est alors relue.
    return cached?.snapshotId === snapshotId && Array.isArray(cached.tracks) ? cached.tracks : null;
  } catch {
    return null;
  }
}

function writeCache(playlistId: string, snapshotId: string | undefined, tracks: TrackRef[]): void {
  if (!snapshotId) return;
  try {
    localStorage.setItem(CACHE_PREFIX + playlistId, JSON.stringify({ snapshotId, tracks }));
  } catch {
    // Stockage plein : la playlist sera simplement relue la prochaine fois.
  }
}
