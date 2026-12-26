import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Layout, LayoutService } from '../layout.service';

/** Bouton des paramètres et sa fenêtre. */
@Component({
  selector: 'app-settings',
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent {
  private readonly layoutService = inject(LayoutService);
  readonly layout = this.layoutService.layout;
  readonly layouts: { id: Layout; name: string; description: string }[] = [
    {
      id: 'table',
      name: 'Tableau',
      description: 'Tes titres likés en lignes, les playlists de ton choix en colonnes.',
    },
    {
      id: 'focus',
      name: 'Titre par titre',
      description: 'Le titre sélectionné ou en cours de lecture, face à toutes tes playlists.',
    },
  ];

  choose(layout: Layout, dialog: HTMLDialogElement): void {
    dialog.close();
    this.layoutService.choose(layout);
  }
}
