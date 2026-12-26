import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { PlaybackService } from '../playback.service';
import { pickImage } from '../spotify.models';

/** Télécommande de la lecture en cours sur l'appareil Spotify actif. */
@Component({
  selector: 'app-player',
  templateUrl: './player.component.html',
  styleUrl: './player.component.css',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerComponent {
  readonly playback = inject(PlaybackService);
  readonly pickImage = pickImage;

  /** Position visée pendant que l'utilisateur déplace le curseur. */
  readonly seeking = signal<number | null>(null);
  readonly position = computed(() => this.seeking() ?? this.playback.position());

  seek(position: number): void {
    this.seeking.set(null);
    this.playback.seek(position);
  }

  formatTime(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  artists(artists: { name: string }[] | undefined): string {
    return artists?.map(({ name }) => name).join(', ') ?? '';
  }
}
