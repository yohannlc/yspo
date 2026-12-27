import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { OwnPlaylistsService } from '../own-playlists.service';
import { PlaybackService } from '../playback.service';
import { Playlist, Track } from '../spotify.models';
import { SpotifyService } from '../spotify.service';
import { PlaylistExportService } from './playlist-export.service';
import { ProposalsComponent } from './proposals.component';
import { Proposal, ProposalsService } from './proposals.service';

const proposal = (id: number, rating: number | null, playlist: string | null = 'Moment'): Proposal => ({
  id,
  track: { id: `t${id}`, name: `Titre ${id}`, artist: 'Artiste', albumImage: '', songUrl: 'https://open.spotify.com' },
  playlistId: playlist,
  playlist,
  confidence: 'forte',
  rating,
});

describe('ProposalsComponent', () => {
  let api: jasmine.SpyObj<ProposalsService>;
  let fixture: ComponentFixture<ProposalsComponent>;
  let element: HTMLElement;
  const canControl = signal(true);
  const playback = {
    track: signal<Track | null>(null),
    canControl,
    playTracks: jasmine.createSpy('playTracks').and.returnValue(EMPTY),
  };

  const playlists = signal<Playlist[] | null>(null);
  const exportTracks = jasmine.createSpy('export');
  const refresh = jasmine.createSpy('refresh');
  const isFresh = signal(false);
  let spotify: jasmine.SpyObj<SpotifyService>;

  const create = () => {
    fixture = TestBed.createComponent(ProposalsComponent);
    fixture.detectChanges();
    element = fixture.nativeElement;
  };
  const stars = (row: number) =>
    element.querySelectorAll('tbody tr')[row].querySelectorAll<HTMLInputElement>('.stars input');
  const filled = (row: number) => element.querySelectorAll('tbody tr')[row].querySelectorAll('.filled').length;
  const click = (target: HTMLElement) => {
    target.click();
    fixture.detectChanges();
  };

  beforeEach(() => {
    spyOn(console, 'error');
    canControl.set(true);
    playlists.set(null);
    refresh.calls.reset();
    isFresh.set(false);
    localStorage.clear();
    spotify = jasmine.createSpyObj('SpotifyService', ['getUserProfile', 'getPlaylistItems', 'addTrackToPlaylist', 'removeTracksFromPlaylist']);
    spotify.getUserProfile.and.returnValue(EMPTY);
    spotify.getPlaylistItems.and.returnValue(of({ items: [], next: null, total: 0 }));
    spotify.addTrackToPlaylist.and.returnValue(of(null));
    spotify.removeTracksFromPlaylist.and.returnValue(of(null));
    exportTracks.calls.reset();
    playback.playTracks.calls.reset();
    api = jasmine.createSpyObj('ProposalsService', ['getAll', 'rate', 'getExcluded', 'getNotes', 'register']);
    api.getAll.and.returnValue(of([proposal(1, null), proposal(2, 4, null)]));
    api.rate.and.returnValue(of(null));
    api.getExcluded.and.returnValue(of([]));
    api.register.and.returnValue(of(null));
    api.getNotes.and.returnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        { provide: ProposalsService, useValue: api },
        { provide: OwnPlaylistsService, useValue: { playlists, refresh, isFresh, hasError: signal(false) } },
        { provide: PlaylistExportService, useValue: { export: exportTracks } },
        { provide: SpotifyService, useValue: spotify },
      ],
    });
    TestBed.overrideComponent(ProposalsComponent, {
      set: { providers: [{ provide: PlaybackService, useValue: playback }] },
    });
  });

  it("inscrit les playlists dans la base dès qu'elles sont connues", () => {
    create();
    expect(refresh).toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
    const list = [{ id: 'a', name: 'Apaise', image: '' }];
    playlists.set(list);
    fixture.detectChanges();
    expect(api.register.calls.allArgs()).toEqual([[list]]);
    expect(exportTracks.calls.allArgs()).toEqual([[list]]);
  });

  it('affiche les propositions et leur note', () => {
    create();
    const rows = element.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toContain('Moment');
    expect(rows[1].textContent).toContain('Aucune');
    expect([filled(0), filled(1)]).toEqual([0, 4]);
    expect(element.querySelector('header')!.textContent).toContain('1 notée sur 2');
  });

  it('ne montre la recherche que dans l’onglet « Playlists »', () => {
    create();
    expect(element.querySelector('.search')).toBeNull();
    click(element.querySelectorAll<HTMLElement>('.tabs button')[1]);
    expect(element.querySelector('.toolbar .search')).toBeTruthy();
    click(element.querySelectorAll<HTMLElement>('.tabs button')[0]);
    expect(element.querySelector('.search')).toBeNull();
  });

  it('regroupe les playlists proposées pour un même titre, sans les exclues', () => {
    const { track } = proposal(1, null);
    api.getAll.and.returnValue(
      of([
        { ...proposal(1, 5, 'Apaise'), confidence: 'moyenne' },
        proposal(2, 3, 'Pensif'),
        { ...proposal(3, 1, 'Moment'), track },
        { ...proposal(4, null, 'Sex'), track, confidence: 'faible' },
        { ...proposal(6, null, 'Vertige'), track, confidence: 'forte' },
        { ...proposal(5, 1, null), track },
      ])
    );
    api.getExcluded.and.returnValue(of([{ id: 'Moment', name: 'Moment' }]));
    create();
    const groups = Array.from(element.querySelectorAll('tbody'));
    expect(groups.map((group) => Array.from(group.querySelectorAll('.choice .name'), (name) => name.textContent))).toEqual([
      ['Vertige', 'Apaise', 'Sex'],
      ['Pensif'],
    ]);
    expect(groups[0].querySelectorAll('.cover').length).toBe(1);
    expect(element.querySelector('header')!.textContent).toContain('2 notées sur 4');
    expect(element.querySelector('header')!.textContent).toContain('moyenne 4 / 5');
    click(groups[1].querySelector<HTMLElement>('.cover')!);
    expect(playback.playTracks.calls.mostRecent().args[0].map(({ id }: Track) => id)).toEqual(['t2']);
  });

  it('enregistre une note, et une seule fois', () => {
    create();
    click(stars(0)[2]);
    expect(api.rate).toHaveBeenCalledOnceWith(1, 3);
    expect(filled(0)).toBe(3);
    expect(element.querySelector('header')!.textContent).toContain('moyenne 3,5 / 5');
  });

  it('efface la note quand on reclique dessus', () => {
    create();
    click(stars(1)[3]);
    expect(api.rate).toHaveBeenCalledOnceWith(2, null);
    expect(filled(1)).toBe(0);
    expect(stars(1)[3].checked).toBeFalse();
  });

  it("remet l'ancienne note si l'enregistrement échoue", () => {
    const response = new Subject<never>();
    api.rate.and.returnValue(response);
    create();
    click(stars(1)[0]);
    expect(filled(1)).toBe(1);

    response.error(new Error('refusé'));
    fixture.detectChanges();
    expect(filled(1)).toBe(4);
    expect(stars(1)[3].checked).toBeTrue();
    expect(element.querySelector('.banner')).toBeTruthy();
  });

  it('propose de réessayer quand la base ne répond pas', () => {
    api.getAll.and.returnValues(
      throwError(() => new Error('injoignable')),
      of([proposal(1, null)])
    );
    create();
    expect(element.querySelector('.message')!.textContent).toContain('docker compose up -d');
    click(element.querySelector<HTMLElement>('.message button')!);
    expect(element.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('garde la position des titres en revenant de l\'onglet « Playlists »', () => {
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = '.table { height: 40px !important; flex: none !important; overflow-y: auto }';
    create();
    TestBed.flushEffects();
    const table = () => element.querySelector<HTMLElement>('.table');
    const [tracks, playlists] = Array.from(element.querySelectorAll<HTMLButtonElement>('.tabs button'));
    table()!.scrollTop = 30;

    click(playlists);
    expect(table()).toBeNull();
    click(tracks);
    TestBed.flushEffects();
    expect(table()!.scrollTop).toBe(30);
    style.remove();
  });

  it("ajoute le titre à la playlist proposée, puis l'en retire", () => {
    playlists.set([{ id: 'Moment', name: 'Moment', image: '', snapshotId: 'v1' }]);
    create();
    TestBed.flushEffects();
    const button = () => element.querySelector<HTMLButtonElement>('.add button');
    // Rien avant que la liste soit à jour : un titre déjà présent pourrait paraître absent
    expect(button()).toBeNull();
    isFresh.set(true);
    TestBed.flushEffects();
    fixture.detectChanges();
    expect(button()!.textContent!.trim()).toBe('Ajouter');

    click(button()!);
    expect(spotify.addTrackToPlaylist.calls.allArgs()).toEqual([['Moment', 't1']]);
    expect(button()!.textContent!.trim()).toBe('✓ Ajouté');
    click(button()!);
    expect(spotify.removeTracksFromPlaylist.calls.allArgs()).toEqual([['Moment', ['t1']]]);
    expect(button()!.textContent!.trim()).toBe('Ajouter');

    spotify.addTrackToPlaylist.and.returnValue(throwError(() => new Error('refusé')));
    click(button()!);
    expect(button()!.textContent!.trim()).toBe('Ajouter');
    expect(element.querySelector('.banner')!.textContent).toContain("n'a pas été enregistrée");
    click(element.querySelector<HTMLElement>('.banner button')!);
    expect(element.querySelector('.banner')).toBeNull();
    localStorage.clear();
  });

  it('lance le titre et les suivants, ou ouvre Spotify sans appareil actif', () => {
    const open = spyOn(window, 'open').and.returnValue({} as Window);
    create();
    const covers = element.querySelectorAll<HTMLElement>('.cover');
    click(covers[0]);
    expect(playback.playTracks.calls.mostRecent().args[0].map(({ id }: Track) => id)).toEqual(['t1', 't2']);
    expect(open).not.toHaveBeenCalled();

    canControl.set(false);
    click(covers[1]);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
