import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SourcePickerComponent } from './source-picker.component';

describe('SourcePickerComponent', () => {
  let fixture: ComponentFixture<SourcePickerComponent>;
  let element: HTMLElement;
  let chosen: string[];

  beforeEach(() => {
    fixture = TestBed.createComponent(SourcePickerComponent);
    element = fixture.nativeElement;
    fixture.componentRef.setInput('entries', [
      { key: 'a', playlists: [{ id: 'a', name: 'Été', image: 'data:,a' }] },
      { key: 'group:Soirée', group: { name: 'Soirée', ids: ['b'] }, playlists: [{ id: 'b', name: 'Rock', image: '' }] },
    ]);
    chosen = [];
    fixture.componentInstance.sourceChange.subscribe((id) => chosen.push(id));
    fixture.detectChanges();
  });

  const menu = () => element.querySelector<HTMLElement>('.menu')!;
  const names = () => Array.from(element.querySelectorAll('.option .name'), (name) => name.textContent);
  const open = () => {
    element.querySelector<HTMLElement>('.trigger')!.click();
    fixture.detectChanges();
  };
  const search = (value: string) => {
    const field = element.querySelector('input')!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const press = (key: string) => {
    element.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    fixture.detectChanges();
  };

  it('affiche la liste actuelle avec sa pochette', () => {
    expect(element.querySelector('.trigger .name')!.textContent).toBe('Titres likés');
    fixture.componentRef.setInput('source', 'a');
    fixture.detectChanges();
    expect(element.querySelector('.trigger .name')!.textContent).toBe('Été');
    expect(element.querySelector('.trigger img')!.getAttribute('src')).toBe('data:,a');
  });

  it('propose les titres likés puis les playlists, avec une recherche sans accents', () => {
    open();
    expect(menu().matches(':popover-open')).toBeTrue();
    expect(document.activeElement).toBe(element.querySelector('input'));
    expect(names()).toEqual(['Titres likés', 'Été', 'Rock']);
    search('ete');
    expect(names()).toEqual(['Été']);
    // Le nom d'un groupe donne ses playlists.
    search('soiree');
    expect(names()).toEqual(['Rock']);
    search('zzz');
    expect(names()).toEqual([]);
    press('Enter');
    expect(chosen).toEqual([]);
  });

  it('choisit au clavier, ferme la liste et repart d’une recherche vide', () => {
    open();
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowUp');
    press('Enter');
    expect(chosen).toEqual(['a']);
    expect(menu().matches(':popover-open')).toBeFalse();

    open();
    search('rock');
    element.querySelector<HTMLElement>('.option')!.click();
    expect(chosen).toEqual(['a', 'b']);
    open();
    expect(names().length).toBe(3);
  });
});
