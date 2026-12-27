import { Injectable, signal } from '@angular/core';
import { environment } from '../environments/environment';

/**
 * `table` : titres en lignes et playlists en colonnes. `focus` : un titre à la fois.
 * `proposals` : playlists proposées par l'IA, à noter.
 */
export type Layout = 'table' | 'focus' | 'proposals';

/** Les propositions sont dans la base locale, absente du site en ligne. */
export const LAYOUTS: Layout[] = environment.proposalsUrl ? ['table', 'focus', 'proposals'] : ['table', 'focus'];

const LAYOUT_KEY = 'layout';

/** Présentation choisie dans les paramètres, retenue d'une visite à l'autre. */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly current = signal<Layout>(
    LAYOUTS.find((layout) => layout === localStorage.getItem(LAYOUT_KEY)) ?? 'table'
  );
  readonly layout = this.current.asReadonly();

  choose(layout: Layout): void {
    localStorage.setItem(LAYOUT_KEY, layout);
    this.current.set(layout);
  }
}
