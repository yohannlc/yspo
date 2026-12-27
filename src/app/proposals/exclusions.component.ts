import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, concatMap, defer } from 'rxjs';
import { CoverComponent } from '../playlist-menu/cover.component';
import { OwnPlaylistsService } from '../own-playlists.service';
import { ORDER_KEY, readGroups, readStrings, searchEntries, toEntries } from '../playlist-list';
import { Playlist } from '../spotify.models';
import { ExcludedPlaylist, ProposalsService } from './proposals.service';

/** Bouton et fenêtre des playlists que l'IA ne doit pas proposer. */
@Component({
  selector: 'app-exclusions',
  templateUrl: './exclusions.component.html',
  styleUrl: './exclusions.component.css',
  standalone: true,
  imports: [CoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExclusionsComponent implements OnInit {
  private readonly api = inject(ProposalsService);
  private readonly ownPlaylists = inject(OwnPlaylistsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly excluded = signal<ExcludedPlaylist[]>([]);
  private readonly areExclusionsLoaded = signal(false);
  readonly isReady = computed(() => this.areExclusionsLoaded() && !!this.ownPlaylists.playlists());

  private readonly hasExclusionsError = signal(false);
  /** Si la liste est déjà connue, ne pas pouvoir la mettre à jour n'empêche pas de choisir. */
  readonly hasError = computed(
    () => this.hasExclusionsError() || (this.ownPlaylists.hasError() && !this.ownPlaylists.playlists())
  );
  /** Message affiché quand un choix n'a pas pu être enregistré. */
  readonly saveError = signal<string | null>(null);
  readonly search = signal('');

  private readonly excludedIds = computed(() => new Set(this.excluded().map(({ id }) => id)));
  /** Dans l'ordre choisi par l'utilisateur, suivies des exclusions qui ne sont plus dans ses playlists. */
  readonly shown = computed(() => {
    const playlists = this.ownPlaylists.playlists() ?? [];
    const known = new Set(playlists.map(({ id }) => id));
    const missing = this.excluded().filter(({ id }) => !known.has(id));
    const all = [...playlists, ...missing.map((playlist) => ({ ...playlist, image: '' }))];
    const entries = searchEntries(toEntries(all, readGroups(), readStrings(ORDER_KEY)), this.search());
    // Une playlist peut être dans plusieurs groupes
    return [...new Set(entries.flatMap(({ playlists }) => playlists))];
  });

  /** Un enregistrement à la fois : cocher puis décocher vite doit arriver dans cet ordre. */
  private readonly saves = new Subject<{ playlist: ExcludedPlaylist; exclude: boolean }>();

  constructor() {
    // Pas d'arrêt avec le composant : changer de présentation ne doit pas annuler un choix.
    this.saves
      .pipe(
        concatMap(({ playlist, exclude }) =>
          defer(() => (exclude ? this.api.exclude(playlist) : this.api.include(playlist.id))).pipe(
            catchError((error) => {
              console.error('Exclusion non enregistrée', error);
              this.setExcluded(playlist, !exclude);
              this.saveError.set(`Le choix pour « ${playlist.name} » n'a pas pu être enregistré.`);
              return EMPTY;
            })
          )
        )
      )
      .subscribe();
  }

  ngOnInit(): void {
    this.loadExclusions();
  }

  /** La liste des playlists est mise à jour à chaque ouverture, et ce qui a échoué est relu. */
  open(dialog: HTMLDialogElement): void {
    this.search.set('');
    this.saveError.set(null);
    dialog.showModal();
    this.load();
  }

  /** Ne renvoie rien : Angular annulerait le clic sur `false`, et les cases ne se cocheraient pas. */
  closeIfOutside(event: Event, dialog: HTMLDialogElement): void {
    if (event.target === dialog) dialog.close();
  }

  load(): void {
    this.hasExclusionsError.set(false);
    if (!this.areExclusionsLoaded()) this.loadExclusions();
    this.ownPlaylists.refresh();
  }

  isExcluded(id: string): boolean {
    return this.excludedIds().has(id);
  }

  /** Affiche le choix tout de suite, et revient en arrière s'il n'a pas pu être enregistré. */
  toggle({ id, name }: Playlist, exclude: boolean): void {
    this.saveError.set(null);
    this.setExcluded({ id, name }, exclude);
    this.saves.next({ playlist: { id, name }, exclude });
  }

  private setExcluded(playlist: ExcludedPlaylist, exclude: boolean): void {
    this.excluded.update((excluded) => {
      const others = excluded.filter(({ id }) => id !== playlist.id);
      return exclude ? [...others, playlist] : others;
    });
  }

  private loadExclusions(): void {
    this.api
      .getExcluded()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (excluded) => {
          this.excluded.set(excluded);
          this.areExclusionsLoaded.set(true);
        },
        error: (error) => {
          console.error('Erreur lors de la récupération des playlists exclues', error);
          this.hasExclusionsError.set(true);
        },
      });
  }
}
