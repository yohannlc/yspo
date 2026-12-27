import { EMPTY, Observable, defer, expand, map, switchMap } from 'rxjs';
import { Playlist, PlaylistGroup, SpotifyPlaylist, pickImage } from './spotify.models';
import { SpotifyService } from './spotify.service';

export const GROUPS_KEY = 'playlistGroups';
export const ORDER_KEY = 'playlistOrder';
/** Dernière liste connue des playlists de l'utilisateur. */
export const OWN_PLAYLISTS_KEY = 'ownPlaylists';
/** Préfixe des groupes dans l'ordre de la liste ; un id Spotify ne contient pas de « : ». */
export const GROUP_PREFIX = 'group:';
const MAX_PLAYLISTS = 200;

/** Élément de la liste : un groupe avec ses playlists, ou une playlist seule. */
export interface Entry {
  key: string;
  group?: PlaylistGroup;
  playlists: Playlist[];
}

/** Playlists de l'utilisateur, les seules qu'il peut modifier, page par page. */
export function ownPlaylistPages(api: SpotifyService): Observable<Playlist[]> {
  return defer(() => {
    let count = 0;
    // Le profil est nécessaire en premier, pour reconnaître les playlists de l'utilisateur.
    return api.getUserProfile().pipe(
      switchMap((user) =>
        api.getUserPlaylists(null).pipe(
          expand((page) => {
            count += toOwnPlaylists(page.items, user.id).length;
            return page.next && count < MAX_PLAYLISTS ? api.getUserPlaylists(page.next) : EMPTY;
          }),
          map((page) => toOwnPlaylists(page.items, user.id))
        )
      )
    );
  });
}

/** Groupes et playlists seules, de haut en bas. Ce qui n'a pas encore de place est en tête. */
export function toEntries(playlists: Playlist[], groups: PlaylistGroup[], order: string[]): Entry[] {
  const grouped = new Set(groups.flatMap(({ ids }) => ids));
  const byId = new Map(playlists.map((playlist) => [playlist.id, playlist]));
  const rank = new Map(order.map((key, index) => [key, index]));
  const rankOf = ({ key, group }: Entry) => rank.get(key) ?? (group ? -2 : -1);
  return [
    ...groups.map((group) => ({
      key: GROUP_PREFIX + group.name,
      group,
      playlists: group.ids.flatMap((id) => byId.get(id) ?? []),
    })),
    ...playlists
      .filter(({ id }) => !grouped.has(id))
      .map((playlist) => ({ key: playlist.id, playlists: [playlist] })),
  ].sort((a, b) => rankOf(a) - rankOf(b));
}

/**
 * Éléments contenant une playlist dont le nom correspond à la recherche. Si c'est le nom d'un
 * groupe qui correspond, toutes ses playlists sont gardées.
 */
export function searchEntries(entries: Entry[], search: string): Entry[] {
  if (!search) return entries;
  const matches = (name: string) => normalize(name).includes(normalize(search));
  return entries
    .map((entry) =>
      entry.group && matches(entry.group.name)
        ? entry
        : { ...entry, playlists: entry.playlists.filter(({ name }) => matches(name)) }
    )
    .filter(({ playlists }) => playlists.length);
}

export function readGroups(): PlaylistGroup[] {
  return readStored(GROUPS_KEY).filter(isGroup);
}

export function storeGroups(groups: PlaylistGroup[]): void {
  localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
}

/** Les mêmes groupes, celui nommé `name` passant de replié à déplié ou l'inverse. */
export function toggleCollapsed(groups: PlaylistGroup[], name: string): PlaylistGroup[] {
  return groups.map((group) => (group.name === name ? { ...group, collapsed: !group.collapsed } : group));
}

export function readStrings(key: string): string[] {
  return readStored(key).filter(isString);
}

function toOwnPlaylists(items: (SpotifyPlaylist | null)[], userId: string): Playlist[] {
  return items
    .filter((item): item is SpotifyPlaylist => item?.owner?.id === userId)
    .map((item) => ({
      id: item.id,
      name: item.name,
      image: pickImage(item.images),
      snapshotId: item.snapshot_id,
    }));
}

/** Pour chercher sans tenir compte des majuscules ni des accents. */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function readStored(key: string): unknown[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isGroup(value: unknown): value is PlaylistGroup {
  const group = value as PlaylistGroup | null;
  return isString(group?.name) && Array.isArray(group.ids) && group.ids.every(isString);
}
