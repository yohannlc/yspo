import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OwnPlaylistsService } from '../own-playlists.service';
import { PlaylistContentService } from '../playlist-content.service';
import { PlaybackService } from '../playback.service';
import { PlayerComponent } from '../player/player.component';
import { SettingsComponent } from '../settings/settings.component';
import { Track, isSameTrack } from '../spotify.models';
import { ConfidenceComponent } from './confidence.component';
import { ExclusionsComponent } from './exclusions.component';
import { PlaylistExportService } from './playlist-export.service';
import { PlaylistNotesComponent } from './playlist-notes.component';
import { CONFIDENCES, Proposal, ProposalsService } from './proposals.service';

/** Présentation « Propositions » : les playlists proposées par l'IA, et la note de l'utilisateur. */
@Component({
  selector: 'app-proposals',
  templateUrl: './proposals.component.html',
  styleUrl: './proposals.component.css',
  standalone: true,
  imports: [ConfidenceComponent, ExclusionsComponent, PlaylistNotesComponent, PlayerComponent, SettingsComponent],
  providers: [PlaybackService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProposalsComponent implements OnInit {
  private readonly api = inject(ProposalsService);
  readonly contents = inject(PlaylistContentService);
  private readonly ownPlaylists = inject(OwnPlaylistsService);
  private readonly playlistExport = inject(PlaylistExportService);
  private readonly destroyRef = inject(DestroyRef);
  readonly playback = inject(PlaybackService);

  readonly stars = [1, 2, 3, 4, 5];
  readonly isSameTrack = isSameTrack;

  readonly tab = signal<'tracks' | 'playlists'>('tracks');
  /** Recherche de l'onglet « Playlists ». */
  readonly playlistSearch = signal('');
  readonly proposals = signal<Proposal[]>([]);
  readonly isLoading = signal(false);
  readonly hasError = signal(false);
  /** Message affiché quand une note ou une lecture a échoué. */
  readonly actionError = signal<string | null>(null);

  private readonly exclusions = viewChild(ExclusionsComponent);
  private readonly table = viewChild<ElementRef<HTMLElement>>('table');
  /** Où en était le défilement des titres quand l'onglet a été quitté. */
  private tracksScroll = 0;
  /** Un titre et ses playlists proposées, la plus sûre d'abord, sans celles exclues depuis. */
  readonly groups = computed(() => {
    const excluded = new Set(this.exclusions()?.excluded().map(({ id }) => id));
    const groups = new Map<string, { track: Track; proposals: Proposal[] }>();
    for (const proposal of this.proposals()) {
      if (proposal.playlistId && excluded.has(proposal.playlistId)) continue;
      const group = groups.get(proposal.track.id);
      if (group) group.proposals.push(proposal);
      else groups.set(proposal.track.id, { track: proposal.track, proposals: [proposal] });
    }
    // « Aucune » n'a plus de sens dès qu'une playlist est proposée
    return [...groups.values()].map(({ track, proposals }) => {
      const found = proposals
        .filter(({ playlist }) => playlist !== null)
        .sort((a, b) => CONFIDENCES.indexOf(a.confidence) - CONFIDENCES.indexOf(b.confidence));
      return { track, proposals: found.length ? found : proposals };
    });
  });
  readonly shownCount = computed(() => this.groups().reduce((sum, { proposals }) => sum + proposals.length, 0));

  /** Playlists proposées dont le contenu est à lire, pour pouvoir y ajouter les titres. */
  private readonly targets = computed(() => {
    if (!this.ownPlaylists.isFresh()) return [];
    const proposed = new Set(
      this.groups().flatMap(({ proposals }) => proposals.flatMap(({ playlistId }) => playlistId ?? []))
    );
    return (this.ownPlaylists.playlists() ?? []).filter(({ id }) => proposed.has(id));
  });
  readonly targetIds = computed(() => new Set(this.targets().map(({ id }) => id)));

  private readonly ratings = computed(() =>
    this.groups().flatMap(({ proposals }) => proposals.flatMap(({ rating }) => rating ?? []))
  );
  readonly ratedCount = computed(() => this.ratings().length);
  readonly average = computed(() =>
    (this.ratings().reduce((sum, rating) => sum + rating, 0) / this.ratedCount()).toLocaleString('fr', {
      maximumFractionDigits: 1,
    })
  );

  constructor() {
    effect(
      () => {
        const targets = this.targets();
        // Seul un changement de playlists relance la lecture, pas l'avancement de celle-ci
        untracked(() => this.contents.load(targets));
      },
      { allowSignalWrites: true }
    );
    // Le tableau est recréé au retour sur « Titres » : on y revient où on en était.
    effect(() => {
      const table = this.table();
      if (table) table.nativeElement.scrollTop = this.tracksScroll;
    });
    // L'IA ne voit pas toutes les playlists par Spotify : elle lit leur liste et leurs titres dans la base.
    effect(() => {
      const playlists = this.ownPlaylists.playlists();
      if (!playlists?.length) return;
      this.api.register(playlists).subscribe({
        error: (error) => console.error('Playlists non inscrites dans la base', error),
      });
      this.playlistExport.export(playlists);
    });
  }

  ngOnInit(): void {
    this.ownPlaylists.refresh();
    this.load();
  }

  showTab(tab: 'tracks' | 'playlists'): void {
    const table = this.table();
    if (table) this.tracksScroll = table.nativeElement.scrollTop;
    this.tab.set(tab);
  }

  dismissError(): void {
    this.actionError.set(null);
    this.contents.updateError.set(null);
  }

  load(): void {
    this.hasError.set(false);
    this.isLoading.set(true);
    this.api
      .getAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (proposals) => {
          this.proposals.set(proposals);
          this.isLoading.set(false);
        },
        error: (error) => {
          console.error('Erreur lors de la récupération des propositions', error);
          this.isLoading.set(false);
          this.hasError.set(true);
        },
      });
  }

  /** Affiche la note tout de suite, et remet l'ancienne si elle n'a pas pu être enregistrée. */
  rate({ id, rating: previous }: Proposal, rating: number | null): void {
    this.actionError.set(null);
    this.setRating(id, rating);
    // Pas d'arrêt avec le composant : changer de présentation ne doit pas annuler la note.
    this.api.rate(id, rating).subscribe({
      error: (error) => {
        console.error('Note non enregistrée', error);
        this.setRating(id, previous);
        this.actionError.set("La note n'a pas pu être enregistrée.");
      },
    });
  }

  /** Ne renvoie rien : Angular annulerait le clic sur `false`, et l'étoile ne serait pas cochée. */
  clearIfSame(proposal: Proposal, star: number): void {
    if (star === proposal.rating) this.rate(proposal, null);
  }

  private setRating(id: number, rating: number | null): void {
    this.proposals.update((proposals) =>
      proposals.map((proposal) => (proposal.id === id ? { ...proposal, rating } : proposal))
    );
  }

  /** Lance le titre, puis les suivants. Le lien reste un vrai lien, pour Ctrl+clic ou clic molette. */
  play(event: MouseEvent, index: number): void {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const tracks = this.groups()
      .slice(index)
      .map(({ track }) => track);
    if (!this.playback.canControl()) return this.openInSpotify(tracks[0]);

    this.playback
      .playTracks(tracks)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error) => {
          console.error('Lecture à distance impossible', error);
          this.openInSpotify(tracks[0]);
        },
      });
  }

  private openInSpotify(track: Track): void {
    const opened = window.open(track.songUrl, '_blank');
    if (opened) opened.opener = null;
    else this.actionError.set("Le navigateur a bloqué l'ouverture de Spotify. Autorise les fenêtres pour ce site.");
  }
}
