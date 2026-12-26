import { TestBed } from '@angular/core/testing';
import { LayoutService } from '../layout.service';
import { SettingsComponent } from './settings.component';

describe('SettingsComponent', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('change de présentation et retient le choix', () => {
    const fixture = TestBed.createComponent(SettingsComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const dialog = element.querySelector('dialog')!;

    element.querySelector<HTMLElement>('.open')!.click();
    expect(dialog.open).toBeTrue();
    expect(TestBed.inject(LayoutService).layout()).toBe('table');

    element.querySelectorAll<HTMLElement>('.layout')[1].click();
    expect(dialog.open).toBeFalse();
    expect(TestBed.inject(LayoutService).layout()).toBe('focus');
    TestBed.resetTestingModule();
    expect(TestBed.inject(LayoutService).layout()).toBe('focus');
  });
});
