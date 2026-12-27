import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';
import { Playlist, Track } from '../spotify.models';

/** De la plus sûre à la moins sûre. */
export const CONFIDENCES = ['forte', 'moyenne', 'faible'];
/** Essai des propositions demandées titre par titre (voir ai/server.mjs) ; les autres partent de 1. */
const ON_DEMAND_BATCH = 0;

/** Playlist proposée par l'IA pour un titre ; un titre peut en avoir plusieurs. */
export interface Proposal {
  id: number;
  track: Track;
  /** null, comme `playlist`, si aucune playlist ne convient. */
  playlistId: string | null;
  playlist: string | null;
  confidence: string;
  /** De 1 à 5 étoiles, null tant que la proposition n'est pas notée. */
  rating: number | null;
  /** Demandée depuis « Titre par titre », et non lors d'un essai. */
  isOnDemand?: boolean;
}

/** Playlist que l'IA ne doit pas proposer. */
export interface ExcludedPlaylist {
  id: string;
  name: string;
}

/** Ce qu'on sait d'une playlist, pour bien proposer. */
export interface PlaylistNote {
  id: string;
  /** Écrite par l'utilisateur. */
  description: string;
  /** Écrit par l'IA ; vide si elle n'a pas encore analysé la playlist. */
  summary: string;
  /** Degré de sélection choisi par l'utilisateur, de 1 (très large) à 5 (très serrée). */
  selectivity: number | null;
}

/** Ligne de la table `api.proposals` (voir db/init/schema.sql). */
interface ProposalRow {
  id: number;
  batch: number;
  track_id: string;
  track_name: string;
  artist: string;
  album_image: string;
  playlist_id: string | null;
  playlist_name: string | null;
  confidence: string;
  rating: number | null;
}

/** Propositions de la base locale, à travers PostgREST. */
@Injectable({ providedIn: 'root' })
export class ProposalsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.proposalsUrl}/proposals`;
  private readonly excludedUrl = `${environment.proposalsUrl}/excluded_playlists`;
  private readonly contentsUrl = `${environment.proposalsUrl}/playlist_contents`;
  private readonly notesUrl = `${environment.proposalsUrl}/playlist_notes`;

  /** Les dernières demandées titre par titre, puis le dernier essai en premier. */
  getAll(): Observable<Proposal[]> {
    return this.http.get<ProposalRow[]>(this.url, { params: { order: 'batch.desc,id' } }).pipe(
      map((rows) => rows.map(toProposal)),
      map((all) => [
        ...all.filter(({ isOnDemand }) => isOnDemand).reverse(),
        ...all.filter(({ isOnDemand }) => !isOnDemand),
      ])
    );
  }

  getForTrack(trackId: string): Observable<Proposal[]> {
    return this.http
      .get<ProposalRow[]>(this.url, { params: { track_id: `eq.${trackId}`, order: 'batch.desc,id' } })
      .pipe(map((rows) => rows.map(toProposal)));
  }

  /** Demande à l'IA où ranger le titre ; elle ne répond qu'une fois par titre, puis la base s'en souvient. */
  suggest({ id, name, artist, albumImage }: Track): Observable<Proposal[]> {
    return this.http
      .post<ProposalRow[]>(`${environment.aiUrl}/suggestions`, { id, name, artist, albumImage })
      .pipe(map((rows) => rows.map(toProposal)));
  }

  rate(id: number, rating: number | null): Observable<unknown> {
    return this.http.patch(this.url, { rating }, { params: { id: `eq.${id}` } });
  }

  getExcluded(): Observable<ExcludedPlaylist[]> {
    return this.http.get<ExcludedPlaylist[]>(this.excludedUrl, {
      params: { select: 'id:playlist_id,name:playlist_name' },
    });
  }

  /** Sans effet si la playlist est déjà exclue. */
  exclude({ id, name }: ExcludedPlaylist): Observable<unknown> {
    return this.http.post(
      this.excludedUrl,
      { playlist_id: id, playlist_name: name },
      { headers: { Prefer: 'resolution=ignore-duplicates' } }
    );
  }

  /** Permet à nouveau de proposer la playlist. */
  include(id: string): Observable<unknown> {
    return this.http.delete(this.excludedUrl, { params: { playlist_id: `eq.${id}` } });
  }

  getNotes(): Observable<PlaylistNote[]> {
    return this.http.get<PlaylistNote[]>(this.notesUrl, {
      params: { select: 'id:playlist_id,description,summary:ai_summary,selectivity' },
    });
  }

  /** Inscrit toutes les playlists, pour que l'IA les connaisse ; descriptions et résumés sont gardés. */
  register(playlists: ExcludedPlaylist[]): Observable<unknown> {
    return this.http.post(
      this.notesUrl,
      playlists.map(({ id, name }) => ({ playlist_id: id, playlist_name: name })),
      { headers: { Prefer: 'resolution=merge-duplicates' } }
    );
  }

  /** Version de chaque playlist dont les titres sont déjà dans la base. */
  getSnapshots(): Observable<{ id: string; snapshotId: string }[]> {
    return this.http.get<{ id: string; snapshotId: string }[]>(this.contentsUrl, {
      params: { select: 'id:playlist_id,snapshotId:snapshot_id' },
    });
  }

  /** Remplace les titres connus de la playlist. */
  saveContent({ id, name, snapshotId }: Playlist, tracks: Track[]): Observable<unknown> {
    return this.http.post(
      this.contentsUrl,
      {
        playlist_id: id,
        playlist_name: name,
        snapshot_id: snapshotId,
        tracks: tracks.map(({ id, name, artist, albumImage }) => ({ id, name, artist, image: albumImage })),
      },
      { headers: { Prefer: 'resolution=merge-duplicates' } }
    );
  }

  /** Enregistre le degré de sélection, ou l'efface avec null. */
  setSelectivity({ id, name }: ExcludedPlaylist, selectivity: number | null): Observable<unknown> {
    return this.http.post(
      this.notesUrl,
      { playlist_id: id, playlist_name: name, selectivity },
      { headers: { Prefer: 'resolution=merge-duplicates' } }
    );
  }

  /** Crée la note ou la met à jour, sans toucher au résumé de l'IA. */
  describe({ id, name }: ExcludedPlaylist, description: string): Observable<unknown> {
    return this.http.post(
      this.notesUrl,
      { playlist_id: id, playlist_name: name, description },
      { headers: { Prefer: 'resolution=merge-duplicates' } }
    );
  }
}

function toProposal(row: ProposalRow): Proposal {
  return {
    id: row.id,
    track: {
      id: row.track_id,
      name: row.track_name,
      artist: row.artist,
      albumImage: row.album_image,
      songUrl: `https://open.spotify.com/track/${row.track_id}`,
    },
    playlistId: row.playlist_id,
    playlist: row.playlist_name,
    confidence: row.confidence,
    rating: row.rating,
    isOnDemand: row.batch === ON_DEMAND_BATCH,
  };
}
