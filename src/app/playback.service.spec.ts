import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { COMMAND_DELAY_MS, POLL_INTERVAL_MS, PlaybackService, VOLUME_DELAY_MS } from './playback.service';
import { SpotifyPlaybackState } from './spotify.models';
import { SpotifyService } from './spotify.service';

const state = (id: string, extra: Partial<SpotifyPlaybackState> = {}): SpotifyPlaybackState => ({
  is_playing: true,
  progress_ms: 10_000,
  item: { id, name: id, duration_ms: 200_000, type: 'track' },
  device: { id: 'd1', name: 'Enceinte', is_restricted: false },
  ...extra,
});

describe('PlaybackService', () => {
  let api: jasmine.SpyObj<SpotifyService>;

  beforeEach(() => {
    spyOn(console, 'error');
    spyOnProperty(document, 'hidden').and.returnValue(false);
    api = jasmine.createSpyObj('SpotifyService', ['getPlaybackState', 'play', 'pause', 'skip', 'seek', 'setVolume']);
    api.getPlaybackState.and.returnValue(of(state('t1')));
    TestBed.configureTestingModule({
      providers: [PlaybackService, { provide: SpotifyService, useValue: api }],
    });
  });

  function create(): PlaybackService {
    const service = TestBed.inject(PlaybackService);
    tick(0);
    return service;
  }

  it('suit le titre en cours et estime sa position', fakeAsync(() => {
    const service = create();
    expect(service.track()?.id).toBe('t1');
    tick(3000);
    expect(service.position()).toBe(13_000);

    api.getPlaybackState.and.returnValue(of(state('t2')));
    tick(POLL_INTERVAL_MS - 3000);
    expect(service.track()?.id).toBe('t2');
    discardPeriodicTasks();
  }));

  it("avance la demande quand le titre se termine", fakeAsync(() => {
    api.getPlaybackState.and.returnValue(of(state('t1', { progress_ms: 199_000 })));
    const service = create();
    api.getPlaybackState.and.returnValue(of(state('t2')));
    tick(1000 + COMMAND_DELAY_MS);
    expect(service.track()?.id).toBe('t2');
    discardPeriodicTasks();
  }));

  it('continue après une erreur, sans perdre le titre', fakeAsync(() => {
    const service = create();
    api.getPlaybackState.and.returnValue(throwError(() => new Error('réseau')));
    tick(POLL_INTERVAL_MS);
    expect(service.track()?.id).toBe('t1');
    api.getPlaybackState.and.returnValue(of(null));
    tick(POLL_INTERVAL_MS);
    expect(service.state()).toBeNull();
    discardPeriodicTasks();
  }));

  it("n'empile pas les demandes quand Spotify tarde", fakeAsync(() => {
    api.getPlaybackState.and.returnValue(new Subject());
    create();
    tick(3 * POLL_INTERVAL_MS);
    expect(api.getPlaybackState).toHaveBeenCalledTimes(1);
    discardPeriodicTasks();
  }));

  it('met en pause aussitôt, et revient en arrière si Spotify refuse', fakeAsync(() => {
    api.pause.and.returnValue(throwError(() => new Error('403')));
    const service = create();
    api.getPlaybackState.and.returnValue(new Subject());
    service.togglePlay();
    expect(service.isPlaying()).toBeFalse();
    expect(service.error()).toBeTruthy();

    const refreshed = api.getPlaybackState.calls.mostRecent().returnValue as Subject<SpotifyPlaybackState>;
    refreshed.next(state('t1'));
    expect(service.isPlaying()).toBeTrue();
    discardPeriodicTasks();
  }));

  it("n'envoie que le dernier volume, affiché aussitôt", fakeAsync(() => {
    const device = { id: 'd1', name: 'Enceinte', is_restricted: false, volume_percent: 80 };
    api.getPlaybackState.and.returnValue(of(state('t1', { device })));
    api.setVolume.and.returnValue(of(''));
    const service = create();
    expect(service.volume()).toBe(80);
    service.setVolume(50);
    service.setVolume(30);
    expect(service.volume()).toBe(30);
    tick(VOLUME_DELAY_MS);
    expect(api.setVolume).toHaveBeenCalledOnceWith(30);

    api.getPlaybackState.and.returnValue(of(state('t1', { device: { ...device, volume_percent: 30 } })));
    tick(COMMAND_DELAY_MS);
    expect(service.volume()).toBe(30);
    discardPeriodicTasks();
  }));

  it('revient au volume réel si Spotify refuse, et accepte le réglage suivant', fakeAsync(() => {
    const device = { id: 'd1', name: 'Enceinte', is_restricted: false, volume_percent: 80 };
    api.getPlaybackState.and.returnValue(of(state('t1', { device })));
    api.setVolume.and.returnValue(throwError(() => new Error('403')));
    const service = create();
    service.setVolume(30);
    tick(VOLUME_DELAY_MS);
    expect(service.volume()).toBe(80);
    expect(service.error()).toBeTruthy();
    service.setVolume(40);
    tick(VOLUME_DELAY_MS);
    expect(api.setVolume).toHaveBeenCalledTimes(2);
    discardPeriodicTasks();
  }));

  it('verrouille le volume des appareils qui ne le permettent pas', fakeAsync(() => {
    const device = { id: 'd1', name: 'Téléphone', is_restricted: false, volume_percent: 100 };
    api.getPlaybackState.and.returnValue(of(state('t1', { device: { ...device, supports_volume: false } })));
    expect(create().canSetVolume()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('ignore les podcasts', fakeAsync(() => {
    api.getPlaybackState.and.returnValue(
      of(state('e1', { item: { id: 'e1', name: 'Épisode', duration_ms: 1, type: 'episode' } }))
    );
    expect(create().track()).toBeNull();
    discardPeriodicTasks();
  }));
});
