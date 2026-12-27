import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { normalize } from '../playlist-list';
import { CoverComponent } from './cover.component';

/** Choix proposé dans le menu ; `id` est vide pour les titres likés. */
export interface MenuOption {
  id: string;
  name: string;
  image: string;
  /** Précision affichée sous le nom. */
  detail?: string;
  /** Groupe de la playlist, qu'on peut aussi chercher. */
  group?: string;
}

const MENU_WIDTH_PX = 352;
/** Écart avec le bouton et avec le bord de la fenêtre. */
const MARGIN_PX = 8;
/** S'il reste moins de place sous le bouton, le menu s'ouvre du côté le plus grand. */
const COMFORTABLE_HEIGHT_PX = 320;

/**
 * Menu déroulant de playlists, avec une recherche. Il s'ouvre avec un bouton dont l'attribut
 * `popovertarget` vaut `menuId` ; un clic ailleurs ou Échap le ferme.
 */
@Component({
  selector: 'app-playlist-menu',
  templateUrl: './playlist-menu.component.html',
  styleUrl: './playlist-menu.component.css',
  standalone: true,
  imports: [CoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaylistMenuComponent {
  readonly menuId = input.required<string>();
  /** Bouton près duquel le menu s'ouvre. */
  readonly anchor = input.required<HTMLElement>();
  readonly label = input.required<string>();
  readonly options = input.required<MenuOption[]>();
  /** Choix actuel, coché. */
  readonly selected = input<string | null>(null);
  /** Laisse le menu ouvert après un choix, pour en faire plusieurs de suite. */
  readonly multiple = input(false);
  readonly chosen = output<string>();

  readonly search = signal('');
  /** Choix visé par les flèches du clavier. */
  readonly active = signal(0);
  readonly isOpen = signal(false);

  readonly shownOptions = computed(() => {
    const search = normalize(this.search());
    const matches = (name = '') => normalize(name).includes(search);
    const options = this.options();
    if (!search) return options;
    // Les playlists trouvées par leur nom d'abord, puis celles trouvées par leur groupe.
    return [
      ...options.filter(({ name }) => matches(name)),
      ...options.filter(({ name, group }) => !matches(name) && matches(group)),
    ];
  });
  readonly searchLabel = computed(() =>
    this.options().some(({ group }) => group) ? 'Rechercher une playlist ou un groupe' : 'Rechercher une playlist'
  );

  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');
  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');

  /** Avant l'ouverture : repart d'une recherche vide et place le menu près du bouton. */
  prepare(event: Event): void {
    const isOpening = (event as ToggleEvent).newState === 'open';
    this.isOpen.set(isOpening);
    if (!isOpening) return;

    this.clearSearch();
    this.active.set(Math.max(0, this.options().findIndex(({ id }) => id === this.selected())));
    this.place();
  }

  private place(): void {
    const { left, right, top, bottom } = this.anchor().getBoundingClientRect();
    const below = innerHeight - bottom;
    const isAbove = below < COMFORTABLE_HEIGHT_PX && top > below;
    const fits = left + MENU_WIDTH_PX + MARGIN_PX <= innerWidth;
    const style = this.menu().nativeElement.style;
    style.left = `${fits ? left : Math.max(MARGIN_PX, right - MENU_WIDTH_PX)}px`;
    style.top = isAbove ? 'auto' : `${bottom + MARGIN_PX}px`;
    style.bottom = isAbove ? `${innerHeight - top + MARGIN_PX}px` : 'auto';
    style.setProperty('--room', `${(isAbove ? top : below) - 2 * MARGIN_PX}px`);
  }

  /** Une fois le menu affiché, on montre le choix actuel. */
  revealActive(): void {
    this.menu().nativeElement.querySelectorAll('[role=option]')[this.active()]?.scrollIntoView({ block: 'nearest' });
  }

  setSearch(search: string): void {
    this.search.set(search);
    this.active.set(0);
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.update((index) => Math.max(0, Math.min(index + step, this.shownOptions().length - 1)));
      this.revealActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = this.shownOptions()[this.active()];
      if (option) this.choose(option.id);
    } else if (event.key === 'Escape') {
      // Échap ne ferme que le menu, pas la liste qui le contient.
      event.stopPropagation();
    }
  }

  choose(id: string): void {
    if (this.multiple()) {
      this.clearSearch();
      // Le choix cliqué va disparaître de la liste, et le focus avec lui.
      this.searchInput().nativeElement.focus();
    } else {
      this.menu().nativeElement.hidePopover();
    }
    this.chosen.emit(id);
  }

  private clearSearch(): void {
    this.searchInput().nativeElement.value = '';
    this.setSearch('');
  }
}
