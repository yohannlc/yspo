import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Pochette d'une playlist, ou une icône à défaut. */
@Component({
  selector: 'app-cover',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.liked]': 'isLiked()' },
  template: `
    @if (image()) {
      <img [src]="image()" alt="" width="40" height="40" loading="lazy" />
    } @else {
      <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="isLiked() ? heart : note" /></svg>
    }
  `,
  styles: `
    :host {
      flex: none;
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border-radius: 4px;
      background-color: var(--border);
      color: var(--text-muted);
      overflow: hidden;
    }

    :host(.liked) {
      background: linear-gradient(135deg, var(--primary-color), var(--secondary-color));
      color: var(--background);
    }

    img {
      display: block;
      object-fit: cover;
    }

    svg {
      width: 1.25rem;
      height: 1.25rem;
      fill: currentColor;
    }
  `,
})
export class CoverComponent {
  readonly image = input('');
  /** Titres likés, qui n'ont pas de pochette. */
  readonly isLiked = input(false);

  readonly heart = 'M12 21 4.5 13.6a5 5 0 0 1 7.5-6.5 5 5 0 0 1 7.5 6.5z';
  readonly note = 'M9 4v11.3a3.5 3.5 0 1 0 2 3.2V8h7V4z';
}
