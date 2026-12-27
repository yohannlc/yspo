import { TestBed } from '@angular/core/testing';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { Playlist, SpotifyPage, SpotifyPlaylistItem } from '../spotify.models';
import { SpotifyService } from '../spotify.service';
import { PlaylistExportService } from './playlist-export.service';
import { ProposalsService } from './proposals.service';

const playlist = (id: string, snapshotId = 'v1'): Playlist => ({ id, name: id, image: '', snapshotId });
const page = (ids: (string | null)[], next: string | null = null): SpotifyPage<SpotifyPlaylistItem> => ({
  items: ids.map((id) => ({ item: { id, name: `Titre ${id}`, artists: [{ name: 'Artiste' }] } })),
  next,
  total: ids.length,
});

describe('PlaylistExportService', () => {
  let api: jasmine.SpyObj<ProposalsService>;
  let spotify: jasmine.SpyObj<SpotifyService>;
  let service: PlaylistExportService;
  const saved = () => api.saveContent.calls.allArgs().map(([{ id }, tracks]) => [id, tracks.map((track) => track.id)]);

  beforeEach(() => {
    spyOn(console, 'error');
    api = jasmine.createSpyObj('ProposalsService', ['getSnapshots', 'getExcluded', 'saveContent']);
    api.getSnapshots.and.returnValue(of([]));
    api.getExcluded.and.returnValue(of([]));
    api.saveContent.and.returnValue(of(null));
    spotify = jasmine.createSpyObj('SpotifyService', ['getPlaylistItems', 'getUserLikedTracks']);
    spotify.getUserLikedTracks.and.returnValue(EMPTY);
    spotify.getPlaylistItems.and.returnValue(of(page(['t1'])));
    TestBed.configureTestingModule({
      providers: [
        { provide: ProposalsService, useValue: api },
        { provide: SpotifyService, useValue: spotify },
      ],
    });
    service = TestBed.inject(PlaylistExportService);
  });

  it('recopie toutes les pages, sans les fichiers locaux', () => {
    spotify.getPlaylistItems.and.callFake((_, url) => of(url ? page(['t2', null]) : page(['t1'], 'suite')));
    service.export([playlist('a')]);
    expect(saved()).toEqual([['a', ['t1', 't2']]]);
  });

  it('ne lit que les playlists modifiées et non exclues', () => {
    api.getSnapshots.and.returnValue(of([{ id: 'a', snapshotId: 'v1' }, { id: 'b', snapshotId: 'v0' }]));
    api.getExcluded.and.returnValue(of([{ id: 'c', name: 'c' }]));
    service.export([playlist('a'), playlist('b'), playlist('c')]);
    expect(spotify.getPlaylistItems.calls.allArgs()).toEqual([['b', null]]);
  });

  it('continue après une playlist illisible, et peut recommencer après une panne de la base', () => {
    api.getSnapshots.and.returnValues(throwError(() => new Error('panne')), of([]));
    spotify.getPlaylistItems.and.callFake((id) => (id === 'a' ? throwError(() => new Error('403')) : of(page(['t1']))));
    service.export([playlist('a'), playlist('b')]);
    expect(saved()).toEqual([]);
    service.export([playlist('a'), playlist('b')]);
    expect(saved()).toEqual([['b', ['t1']]]);
  });

  it("recopie tous les titres likés, sauf si rien n'a changé", () => {
    const liked = (id: string) => ({ track: { id, name: id } });
    spotify.getUserLikedTracks.and.callFake((index) => of({ items: [liked(`l${index}`)], next: null, total: 120 }));
    service.export([]);
    expect(saved()).toEqual([['liked', ['l0', 'l1', 'l2']]]);
    expect(api.saveContent.calls.mostRecent().args[0].snapshotId).toBe('120:l0');

    api.getSnapshots.and.returnValue(of([{ id: 'liked', snapshotId: '120:l0' }]));
    spotify.getUserLikedTracks.calls.reset();
    service.export([]);
    expect(spotify.getUserLikedTracks).toHaveBeenCalledOnceWith(0);
    expect(api.saveContent).toHaveBeenCalledTimes(1);
  });

  it('attend la fin de la copie en cours avant la suivante', () => {
    const save = new Subject<unknown>();
    api.saveContent.and.returnValue(save);
    service.export([playlist('a')]);
    service.export([playlist('a', 'v2')]);
    expect(api.getSnapshots).toHaveBeenCalledTimes(1);
    save.complete();
    expect(api.getSnapshots).toHaveBeenCalledTimes(2);
  });
});
