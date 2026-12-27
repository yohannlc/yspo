import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { SpotifyService } from '../spotify.service';
import { PlaylistNotesComponent } from './playlist-notes.component';
import { ProposalsService } from './proposals.service';

const playlist = (id: string) => ({ id, name: `Playlist ${id}`, owner: { id: 'moi' }, images: null });

describe('PlaylistNotesComponent', () => {
  let api: jasmine.SpyObj<ProposalsService>;
  let fixture: ComponentFixture<PlaylistNotesComponent>;
  let element: HTMLElement;

  const create = () => {
    fixture = TestBed.createComponent(PlaylistNotesComponent);
    fixture.componentRef.setInput('excluded', [{ id: 'b', name: 'Playlist b' }]);
    fixture.detectChanges();
    element = fixture.nativeElement;
  };
  const row = (index: number) => element.querySelectorAll('li')[index];
  const write = (index: number, text: string) => {
    const area = row(index).querySelector('textarea')!;
    area.value = text;
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const status = (index: number) => row(index).querySelector('.status')!.textContent!.trim();
  const saved = () => api.describe.calls.allArgs().map(([{ id }, text]) => [id, text]);

  beforeEach(() => {
    localStorage.clear();
    spyOn(console, 'error');
    api = jasmine.createSpyObj('ProposalsService', ['getNotes', 'describe', 'setSelectivity']);
    api.getNotes.and.returnValue(of([{ id: 'a', description: 'Pour courir', summary: 'House rapide', selectivity: 2 }]));
    api.describe.and.returnValue(of(null));
    api.setSelectivity.and.returnValue(of(null));
    const spotify = jasmine.createSpyObj('SpotifyService', ['getUserProfile', 'getUserPlaylists']);
    spotify.getUserProfile.and.returnValue(of({ id: 'moi' }));
    spotify.getUserPlaylists.and.returnValue(
      of({ items: ['b', 'a', 'c'].map((id) => playlist(id)), next: null, total: 3 })
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: ProposalsService, useValue: api },
        { provide: SpotifyService, useValue: spotify },
      ],
    });
  });

  afterEach(() => localStorage.clear());

  it('liste toutes les playlists, les exclues repliées à la fin', () => {
    create();
    expect(Array.from(element.querySelectorAll('h2')).map((name) => name.textContent)).toEqual([
      'Playlist a',
      'Playlist c',
      'Playlist b',
    ]);
    expect(Array.from(element.querySelectorAll('details')).map(({ open }) => open)).toEqual([true, false]);
    expect(row(0).querySelector('textarea')!.value).toBe('Pour courir');
    expect(row(0).textContent).toContain('House rapide');
    expect(row(1).textContent).toContain('Pas encore analysée');
  });

  it('enregistre le degré de sélection, l\'efface en recliquant, et revient en arrière en cas d\'échec', () => {
    create();
    const pick = (level: number) => {
      row(0).querySelectorAll<HTMLElement>('.levels input')[level - 1].click();
      fixture.detectChanges();
    };
    const shown = () => [row(0).querySelectorAll('.filled').length, row(0).querySelector('.level')!.textContent];
    const sent = () => api.setSelectivity.calls.allArgs().map(([{ id }, level]) => [id, level]);
    expect(shown()).toEqual([2, 'Sélection : large']);
    pick(5);
    expect(shown()).toEqual([5, 'Sélection : très serrée']);
    pick(5);
    expect(shown()).toEqual([0, 'Sélection : à indiquer']);
    expect(sent()).toEqual([['a', 5], ['a', null]]);

    pick(3);
    api.setSelectivity.and.returnValue(throwError(() => new Error('refusé')));
    pick(4);
    expect(shown()).toEqual([3, 'Sélection : normale']);
    expect(row(0).textContent).toContain('Non enregistré, réessaie');
  });

  it('enregistre une fois la frappe terminée', fakeAsync(() => {
    create();
    write(1, 'Pour');
    tick(500);
    write(1, 'Pour dormir ');
    tick(500);
    expect(saved()).toEqual([]);
    tick(300);
    fixture.detectChanges();
    expect(saved()).toEqual([['c', 'Pour dormir']]);
    expect(status(1)).toBe('Enregistré');
  }));

  it("enregistre tout de suite en quittant le champ ou l'onglet", fakeAsync(() => {
    create();
    write(0, 'Un');
    row(0).querySelector('textarea')!.dispatchEvent(new Event('blur'));
    expect(saved()).toEqual([['a', 'Un']]);
    write(1, 'Deux');
    fixture.destroy();
    expect(saved()).toEqual([
      ['a', 'Un'],
      ['c', 'Deux'],
    ]);
  }));

  it("n'annonce pas comme enregistré un texte encore en attente", fakeAsync(() => {
    const response = new Subject<null>();
    api.describe.and.returnValue(response);
    create();
    write(0, 'Un');
    tick(800);
    write(0, 'Un deux');
    response.complete();
    fixture.detectChanges();
    expect(status(0)).toBe('Enregistrement…');
    tick(800);
    fixture.detectChanges();
    expect(status(0)).toBe('Enregistré');
  }));

  it("garde le texte si l'enregistrement échoue, et permet de réessayer", fakeAsync(() => {
    api.describe.and.returnValues(
      throwError(() => new Error('refusé')),
      of(null)
    );
    create();
    write(0, 'Important');
    tick(800);
    fixture.detectChanges();
    expect(status(0)).toContain('Non enregistré');
    expect(row(0).querySelector('textarea')!.value).toBe('Important');
    row(0).querySelector<HTMLElement>('.status button')!.click();
    fixture.detectChanges();
    expect(saved()[1]).toEqual(['a', 'Important']);
    expect(status(0)).toBe('Enregistré');
  }));

  it('cherche une playlist par son nom, même parmi les exclues', () => {
    create();
    const search = (text: string) => {
      fixture.componentRef.setInput('search', text);
      fixture.detectChanges();
    };
    const names = () => Array.from(element.querySelectorAll('h2')).map((name) => name.textContent);
    const open = () => Array.from(element.querySelectorAll('details')).map((details) => details.open);

    search('LIST B');
    expect(names()).toEqual(['Playlist b']);
    expect(open()).toEqual([true]);

    search('rien');
    expect(names()).toEqual([]);
    expect(element.textContent).toContain('Aucune playlist trouvée');

    search('');
    expect(names().length).toBe(3);
    expect(open()).toEqual([true, false]);
  });

  it('propose de réessayer quand le chargement échoue', () => {
    api.getNotes.and.returnValues(
      throwError(() => new Error('injoignable')),
      of([])
    );
    create();
    element.querySelector<HTMLElement>('.message button')!.click();
    fixture.detectChanges();
    expect(element.querySelectorAll('li').length).toBe(3);
  });
});
