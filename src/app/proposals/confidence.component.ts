import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Indice de confiance de l'IA : la couleur et le nombre de barres disent la même chose. */
@Component({
  selector: 'app-confidence',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'level()' },
  template: `
    <svg viewBox="0 0 14 12" aria-hidden="true">
      <rect x="0" y="8" width="3" height="4" rx="1" />
      <rect x="5.5" y="4" width="3" height="8" rx="1" />
      <rect x="11" y="0" width="3" height="12" rx="1" />
    </svg>
    <span class="visually-hidden">Confiance </span>
    <span class="level">{{ level() }}</span>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      flex: none;
      padding: 0.1rem 0.55rem;
      border-radius: 1rem;
      background-color: color-mix(in srgb, currentColor 16%, transparent);
      font-size: 0.75rem;
      font-weight: 600;
    }

    svg {
      width: 14px;
      height: 12px;
      fill: currentColor;
    }

    rect {
      opacity: 0.25;
    }

    :host(.forte) {
      color: #4cd27a;
    }

    :host(.moyenne) {
      color: #f2b63d;
    }

    :host(.faible) {
      color: #ff7b72;
    }

    :host(.forte) rect,
    :host(.moyenne) rect:nth-child(-n + 2),
    :host(.faible) rect:first-child {
      opacity: 1;
    }

    .level {
      display: inline-block;
    }

    .level::first-letter {
      text-transform: uppercase;
    }
  `,
})
export class ConfidenceComponent {
  /** « forte », « moyenne » ou « faible ». */
  readonly level = input.required<string>();
}
