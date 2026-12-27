import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, concatMap, defer, tap } from 'rxjs';
import { CoverComponent } from '../playlist-menu/cover.component';
import { OwnPlaylistsService } from '../own-playlists.service';
import { ORDER_KEY, readGroups, readStrings, searchEntries, toEntries } from '../playlist-list';
import { Playlist } from '../spotify.models';
import { ExcludedPlaylist, ProposalsService } from './proposals.service';

/** Pause dans la frappe après laquelle la description est enregistrée. */
const SAVE_DELAY_MS = 800;

/** Degrés de sélection, de 1 à 5. */
const SELECTIVITIES = ['Très large', 'Large', 'Normale', 'Serrée', 'Très serrée'];

type Status = 'saving' | 'saved' | 'error';

/** Onglet « Playlists » : la description de l'utilisateur, et ce que l'IA a compris de chaque playlist. */
@Component({
  selector: 'app-playlist-notes',
  templateUrl: './playlist-notes.component.html',
  styleUrl: './playlist-notes.component.css',
  standalone: true,
  imports: [CoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaylistNotesComponent implements OnInit {
  private readonly api = inject(ProposalsService);
  private readonly ownPlaylists = inject(OwnPlaylistsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly excluded = input<ExcludedPlaylist[]>([]);
  /** Texte cherché parmi les noms de playlists et de groupes. */
  readonly search = input('');

  readonly descriptions = signal<Record<string, string>>({});
  readonly summaries = signal<Record<string, string>>({});
  readonly selectivityLabels = SELECTIVITIES;
  readonly selectivities = signal<Record<string, number | null>>({});
  /** Playlists dont le dernier degré choisi n'a pas pu être enregistré. */
  readonly selectivityErrors = signal<Record<string, boolean>>({});
  readonly statuses = signal<Record<string, Status>>({});
  private readonly areNotesLoaded = signal(false);
  private readonly hasNotesError = signal(false);
  readonly isReady = computed(() => this.areNotesLoaded() && !!this.ownPlaylists.playlists());
  /** Si la liste est déjà connue, ne pas pouvoir la mettre à jour n'empêche pas de travailler. */
  readonly hasError = computed(
    () => this.hasNotesError() || (this.ownPlaylists.hasError() && !this.ownPlaylists.playlists())
  );

  /** Sections que l'utilisateur laisse dépliées, hors recherche. */
  private readonly unfolded = signal<Record<string, boolean>>({ 'À proposer': true });
  private readonly isSearching = computed(() => !!this.search().trim());

  /** Dans l'ordre choisi par l'utilisateur ; la recherche porte aussi sur le nom des groupes. */
  private readonly shown = computed(() => {
    const entries = searchEntries(toEntries(this.ownPlaylists.playlists() ?? [], readGroups(), readStrings(ORDER_KEY)), this.search());
    // Une playlist peut être dans plusieurs groupes
    return [...new Set(entries.flatMap(({ playlists }) => playlists))];
  });

  /** Les playlists exclues sont repliées, sauf pendant une recherche : les décrire ne sert pas aux propositions. */
  readonly sections = computed(() => {
    const excluded = new Set(this.excluded().map(({ id }) => id));
    return [
      { title: 'À proposer', playlists: this.shown().filter(({ id }) => !excluded.has(id)) },
      { title: 'Exclues', playlists: this.shown().filter(({ id }) => excluded.has(id)) },
    ]
      .filter(({ playlists }) => playlists.length)
      .map((section) => ({ ...section, isOpen: this.isSearching() || !!this.unfolded()[section.title] }));
  });

  /** Descriptions modifiées, pas encore envoyées. */
  private readonly pending = new Map<string, Playlist>();
  private timer?: ReturnType<typeof setTimeout>;
  /** Un enregistrement à la fois, pour que le dernier texte écrit soit bien celui qui reste. */
  private readonly saves = new Subject<{ playlist: Playlist; description: string }>();
  private readonly selectivitySaves = new Subject<{ playlist: Playlist; level: number | null; previous: number | null }>();

  constructor() {
    // Pas d'arrêt avec le composant : changer d'onglet ne doit pas perdre une description.
    this.saves
      .pipe(
        concatMap(({ playlist, description }) =>
          defer(() => this.api.describe(playlist, description)).pipe(
            tap({ complete: () => this.setStatus(playlist.id, 'saved') }),
            catchError((error) => {
              console.error('Description non enregistrée', error);
              this.setStatus(playlist.id, 'error');
              return EMPTY;
            })
          )
        )
      )
      .subscribe();
    this.selectivitySaves
      .pipe(
        concatMap(({ playlist, level, previous }) =>
          defer(() => this.api.setSelectivity(playlist, level)).pipe(
            catchError((error) => {
              console.error('Degré de sélection non enregistré', error);
              this.showSelectivity(playlist.id, previous);
              this.selectivityErrors.update((errors) => ({ ...errors, [playlist.id]: true }));
              return EMPTY;
            })
          )
        )
      )
      .subscribe();
    this.destroyRef.onDestroy(() => this.flush());
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.hasNotesError.set(false);
    this.ownPlaylists.refresh();
    if (this.areNotesLoaded()) return;
    this.api
      .getNotes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (notes) => {
          this.descriptions.set(Object.fromEntries(notes.map(({ id, description }) => [id, description])));
          this.summaries.set(Object.fromEntries(notes.map(({ id, summary }) => [id, summary])));
          this.selectivities.set(Object.fromEntries(notes.map(({ id, selectivity }) => [id, selectivity])));
          this.areNotesLoaded.set(true);
        },
        error: (error) => {
          console.error('Erreur lors de la récupération des descriptions', error);
          this.hasNotesError.set(true);
        },
      });
  }

  /** Pendant une recherche tout est déplié : ce n'est pas un choix à retenir. */
  onToggle(title: string, isOpen: boolean): void {
    if (this.isSearching() || !!this.unfolded()[title] === isOpen) return;
    this.unfolded.update((unfolded) => ({ ...unfolded, [title]: isOpen }));
  }

  edit(playlist: Playlist, description: string): void {
    this.descriptions.update((descriptions) => ({ ...descriptions, [playlist.id]: description }));
    this.pending.set(playlist.id, playlist);
    this.setStatus(playlist.id, 'saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** Enregistre sans attendre ce qui vient d'être écrit. */
  flush(): void {
    clearTimeout(this.timer);
    const playlists = [...this.pending.values()];
    this.pending.clear();
    for (const playlist of playlists) {
      this.saves.next({ playlist, description: this.descriptions()[playlist.id].trim() });
    }
  }

  retry(playlist: Playlist): void {
    this.edit(playlist, this.descriptions()[playlist.id]);
    this.flush();
  }

  /** Affiche le choix tout de suite, et remet l'ancien s'il n'a pas pu être enregistré. */
  select(playlist: Playlist, level: number | null): void {
    const previous = this.selectivities()[playlist.id] ?? null;
    this.selectivityErrors.update((errors) => ({ ...errors, [playlist.id]: false }));
    this.showSelectivity(playlist.id, level);
    this.selectivitySaves.next({ playlist, level, previous });
  }

  /** Ne renvoie rien : Angular annulerait le clic sur `false`, et le degré ne serait pas coché. */
  clearIfSame(playlist: Playlist, level: number): void {
    if (this.selectivities()[playlist.id] === level) this.select(playlist, null);
  }

  private showSelectivity(id: string, level: number | null): void {
    this.selectivities.update((selectivities) => ({ ...selectivities, [id]: level }));
  }

  private setStatus(id: string, status: Status): void {
    // Un texte plus récent attend encore : il n'est pas enregistré.
    if (status === 'saved' && this.pending.has(id)) return;
    this.statuses.update((statuses) => ({ ...statuses, [id]: status }));
  }
}
