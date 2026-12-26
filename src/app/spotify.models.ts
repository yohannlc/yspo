/** Page de résultats renvoyée par l'API Spotify. */
export interface SpotifyPage<T> {
  items: (T | null)[];
  next: string | null;
  total: number;
}

export interface SpotifyImage {
  url: string;
  width: number | null;
  height: number | null;
}

export interface SpotifyUser {
  id: string;
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  owner: SpotifyUser;
  images: SpotifyImage[] | null;
  /** Version de la playlist, différente après chaque modification. */
  snapshot_id?: string;
}

export interface SpotifyTrack {
  /** null pour les fichiers locaux. */
  id: string | null;
  name: string;
  artists?: { name: string }[];
  album?: { images?: SpotifyImage[] };
  external_urls?: { spotify?: string };
  duration_ms?: number;
  /** `isrc` identifie l'enregistrement, quelle que soit l'édition. */
  external_ids?: { isrc?: string } | null;
}

export interface SpotifySavedTrack {
  track: SpotifyTrack | null;
}

export interface SpotifyPlaylistItem {
  item?: SpotifyTrack | null;
  /** Ancien nom de `item`, déprécié par Spotify en 2026. */
  track?: SpotifyTrack | null;
}

export interface SpotifyPlayingItem extends SpotifyTrack {
  type?: string;
  duration_ms: number;
  /** Titre demandé, quand Spotify en joue une autre version disponible dans le pays. */
  linked_from?: { id: string } | null;
}

/** État de lecture de l'utilisateur, tous appareils confondus (Spotify Connect). */
export interface SpotifyPlaybackState {
  is_playing: boolean;
  progress_ms?: number | null;
  /** Titre ou épisode de podcast en cours ; null par exemple pendant une publicité. */
  item?: SpotifyPlayingItem | null;
  device: {
    id: string | null;
    name: string;
    is_restricted: boolean;
    /** « Computer », « Smartphone », « Speaker »… */
    type?: string;
    volume_percent?: number | null;
    /** false par exemple sur un téléphone, dont le volume ne se règle pas à distance. */
    supports_volume?: boolean;
  } | null;
}

/** Playlist telle qu'affichée dans l'application. */
export interface Playlist {
  id: string;
  name: string;
  image: string;
  snapshotId?: string;
}

/** Ensemble de playlists à afficher d'un clic, dans l'ordre des colonnes. */
export interface PlaylistGroup {
  name: string;
  ids: string[];
  collapsed?: boolean;
}

/** De quoi reconnaître un titre. */
export interface TrackRef {
  /** Vide si le titre n'est pas modifiable (fichier local ou titre retiré). */
  id: string;
  /**
   * Repères de l'enregistrement. Spotify donne un id différent à chaque édition d'un même
   * enregistrement (single, album, réédition), et peut en jouer une autre que celle demandée.
   */
  keys?: string[];
}

/** Titre tel qu'affiché dans l'application. */
export interface Track extends TrackRef {
  name: string;
  artist: string;
  albumImage: string;
  songUrl: string;
}

/**
 * Choisit la plus petite image d'au moins `minWidth` pixels, pour ne pas
 * télécharger une pochette de 640px affichée en 50px.
 */
export function pickImage(images: SpotifyImage[] | null | undefined, minWidth = 64): string {
  if (!images?.length) return '';
  const candidates = images
    .filter((image) => (image.width ?? 0) >= minWidth)
    .sort((a, b) => a.width! - b.width!);
  return (candidates[0] ?? images[0]).url;
}

/** Repères communs à toutes les éditions d'un même enregistrement. */
export function recordingKeys(track: SpotifyTrack | null | undefined): string[] {
  const keys: string[] = [];
  const isrc = track?.external_ids?.isrc;
  if (isrc) keys.push(`isrc:${isrc.toUpperCase()}`);
  // Spotify ne donne pas toujours l'ISRC. La durée distingue les versions longues ou live.
  if (track?.name && track.artists?.length && track.duration_ms) {
    const names = [track.name, ...track.artists.map(({ name }) => name)];
    keys.push([...names, Math.round(track.duration_ms / 1000)].join('|').toLowerCase());
  }
  return keys;
}

/** Même titre, éventuellement dans une autre édition. */
export function isSameTrack(a: TrackRef | null | undefined, b: TrackRef | null | undefined): boolean {
  if (!a?.id || !b?.id) return false;
  return a.id === b.id || !!a.keys?.some((key) => b.keys?.includes(key));
}

export function toTrack(track: SpotifyTrack | null | undefined): Track {
  return {
    id: track?.id ?? '',
    keys: recordingKeys(track),
    name: track?.name || 'Titre indisponible',
    artist: track?.artists?.map((artist) => artist.name).join(', ') || 'Artiste inconnu',
    albumImage: pickImage(track?.album?.images),
    songUrl: track?.id
      ? track.external_urls?.spotify ?? `https://open.spotify.com/track/${track.id}`
      : '',
  };
}
