import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { OwnPlaylistsService } from './own-playlists.service';
import { SpotifyPage, SpotifyPlaylist } from './spotify.models';
import { SpotifyService } from './spotify.service';

const page = (ids: string[], next: string | null = null): SpotifyPage<SpotifyPlaylist> => ({
  items: ids.map((id) => ({ id, name: id, owner: { id: 'moi' }, images: null })),
  next,
  total: ids.length,
});

describe('OwnPlaylistsService', () => {
  let spotify: jasmine.SpyObj<SpotifyService>;
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: SpotifyService, useValue: spotify }] });
    return TestBed.inject(OwnPlaylistsService);
  };
  const ids = (service: OwnPlaylistsService) => service.playlists()?.map(({ id }) => id);

  beforeEach(() => {
    localStorage.clear();
    spyOn(console, 'error');
    spotify = jasmine.createSpyObj('SpotifyService', ['getUserProfile', 'getUserPlaylists']);
    spotify.getUserProfile.and.returnValue(of({ id: 'moi' }));
    spotify.getUserPlaylists.and.returnValue(of(page(['a', 'b'])));
  });

  afterEach(() => localStorage.clear());

  it('retient la liste pour la visite suivante, puis la met à jour', () => {
    const first = create();
    expect(first.playlists()).toBeNull();
    first.refresh();
    expect(first.isFresh()).toBeTrue();

    const second = create();
    expect(ids(second)).toEqual(['a', 'b']);
    expect(second.isFresh()).toBeFalse();
    spotify.getUserPlaylists.and.returnValue(of(page(['b', 'c'])));
    second.refresh();
    expect(ids(second)).toEqual(['b', 'c']);
  });

  it('garde la liste connue tant que la nouvelle est incomplète, et ne la lit pas deux fois', () => {
    create().refresh();
    const service = create();
    const end = new Subject<SpotifyPage<SpotifyPlaylist>>();
    spotify.getUserPlaylists.and.callFake((url) => (url ? end : of(page(['c'], 'suite'))));
    spotify.getUserProfile.calls.reset();
    service.refresh();
    service.refresh();
    expect(spotify.getUserProfile).toHaveBeenCalledTimes(1);
    expect(ids(service)).toEqual(['a', 'b']);
    end.next(page(['d']));
    end.complete();
    expect(ids(service)).toEqual(['c', 'd']);
  });

  it('garde la liste connue si Spotify ne répond pas, et peut réessayer', () => {
    create().refresh();
    const service = create();
    spotify.getUserPlaylists.and.returnValues(throwError(() => new Error('panne')), of(page(['z'])));
    service.refresh();
    expect(service.hasError()).toBeTrue();
    expect(ids(service)).toEqual(['a', 'b']);
    service.refresh();
    expect(service.hasError()).toBeFalse();
    expect(ids(service)).toEqual(['z']);
  });
});
