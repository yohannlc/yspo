import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { PlaylistContentService } from './playlist-content.service';
import { Playlist, SpotifyPage, SpotifyPlaylistItem, toTrack } from './spotify.models';
import { SpotifyService } from './spotify.service';

const playlist = (snapshotId: string, id = 'p'): Playlist => ({ id, name: id, image: '', snapshotId });
const content = (...ids: string[]): SpotifyPage<SpotifyPlaylistItem> => ({
  items: ids.map((id) => ({ item: { id, name: '' } })),
  next: null,
  total: ids.length,
});

describe('PlaylistContentService', () => {
  let api: jasmine.SpyObj<SpotifyService>;

  function create(): PlaylistContentService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: SpotifyService, useValue: api }] });
    return TestBed.inject(PlaylistContentService);
  }

  beforeEach(() => {
    localStorage.clear();
    spyOn(console, 'error');
    api = jasmine.createSpyObj('SpotifyService', [
      'getPlaylistItems',
      'addTrackToPlaylist',
      'removeTracksFromPlaylist',
    ]);
    api.getPlaylistItems.and.returnValue(of(content('t0')));
  });
  afterEach(() => localStorage.clear());

  it('relit une playlist modifiée ailleurs et oublie les titres retirés', () => {
    const service = create();
    service.load([playlist('v1')]);
    api.getPlaylistItems.and.returnValue(of(content('t1')));
    service.load([playlist('v1')]);
    expect(service.has('p', { id: 't0' })).toBeTrue();

    service.load([playlist('v2')]);
    expect(service.has('p', { id: 't0' })).toBeFalse();
    expect(service.has('p', { id: 't1' })).toBeTrue();
  });

  it('réutilise à la visite suivante le contenu des playlists inchangées', () => {
    create().load([playlist('v1')]);
    api.getPlaylistItems.calls.reset();

    const service = create();
    service.load([playlist('v1')]);
    expect(api.getPlaylistItems).not.toHaveBeenCalled();
    expect(service.has('p', { id: 't0' })).toBeTrue();
    expect(service.isLocked('p', { id: 't0' })).toBeFalse();

    create().load([playlist('v2')]);
    expect(api.getPlaylistItems).toHaveBeenCalledTimes(1);
  });

  it('ne garde pas pour la visite suivante un contenu modifié entre-temps', () => {
    api.addTrackToPlaylist.and.returnValue(of({}));
    const service = create();
    service.load([playlist('v1')]);
    service.toggle('p', { id: 't1' }, true);
    api.getPlaylistItems.calls.reset();
    create().load([playlist('v1')]);
    expect(api.getPlaylistItems).toHaveBeenCalledTimes(1);
  });

  it("n'écrase pas une modification en cours d'envoi", () => {
    api.addTrackToPlaylist.and.returnValue(new Subject());
    const service = create();
    service.load([playlist('v1')]);
    service.toggle('p', { id: 't1' }, true);
    service.load([playlist('v2')]);
    expect(service.has('p', { id: 't0' })).toBeTrue();
    expect(service.has('p', { id: 't1' })).toBeTrue();
  });

  it('reconnaît une autre édition du même enregistrement, et retire celle de la playlist', () => {
    // Cas réel : deux ids pour « Life Gets Hard », même artiste et même durée.
    const edition = (id: string, more = {}) => ({
      id,
      name: 'Life Gets Hard',
      artists: [{ name: 'Lønely' }],
      duration_ms: 127868,
      ...more,
    });
    api.getPlaylistItems.and.returnValue(of({ items: [{ item: edition('album') }], next: null, total: 1 }));
    api.removeTracksFromPlaylist.and.returnValue(of({}));
    create().load([playlist('v1')]);
    api.getPlaylistItems.calls.reset();
    // Y compris quand le contenu vient du navigateur.
    const service = create();
    service.load([playlist('v1')]);
    expect(api.getPlaylistItems).not.toHaveBeenCalled();

    const played = toTrack(edition('single'));
    expect(service.has('p', played)).toBeTrue();
    expect(service.has('p', toTrack(edition('live', { duration_ms: 200000 })))).toBeFalse();
    expect(service.has('p', toTrack(edition('reprise', { artists: [{ name: 'iilliaa' }] })))).toBeFalse();

    service.toggle('p', played, true);
    expect(api.addTrackToPlaylist).not.toHaveBeenCalled();
    service.toggle('p', played, false);
    expect(api.removeTracksFromPlaylist).toHaveBeenCalledOnceWith('p', ['album']);
    expect(service.has('p', played)).toBeFalse();
  });

  it('reconnaît un enregistrement à son ISRC', () => {
    const item = (id: string, name: string) => ({ id, name, external_ids: { isrc: 'FR1234' } });
    api.getPlaylistItems.and.returnValue(of({ items: [{ item: item('a', 'Titre') }], next: null, total: 1 }));
    const service = create();
    service.load([playlist('v1')]);
    expect(service.has('p', toTrack(item('b', 'Titre (Remastered)')))).toBeTrue();
  });

  it('limite les lectures simultanées et continue après un échec', () => {
    const responses: Subject<SpotifyPage<SpotifyPlaylistItem>>[] = [];
    api.getPlaylistItems.and.callFake(() => {
      responses.push(new Subject());
      return responses.at(-1)!;
    });
    const service = create();
    service.load(['a', 'b', 'c', 'd', 'e'].map((id) => playlist('v1', id)));
    expect(responses.length).toBe(4);
    responses[0].error(new Error('réseau'));
    expect(responses.length).toBe(5);
    expect(service.status().get('a')).toBe('error');
  });

  it('réessaie une playlist en échec', () => {
    api.getPlaylistItems.and.returnValue(throwError(() => new Error('réseau')));
    const service = create();
    service.load([playlist('v1')]);
    api.getPlaylistItems.and.returnValue(of(content('t0')));
    service.load([playlist('v1')]);
    expect(service.status().get('p')).toBe('loaded');
  });
});
