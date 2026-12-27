import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { environment } from '../../environments/environment';
import { Track } from '../spotify.models';
import { CONFIDENCES, Proposal, ProposalsService } from './proposals.service';

/** Ce que l'IA propose pour un titre. */
export interface Suggestion {
  status: 'idle' | 'loading' | 'error';
  /** L'IA a répondu à une demande faite pour ce titre, même par « aucune playlist ». */
  isAnswered: boolean;
  /** La plus sûre d'abord, une par playlist. */
  proposals: Proposal[];
  error?: string;
}

const EMPTY_SUGGESTION: Suggestion = { status: 'idle', isAnswered: false, proposals: [] };
/** À partir de cette note, l'utilisateur ne veut pas de la playlist pour ce titre. */
const MAX_REJECTED_RATING = 2;

/** Demande à l'IA où ranger un titre, à travers le service local (voir ai/server.mjs). */
@Injectable({ providedIn: 'root' })
export class SuggestionsService {
  private readonly api = inject(ProposalsService);

  /** Le service n'existe qu'en développement. */
  readonly isAvailable = !!environment.aiUrl;
  private readonly suggestions = signal<ReadonlyMap<string, Suggestion>>(new Map());

  get(trackId: string): Suggestion {
    return this.suggestions().get(trackId) ?? EMPTY_SUGGESTION;
  }

  /** Lit ce que la base sait déjà du titre, sans rien demander à l'IA. */
  load(trackId: string): void {
    if (!this.isAvailable || !trackId || this.suggestions().has(trackId)) return;
    this.set(trackId, EMPTY_SUGGESTION);
    forkJoin([this.api.getForTrack(trackId), this.api.getExcluded()])
      .pipe(
        map(([proposals, excluded]) => {
          const excludedIds = new Set(excluded.map(({ id }) => id));
          return proposals.filter(({ playlistId }) => !playlistId || !excludedIds.has(playlistId));
        })
      )
      .subscribe({
        next: (proposals) => {
          // Une demande partie entre-temps en dira plus
          if (this.get(trackId) === EMPTY_SUGGESTION) this.set(trackId, toSuggestion(proposals));
        },
        error: (error) => {
          // La base est peut-être arrêtée : on pourra relire en revenant sur le titre
          console.error('Propositions du titre non lues', error);
          this.suggestions.update((all) => new Map([...all].filter(([id, value]) => id !== trackId || value !== EMPTY_SUGGESTION)));
        },
      });
  }

  ask(track: Track): void {
    const known = this.get(track.id);
    if (!this.isAvailable || !track.id || known.status === 'loading') return;
    this.set(track.id, { ...known, status: 'loading', error: undefined });
    this.api.suggest(track).subscribe({
      next: (proposals) =>
        this.set(track.id, { ...toSuggestion([...proposals, ...known.proposals]), isAnswered: true }),
      error: (error) => {
        console.error("L'IA n'a pas répondu", error);
        this.set(track.id, { ...known, status: 'error', error: toMessage(error) });
      },
    });
  }

  private set(trackId: string, suggestion: Suggestion): void {
    this.suggestions.update((all) => new Map(all).set(trackId, suggestion));
  }
}

function toSuggestion(all: Proposal[]): Suggestion {
  const byPlaylist = new Map<string, Proposal>();
  for (const proposal of all) {
    const { playlistId, rating } = proposal;
    if (!playlistId || (rating !== null && rating <= MAX_REJECTED_RATING) || byPlaylist.has(playlistId)) continue;
    byPlaylist.set(playlistId, proposal);
  }
  return {
    status: 'idle',
    isAnswered: all.some(({ isOnDemand }) => isOnDemand),
    proposals: [...byPlaylist.values()].sort(
      (a, b) => CONFIDENCES.indexOf(a.confidence) - CONFIDENCES.indexOf(b.confidence)
    ),
  };
}

function toMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (!error.status) return 'Le service de propositions est arrêté. Lance « npm run ai » dans le projet.';
    if (error.error?.message) return error.error.message;
  }
  return "L'IA n'a pas pu répondre.";
}
