import { Injectable, inject, signal } from '@angular/core';
import { finalize, reduce } from 'rxjs';
import { OWN_PLAYLISTS_KEY, ownPlaylistPages } from './playlist-list';
import { Playlist } from './spotify.models';
import { SpotifyService } from './spotify.service';

/** Playlists de l'utilisateur, retenues d'une visite à l'autre pour s'afficher sans attendre Spotify. */
@Injectable({ providedIn: 'root' })
export class OwnPlaylistsService {
  private readonly spotify = inject(SpotifyService);
  private isRefreshing = false;

  private readonly known = signal<Playlist[] | null>(readKnown());
  /** Dernière liste connue, null si elle n'a jamais été lue. */
  readonly playlists = this.known.asReadonly();
  private readonly fresh = signal(false);
  /** La liste a été relue depuis Spotify : les versions des playlists sont à jour. */
  readonly isFresh = this.fresh.asReadonly();
  /** La dernière lecture a échoué. */
  readonly hasError = signal(false);

  /** Relit la liste ; celle déjà connue reste affichée en attendant. */
  refresh(): void {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    this.hasError.set(false);
    // La liste n'est remplacée qu'une fois complète, pour ne pas en perdre la fin en cours de route.
    ownPlaylistPages(this.spotify)
      .pipe(
        reduce((all, page) => [...all, ...page], [] as Playlist[]),
        finalize(() => (this.isRefreshing = false))
      )
      .subscribe({
        next: (playlists) => {
          this.keep(playlists);
          this.fresh.set(true);
        },
        error: (error) => {
          console.error('Erreur lors de la récupération des playlists', error);
          this.hasError.set(true);
        },
      });
  }

  private keep(playlists: Playlist[]): void {
    const text = JSON.stringify(playlists);
    if (text === JSON.stringify(this.known())) return;
    this.known.set(playlists);
    try {
      localStorage.setItem(OWN_PLAYLISTS_KEY, text);
    } catch (error) {
      console.warn('Liste des playlists non retenue : stockage plein', error);
    }
  }
}

function readKnown(): Playlist[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(OWN_PLAYLISTS_KEY) ?? 'null');
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
