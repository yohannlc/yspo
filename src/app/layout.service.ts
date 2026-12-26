import { Injectable, signal } from '@angular/core';

/** `table` : titres en lignes et playlists en colonnes. `focus` : un titre à la fois. */
export type Layout = 'table' | 'focus';

const LAYOUT_KEY = 'layout';

/** Présentation choisie dans les paramètres, retenue d'une visite à l'autre. */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly current = signal<Layout>(
    localStorage.getItem(LAYOUT_KEY) === 'focus' ? 'focus' : 'table'
  );
  readonly layout = this.current.asReadonly();

  choose(layout: Layout): void {
    localStorage.setItem(LAYOUT_KEY, layout);
    this.current.set(layout);
  }
}
