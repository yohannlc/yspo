import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { SpotifyService } from '../spotify.service';
import { ExclusionsComponent } from './exclusions.component';
import { ProposalsService } from './proposals.service';

const playlist = (id: string) => ({ id, name: `Playlist ${id}`, owner: { id: 'moi' }, images: null });

describe('ExclusionsComponent', () => {
  let api: jasmine.SpyObj<ProposalsService>;
  let spotify: jasmine.SpyObj<SpotifyService>;
  let fixture: ComponentFixture<ExclusionsComponent>;
  let element: HTMLElement;

  const create = () => {
    fixture = TestBed.createComponent(ExclusionsComponent);
    fixture.detectChanges();
    element = fixture.nativeElement;
  };
  const click = (target: HTMLElement) => {
    target.click();
    fixture.detectChanges();
  };
  const open = () => click(element.querySelector<HTMLElement>('.open')!);
  const boxes = () => Array.from(element.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  const names = () => Array.from(element.querySelectorAll('.name')).map((name) => name.textContent);

  beforeEach(() => {
    localStorage.clear();
    spyOn(console, 'error');
    api = jasmine.createSpyObj('ProposalsService', ['getExcluded', 'exclude', 'include']);
    api.getExcluded.and.returnValue(of([{ id: 'b', name: 'Playlist b' }]));
    api.exclude.and.returnValue(of(null));
    api.include.and.returnValue(of(null));
    spotify = jasmine.createSpyObj('SpotifyService', ['getUserProfile', 'getUserPlaylists']);
    spotify.getUserProfile.and.returnValue(of({ id: 'moi' }));
    spotify.getUserPlaylists.and.returnValue(of({ items: [playlist('a'), playlist('b')], next: null, total: 2 }));
    TestBed.configureTestingModule({
      providers: [
        { provide: ProposalsService, useValue: api },
        { provide: SpotifyService, useValue: spotify },
      ],
    });
  });

  afterEach(() => localStorage.clear());

  it("montre le nombre d'exclusions, et met à jour les playlists à chaque ouverture", () => {
    create();
    expect(element.querySelector('.count')!.textContent).toBe('1');
    expect(spotify.getUserPlaylists).not.toHaveBeenCalled();
    open();
    expect(boxes().map(({ checked }) => checked)).toEqual([false, true]);
    element.querySelector('dialog')!.close();
    spotify.getUserPlaylists.and.returnValue(of({ items: [playlist('b')], next: null, total: 1 }));
    open();
    expect(names()).toEqual(['Playlist b']);
  });

  it('exclut une playlist, et la réintègre', () => {
    create();
    open();
    click(boxes()[0]);
    expect(api.exclude).toHaveBeenCalledOnceWith({ id: 'a', name: 'Playlist a' });
    expect(element.querySelector('.count')!.textContent).toBe('2');
    click(boxes()[1]);
    expect(api.include).toHaveBeenCalledOnceWith('b');
    expect(boxes().map(({ checked }) => checked)).toEqual([true, false]);
  });

  it("attend la fin d'un enregistrement avant le suivant", () => {
    const response = new Subject<null>();
    api.exclude.and.returnValue(response);
    create();
    open();
    click(boxes()[0]);
    click(boxes()[0]);
    expect(api.include).not.toHaveBeenCalled();
    response.complete();
    expect(api.include).toHaveBeenCalledOnceWith('a');
  });

  it("revient en arrière si l'enregistrement échoue, sans bloquer les suivants", () => {
    const response = new Subject<never>();
    api.exclude.and.returnValue(response);
    create();
    open();
    click(boxes()[0]);
    response.error(new Error('refusé'));
    fixture.detectChanges();
    expect(boxes()[0].checked).toBeFalse();
    expect(element.querySelector('.error')!.textContent).toContain('Playlist a');
    click(boxes()[1]);
    expect(api.include).toHaveBeenCalledOnceWith('b');
  });

  it('garde visible une exclusion qui ne fait plus partie des playlists', () => {
    api.getExcluded.and.returnValue(of([{ id: 'z', name: 'Disparue' }]));
    create();
    open();
    expect(names()).toContain('Disparue');
  });

  it('cherche dans les playlists', () => {
    create();
    open();
    const search = element.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'LIST B';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(names()).toEqual(['Playlist b']);
  });

  it('ne propose aucun choix tant que les exclusions ne sont pas lues, et permet de réessayer', () => {
    const failure = throwError(() => new Error('injoignable'));
    api.getExcluded.and.returnValues(failure, failure, of([]));
    create();
    open();
    expect(boxes()).toEqual([]);
    click(element.querySelector<HTMLElement>('.error button')!);
    expect(boxes().length).toBe(2);
  });
});
