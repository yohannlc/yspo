import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CoverComponent } from '../playlist-menu/cover.component';
import { MenuOption, PlaylistMenuComponent } from '../playlist-menu/playlist-menu.component';
import { Entry } from '../playlist-list';

const LIKED: MenuOption = { id: '', name: 'Titres likés', image: '' };

/** Choix de la liste de titres à afficher : les titres likés ou une playlist. */
@Component({
  selector: 'app-source-picker',
  templateUrl: './source-picker.component.html',
  styleUrl: './source-picker.component.css',
  standalone: true,
  imports: [CoverComponent, PlaylistMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SourcePickerComponent {
  /** Groupes et playlists seules, de haut en bas. */
  readonly entries = input<Entry[]>([]);
  /** Id de la playlist affichée ; vide pour les titres likés. */
  readonly source = input('');
  readonly sourceChange = output<string>();

  readonly sources = computed<MenuOption[]>(() => {
    const options = this.entries().flatMap(({ group, playlists }) =>
      playlists.map(({ id, name, image }): [string, MenuOption] => [
        id,
        { id, name, image, group: group?.name, detail: group?.name },
      ])
    );
    // Une playlist rangée dans plusieurs groupes n'apparaît qu'une fois.
    return [LIKED, ...new Map(options).values()];
  });
  readonly current = computed(() => this.sources().find(({ id }) => id === this.source()) ?? LIKED);

  choose(id: string): void {
    if (id !== this.source()) this.sourceChange.emit(id);
  }
}
