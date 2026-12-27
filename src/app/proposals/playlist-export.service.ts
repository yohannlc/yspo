import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, Subject, catchError, concat, concatMap, defer, expand, forkJoin, from, map, range, reduce } from 'rxjs';
import { Playlist, SpotifyPlaylistItem, SpotifySavedTrack, Track, toTrack } from '../spotify.models';
import { SpotifyService, TRACKS_PAGE_SIZE } from '../spotify.service';
import { ProposalsService } from './proposals.service';

/** Les titres likés sont rangés avec les playlists, sous cet id. */
const LIKED = { id: 'liked', name: 'Titres likés', image: '' };

/** Recopie dans la base locale les titres likés, à ranger, et ceux des playlists, dont l'IA s'inspire. */
@Injectable({ providedIn: 'root' })
export class PlaylistExportService {
  private readonly api = inject(ProposalsService);
  private readonly spotify = inject(SpotifyService);
  private readonly requests = new Subject<Playlist[]>();

  constructor() {
    // Une copie à la fois : la suivante ne relira que ce qui a changé entre-temps.
    this.requests.pipe(concatMap((playlists) => this.exportChanged(playlists))).subscribe();
  }

  export(playlists: Playlist[]): void {
    this.requests.next(playlists);
  }

  private exportChanged(playlists: Playlist[]): Observable<unknown> {
    return forkJoin([this.api.getSnapshots(), this.api.getExcluded()]).pipe(
      concatMap(([snapshots, excluded]) => {
        const known = new Map(snapshots.map(({ id, snapshotId }) => [id, snapshotId]));
        const ignored = new Set(excluded.map(({ id }) => id));
        const changed = playlists.filter(
          ({ id, snapshotId }) => snapshotId && !ignored.has(id) && known.get(id) !== snapshotId
        );
        return concat(this.exportPlaylists(changed), this.exportLiked(known.get(LIKED.id)));
      }),
      catchError((error) => {
        console.error('Titres non recopiés', error);
        return EMPTY;
      })
    );
  }

  private exportPlaylists(playlists: Playlist[]): Observable<unknown> {
    // L'une après l'autre, pour ménager la limite d'appels de Spotify
    return from(playlists).pipe(
      concatMap((playlist) =>
        this.readTracks(playlist.id).pipe(
          concatMap((tracks) => this.api.saveContent(playlist, tracks)),
          catchError((error) => {
            console.error(`Titres de « ${playlist.name} » non recopiés`, error);
            return EMPTY;
          })
        )
      )
    );
  }

  /** Spotify ne donne pas de version pour les titres likés : leur nombre et le dernier ajouté en tiennent lieu. */
  private exportLiked(known: string | undefined): Observable<unknown> {
    return this.spotify.getUserLikedTracks(0).pipe(
      concatMap((first) => {
        const snapshotId = `${first.total}:${first.items[0]?.track?.id ?? ''}`;
        if (snapshotId === known) return EMPTY;
        const otherPages = Math.max(0, Math.ceil(first.total / TRACKS_PAGE_SIZE) - 1);
        return range(1, otherPages).pipe(
          concatMap((page) => this.spotify.getUserLikedTracks(page)),
          reduce((all, { items }) => [...all, ...items], first.items as (SpotifySavedTrack | null)[]),
          map((items) => items.map((entry) => toTrack(entry?.track)).filter((track) => track.id)),
          concatMap((tracks) => this.api.saveContent({ ...LIKED, snapshotId }, tracks))
        );
      })
    );
  }

  private readTracks(id: string): Observable<Track[]> {
    return defer(() => this.spotify.getPlaylistItems(id, null)).pipe(
      expand(({ next }) => (next ? this.spotify.getPlaylistItems(id, next) : EMPTY)),
      reduce((all, { items }) => [...all, ...items], [] as (SpotifyPlaylistItem | null)[]),
      map((items) => items.map((entry) => toTrack(entry?.item ?? entry?.track)).filter((track) => track.id))
    );
  }
}
