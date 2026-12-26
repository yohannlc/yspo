import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CoverComponent } from '../playlist-menu/cover.component';
import { MenuOption, PlaylistMenuComponent } from '../playlist-menu/playlist-menu.component';
import { Playlist } from '../spotify.models';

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
  readonly playlists = input<Playlist[]>([]);
  /** Id de la playlist affichée ; vide pour les titres likés. */
  readonly source = input('');
  readonly sourceChange = output<string>();

  readonly sources = computed<MenuOption[]>(() => [LIKED, ...this.playlists()]);
  readonly current = computed(() => this.sources().find(({ id }) => id === this.source()) ?? LIKED);

  choose(id: string): void {
    if (id !== this.source()) this.sourceChange.emit(id);
  }
}
