import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { LAYOUTS, Layout, LayoutService } from '../layout.service';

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
      id: 'table' as const,
      name: 'Tableau',
      description: 'Tes titres likés en lignes, les playlists de ton choix en colonnes.',
    },
    {
      id: 'focus' as const,
      name: 'Titre par titre',
      description: 'Le titre sélectionné ou en cours de lecture, face à toutes tes playlists.',
    },
    {
      id: 'proposals' as const,
      name: 'Propositions',
      description: "Les playlists proposées par l'IA pour tes titres, à noter sur 5 étoiles.",
    },
  ].filter(({ id }) => LAYOUTS.includes(id));

  choose(layout: Layout, dialog: HTMLDialogElement): void {
    dialog.close();
    this.layoutService.choose(layout);
  }
}
