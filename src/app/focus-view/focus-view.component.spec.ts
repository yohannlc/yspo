import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { PlaybackService } from '../playback.service';
import { Proposal } from '../proposals/proposals.service';
import { Suggestion, SuggestionsService } from '../proposals/suggestions.service';
import { SpotifyPlaybackState, Track } from '../spotify.models';
import { SpotifyService } from '../spotify.service';
import { FocusViewComponent } from './focus-view.component';

const track = (id: string): Track => ({
  id,
  name: `Titre ${id}`,
  artist: '',
  albumImage: '',
  songUrl: `https://open.spotify.com/track/${id}`,
});

describe('FocusViewComponent', () => {
  let api: jasmine.SpyObj<SpotifyService>;
  let fixture: ComponentFixture<FocusViewComponent>;
  let component: FocusViewComponent;
  let element: HTMLElement;
  let suggestions: jasmine.SpyObj<SuggestionsService>;
  const playing = signal<Track | null>(null);
  const canControl = signal(true);
  const playback = {
    track: playing,
    canControl,
    state: signal<SpotifyPlaybackState | null>(null),
    position: signal(0),
    duration: signal(0),
    volume: signal(0),
    canSetVolume: signal(false),
    isPlaying: signal(true),
    error: signal<string | null>(null),
    playTracks: jasmine.createSpy('playTracks'),
  };

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('playlistGroups', '[{"name":"Soirée","ids":["b"]}]');
    spyOn(console, 'error');
    playing.set(null);
    playback.state.set(null);
    canControl.set(true);
    playback.playTracks.calls.reset();
    api = jasmine.createSpyObj('SpotifyService', [
      'getUserProfile',
      'getUserPlaylists',
      'getUserLikedTracks',
      'getPlaylistTracks',
      'getPlaylistItems',
      'addTrackToPlaylist',
      'removeTracksFromPlaylist',
    ]);
    const item = (id: string) => ({ id, name: `Titre ${id}` });
    suggestions = jasmine.createSpyObj('SuggestionsService', ['get', 'load', 'ask'], { isAvailable: true });
    suggestions.get.and.returnValue({ status: 'idle', isAnswered: false, proposals: [] });
    api.getUserProfile.and.returnValue(of({ id: 'moi' }));
    api.getUserPlaylists.and.returnValue(
      of({
        items: ['a', 'b'].map((id) => ({ id, name: id, owner: { id: 'moi' }, images: null })),
        next: null,
        total: 2,
      })
    );
    api.getUserLikedTracks.and.returnValue(
      of({ items: [{ track: item('t1') }, { track: item('t2') }], next: null, total: 2 })
    );
    api.getPlaylistTracks.and.returnValue(of({ items: [{ item: item('t3') }], next: null, total: 1 }));
    // « a » contient t1, « b » contient t2.
    api.getPlaylistItems.and.callFake((id) =>
      of({ items: [{ item: item(id === 'a' ? 't1' : 't2') }], next: null, total: 1 })
    );
    TestBed.configureTestingModule({
      imports: [FocusViewComponent],
      providers: [provideNoopAnimations(), { provide: SpotifyService, useValue: api }, { provide: SuggestionsService, useValue: suggestions }],
    });
    TestBed.overrideComponent(FocusViewComponent, {
      set: { providers: [{ provide: PlaybackService, useValue: playback }] },
    });
    fixture = TestBed.createComponent(FocusViewComponent);
    component = fixture.componentInstance;
    element = fixture.nativeElement;
    fixture.detectChanges();
  });
  afterEach(() => localStorage.clear());

  const switches = () => Array.from(element.querySelectorAll<HTMLInputElement>('[role=switch]'));
  const click = () => new MouseEvent('click', { cancelable: true });

  it('verrouille les interrupteurs tant qu’aucun titre n’est visé', () => {
    expect(switches().length).toBe(2);
    expect(switches().every(({ disabled }) => disabled)).toBeTrue();
  });

  it('montre où se trouve le titre en cours, puis le titre sélectionné', () => {
    // Le groupe « Soirée » (b) est en tête, comme dans le tableau.
    playing.set(track('t1'));
    fixture.detectChanges();
    expect(switches().map(({ checked }) => checked)).toEqual([false, true]);

    component.selected.set(track('t2'));
    fixture.detectChanges();
    expect(switches().map(({ checked }) => checked)).toEqual([true, false]);

    element.querySelector<HTMLElement>('.follow')!.click();
    fixture.detectChanges();
    expect(component.target()?.id).toBe('t1');
  });

  it('ajoute le titre visé à la playlist', () => {
    api.addTrackToPlaylist.and.returnValue(of({}));
    component.selected.set(track('t1'));
    fixture.detectChanges();
    switches()[0].click();
    expect(api.addTrackToPlaylist).toHaveBeenCalledOnceWith('b', 't1');
    expect(component.containing()).toBe(2);
  });

  it('cherche dans toute la liste, y compris les titres pas encore chargés', () => {
    api.getUserLikedTracks.and.callFake((page) =>
      of({
        items: Array.from({ length: 50 }, (_, i) => {
          const id = `${page * 50 + i}`;
          return { track: { id, name: `Été ${id}`, artists: [{ name: 'Zoé' }] } };
        }),
        next: null,
        total: 200,
      })
    );
    component.changeSource('');
    api.getUserLikedTracks.calls.reset();
    component.searchTracks('zoe ete 17');
    component.searchTracks('zoe ete 170');
    expect(api.getUserLikedTracks.calls.allArgs()).toEqual([[1], [2], [3]]);
    expect(component.shownTracks().map((t) => t?.id)).toEqual(['170']);

    component.searchTracks(' ');
    expect(component.shownTracks().length).toBe(200);
    component.searchTracks('170');
    component.changeSource('a');
    expect(component.shownTracks().map((t) => t?.id)).toEqual(['t3']);
  });

  it('reprend la recherche après une erreur', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ track: { id: `x${i}`, name: 'x' } }));
    let fails = true;
    api.getUserLikedTracks.and.callFake((page) =>
      page && fails ? throwError(() => new Error('réseau')) : of({ items, next: null, total: 200 })
    );
    component.changeSource('');
    component.searchTracks('x');
    expect(component.hasError()).toBeTrue();
    expect(component.shownTracks().length).toBe(50);
    fails = false;
    component.loadVisibleTracks();
    expect(component.shownTracks().length).toBe(200);
  });

  it("n'affiche le lecteur que si un titre est en lecture ou en pause", async () => {
    const isShown = async (state: SpotifyPlaybackState | null) => {
      playback.state.set(state);
      fixture.detectChanges();
      // Le lecteur n'est retiré de la page qu'à la fin de son animation.
      await fixture.whenStable();
      return !!element.querySelector('app-player');
    };
    const item = { id: 't1', name: 'Titre', duration_ms: 1000 };
    expect(await isShown(null)).toBeFalse();
    expect(await isShown({ is_playing: true, item, device: null })).toBeTrue();
    expect(await isShown({ is_playing: false, item, device: null })).toBeTrue();
    expect(await isShown({ is_playing: false, item: null, device: null })).toBeFalse();
  });

  it('ajoute le titre à tout le groupe, puis l’en retire', () => {
    api.addTrackToPlaylist.and.returnValue(of({}));
    api.removeTracksFromPlaylist.and.returnValue(of({}));
    localStorage.setItem('playlistGroups', '[{"name":"Soirée","ids":["a","b"]}]');
    component.stopEditing();
    fixture.detectChanges();
    const toggle = () => element.querySelector<HTMLInputElement>('.group-switch input')!;
    expect(toggle()).toBeNull();

    // « a » contient déjà t1 : il ne doit pas y être ajouté en double.
    component.selected.set(track('t1'));
    fixture.detectChanges();
    expect(toggle().indeterminate).toBeTrue();
    toggle().click();
    fixture.detectChanges();
    expect(api.addTrackToPlaylist).toHaveBeenCalledOnceWith('b', 't1');
    expect([toggle().checked, toggle().indeterminate]).toEqual([true, false]);

    toggle().click();
    fixture.detectChanges();
    expect(api.removeTracksFromPlaylist.calls.allArgs()).toEqual([['a', ['t1']], ['b', ['t1']]]);
    expect([toggle().checked, toggle().indeterminate]).toEqual([false, false]);

    // Tant qu'une playlist du groupe n'est pas lue, on attend pour ne pas l'oublier.
    component.contents.status.update((all) => new Map(all).set('a', 'loading'));
    fixture.detectChanges();
    expect(toggle().disabled).toBeTrue();
  });

  it('retire aussi de la liste affichée un titre enlevé de cette playlist', () => {
    const items = ['t1', 't2', 't3'].map((id) => ({ item: { id, name: id } }));
    api.getPlaylistTracks.and.returnValue(of({ items, next: null, total: 3 }));
    api.getPlaylistItems.and.returnValue(of({ items, next: null, total: 3 }));
    api.addTrackToPlaylist.and.returnValue(of({}));
    const answer = new Subject<unknown>();
    api.removeTracksFromPlaylist.and.returnValue(answer);
    component.contents.reload('a');
    component.contents.reload('b');
    component.changeSource('a');
    const shown = () => component.shownTracks().map((t) => t?.id);
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key }));
    component.select(component.tracks()[1]!, 1);
    fixture.detectChanges();

    // Retiré d'une autre playlist, il reste dans la liste. « b » est en tête, dans un groupe.
    switches()[0].click();
    expect(shown()).toEqual(['t1', 't2', 't3']);
    switches()[1].click();
    fixture.detectChanges();
    expect(shown()).toEqual(['t1', 't3']);
    expect(element.querySelector('app-source-picker .detail')!.textContent!.trim()).toBe('2 titres');
    // Il reste visé, pour pouvoir le remettre ; les flèches repartent de sa place.
    expect(component.target()?.id).toBe('t2');
    press('ArrowDown');
    expect(component.selected()?.id).toBe('t3');

    // Spotify refuse : le titre revient.
    answer.error(new Error('403'));
    expect(shown()).toEqual(['t1', 't2', 't3']);
  });

  it('charge une playlist en entier, pour qu’un retrait ne décale pas la suite', () => {
    api.getPlaylistTracks.and.returnValue(of({ items: [], next: null, total: 120 }));
    component.changeSource('a');
    expect(api.getPlaylistTracks.calls.allArgs()).toEqual([['a', 0], ['a', 1], ['a', 2]]);
  });

  it('replie et déplie un groupe hors édition, et s’en souvient', () => {
    const title = element.querySelector<HTMLButtonElement>('.group-title')!;
    const content = element.querySelector('.group-content')!;
    const stored = () => JSON.parse(localStorage.getItem('playlistGroups')!)[0].collapsed;

    title.click();
    fixture.detectChanges();
    expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(content.classList).toContain('collapsed');
    expect(stored()).toBeTrue();

    // Une recherche montre quand même les playlists du groupe.
    component.search.set('b');
    fixture.detectChanges();
    expect(element.querySelector('.group-content')!.classList).not.toContain('collapsed');
    // Le nom du groupe donne aussi ses playlists.
    component.search.set('soiree');
    expect(component.visibleEntries().map(({ playlists }) => playlists.map(({ id }) => id))).toEqual([['b']]);
    component.search.set('');
    fixture.detectChanges();

    element.querySelector<HTMLButtonElement>('.group-title')!.click();
    fixture.detectChanges();
    expect(element.querySelector('.group-content')!.classList).not.toContain('collapsed');
    expect(stored()).toBeFalse();
  });

  it('modifie les groupes, puis reprend les interrupteurs dans le nouvel ordre', () => {
    const names = () => Array.from(element.querySelectorAll('.playlists .playlist .name'), (name) => name.textContent);
    expect(names().slice(-2)).toEqual(['b', 'a']);
    element.querySelector<HTMLElement>('.edit')!.click();
    fixture.detectChanges();
    expect(switches().length).toBe(0);
    expect(element.querySelector('app-primeng-playlist input[type=checkbox]')).toBeNull();
    // La liste déjà chargée est réutilisée.
    expect(api.getUserPlaylists).toHaveBeenCalledTimes(1);

    // La flèche déplace la playlist, sans changer de titre.
    const handle = element.querySelector('[aria-label^="Déplacer le groupe"]')!;
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(component.selected()).toBeNull();
    fixture.detectChanges();

    element.querySelector<HTMLElement>('.done')!.click();
    fixture.detectChanges();
    expect(names().slice(-2)).toEqual(['a', 'b']);
    expect(switches().length).toBe(2);
    expect(localStorage.getItem('selectedPlaylists')).toBeNull();
  });

  it('change de titre avec les flèches, où que soit le focus', () => {
    const press = (key: string, target: Element = document.body) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const search = element.querySelector('.tracks .tools input')!;
    // Un titre en double et un fichier local, qui ne peut pas être sélectionné.
    component.tracks.set([track('t1'), track(''), track('t2'), track('t1'), track('t3')]);

    const visited = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'].map((key) => {
      expect(press(key, search)).toBeTrue();
      return component.selected()?.id;
    });
    expect(visited).toEqual(['t1', 't2', 't1', 't3', 't3']);
    press('ArrowUp', element.querySelector('app-source-picker .trigger')!);
    press('ArrowUp');
    expect(component.selected()?.id).toBe('t2');

    element.querySelector<HTMLElement>('app-settings .open')!.click();
    expect(press('ArrowDown')).toBeFalse();
    expect(component.selected()?.id).toBe('t2');
  });

  it('ne change pas de titre quand la liste des playlists est ouverte', () => {
    element.querySelector<HTMLElement>('app-source-picker .trigger')!.click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(component.selected()).toBeNull();
  });

  it('lance avec Entrée le titre choisi avec les flèches, et seulement juste après', () => {
    playback.playTracks.and.returnValue(EMPTY);
    playing.set(track('t1'));
    fixture.detectChanges();
    const button = element.querySelector('.edit')!;
    const press = (key: string, repeat = false) => {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // Sans flèche juste avant, Entrée active le bouton qui a le focus.
    expect(press('Enter')).toBeFalse();

    press('ArrowDown');
    expect(press('Enter')).toBeTrue();
    expect(press('Enter', true)).toBeTrue();
    expect(playback.playTracks).toHaveBeenCalledTimes(1);
    expect(playback.playTracks.calls.mostRecent().args[0].map((t: Track) => t.id)).toEqual(['t2']);

    press('ArrowUp');
    press('Tab');
    expect(press('Enter')).toBeFalse();
    press('ArrowDown');
    const pointerdown = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
    button.dispatchEvent(pointerdown);
    // Annulé, il empêcherait de glisser les playlists.
    expect(pointerdown.defaultPrevented).toBeFalse();
    expect(press('Enter')).toBeFalse();
    expect(playback.playTracks).toHaveBeenCalledTimes(1);
  });

  it('reprend le suivi quand on revient sur le titre en cours', () => {
    playing.set(track('t1'));
    component.select(track('t2'), 1);
    fixture.detectChanges();
    expect(element.querySelector('.follow')).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    fixture.detectChanges();
    expect(component.target()?.id).toBe('t1');
    expect(element.querySelector('.follow')).toBeNull();
    playing.set(track('t3'));
    expect(component.target()?.id).toBe('t3');
  });

  it('part du titre en cours de lecture', () => {
    playing.set(track('t1'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(component.selected()?.id).toBe('t2');
  });

  it('affiche les titres de la playlist choisie, puis à nouveau les titres likés', () => {
    component.changeSource('a');
    expect(api.getPlaylistTracks).toHaveBeenCalledOnceWith('a', 0);
    expect(component.tracks().map((t) => t?.id)).toEqual(['t3']);
    component.changeSource('');
    expect(component.tracks().map((t) => t?.id)).toEqual(['t1', 't2']);
    fixture.detectChanges();
    expect(element.querySelector('app-source-picker .detail')!.textContent!.trim()).toBe('2 titres');
  });

  it('lance le titre et les suivants, puis suit la lecture', () => {
    playback.playTracks.and.returnValue(EMPTY);
    component.play(click(), component.tracks()[1]!, 1);
    expect(playback.playTracks.calls.mostRecent().args[0].map((t: Track) => t.id)).toEqual(['t2']);
    fixture.detectChanges();
    expect(component.selected()?.id).toBe('t2');

    // Spotify annonce le titre un peu plus tard, puis passe au suivant.
    playing.set(track('t2'));
    fixture.detectChanges();
    expect(component.selected()).toBeNull();
    playing.set(track('t1'));
    expect(component.target()?.id).toBe('t1');
  });

  it('lance le titre au double clic, pas au clic simple', async () => {
    playback.playTracks.and.returnValue(EMPTY);
    // La liste à défilement virtuel n'affiche ses lignes qu'à l'image suivante.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    fixture.detectChanges();
    const infos = element.querySelectorAll<HTMLElement>('button.infos')[1];
    infos.click();
    expect(playback.playTracks).not.toHaveBeenCalled();
    infos.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(playback.playTracks).toHaveBeenCalledTimes(1);
    expect(playback.playTracks.calls.mostRecent().args[0].map((t: Track) => t.id)).toEqual(['t2']);
  });

  it('ouvre Spotify sans appareil actif, ou si la lecture est refusée', () => {
    const open = spyOn(window, 'open').and.returnValue({} as Window);
    canControl.set(false);
    component.play(click(), track('t1'), 0);
    expect(playback.playTracks).not.toHaveBeenCalled();
    canControl.set(true);
    playback.playTracks.and.returnValue(throwError(() => new Error('403')));
    component.play(click(), track('t1'), 0);
    expect(open).toHaveBeenCalledTimes(2);
  });

  describe('propositions de l’IA', () => {
    const suggest = (suggestion: Partial<Suggestion>) => {
      suggestions.get.and.returnValue({ status: 'idle', isAnswered: false, proposals: [], ...suggestion });
      component.selected.set(track(`t${++nextId}`));
      fixture.detectChanges();
    };
    let nextId = 10;
    const bar = () => element.querySelector<HTMLElement>('.suggestions');
    const button = () => bar()!.querySelector('button');
    const proposal = (playlistId: string, confidence = 'forte') => ({ playlistId, confidence }) as Proposal;

    it('propose pour le titre visé, sur demande seulement', () => {
      expect(bar()).toBeNull();
      suggest({});
      expect(suggestions.load).toHaveBeenCalledWith(component.target()!.id);
      expect(suggestions.ask).not.toHaveBeenCalled();
      button()!.click();
      expect(suggestions.ask.calls.mostRecent().args[0].id).toBe(component.target()!.id);

      suggest({ status: 'loading' });
      expect(button()!.disabled).toBeTrue();
      expect(bar()!.textContent).toContain('cherche');
    });

    it('montre les playlists proposées en tête, et y ajoute le titre', () => {
      api.addTrackToPlaylist.and.returnValue(of({}));
      suggest({ isAnswered: true, proposals: [proposal('a', 'moyenne'), proposal('supprimée')] });
      const rows = element.querySelectorAll<HTMLElement>('.suggested');
      expect(rows.length).toBe(1);
      expect(rows[0].textContent).toContain('moyenne');
      expect(button()).toBeNull();
      rows[0].querySelector('input')!.click();
      fixture.detectChanges();
      expect(api.addTrackToPlaylist).toHaveBeenCalledOnceWith('a', component.target()!.id);
      // La même playlist, plus bas dans la liste, suit
      expect(switches().filter(({ checked }) => checked).length).toBe(2);
    });

    it('le dit quand rien ne convient, ou quand la demande échoue', () => {
      suggest({ isAnswered: true });
      expect(bar()!.textContent).toContain('Aucune playlist ne convient');
      suggest({ status: 'error', error: 'Service arrêté' });
      expect(bar()!.textContent).toContain('Service arrêté');
      expect(button()!.textContent).toContain('Réessayer');
    });

    it('s’efface pendant une recherche de playlist', () => {
      suggest({ isAnswered: true, proposals: [proposal('a')] });
      component.search.set('b');
      fixture.detectChanges();
      expect(bar()).toBeNull();
      expect(element.querySelector('.suggested')).toBeNull();
    });
  });
});
