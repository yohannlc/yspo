import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { Track } from '../spotify.models';
import { Proposal, ProposalsService } from './proposals.service';
import { SuggestionsService } from './suggestions.service';

const track: Track = { id: 't1', name: 'Titre', artist: 'Artiste', albumImage: '', songUrl: '' };
const proposal = (playlistId: string | null, more: Partial<Proposal> = {}): Proposal => ({
  id: 1,
  track,
  playlistId,
  playlist: playlistId,
  confidence: 'forte',
  rating: null,
  ...more,
});

describe('SuggestionsService', () => {
  let api: jasmine.SpyObj<ProposalsService>;
  let service: SuggestionsService;
  const shown = () => service.get('t1').proposals.map(({ playlistId }) => playlistId);

  beforeEach(() => {
    spyOn(console, 'error');
    api = jasmine.createSpyObj('ProposalsService', ['getForTrack', 'getExcluded', 'suggest']);
    api.getForTrack.and.returnValue(of([]));
    api.getExcluded.and.returnValue(of([{ id: 'x', name: 'x' }]));
    TestBed.configureTestingModule({ providers: [{ provide: ProposalsService, useValue: api }] });
    service = TestBed.inject(SuggestionsService);
    (service as { isAvailable: boolean }).isAvailable = true;
  });

  it('montre ce que la base sait déjà, sans les playlists exclues ou mal notées', () => {
    api.getForTrack.and.returnValue(
      of([
        proposal('moyen', { confidence: 'moyenne' }),
        proposal('sûr', { rating: 5 }),
        proposal('refusé', { rating: 2 }),
        proposal('x'),
        proposal('sûr'),
      ])
    );
    service.load('t1');
    service.load('t1');
    expect(shown()).toEqual(['sûr', 'moyen']);
    expect(service.get('t1').isAnswered).toBeFalse();
    expect(api.getForTrack).toHaveBeenCalledTimes(1);
    expect(api.suggest).not.toHaveBeenCalled();
  });

  it('sait que l’IA a déjà répondu « aucune »', () => {
    api.getForTrack.and.returnValue(of([proposal(null, { isOnDemand: true })]));
    service.load('t1');
    expect(service.get('t1')).toEqual({ status: 'idle', isAnswered: true, proposals: [] });
  });

  it('demande à l’IA une seule fois à la fois, et ajoute sa réponse à celles déjà connues', () => {
    api.getForTrack.and.returnValue(of([proposal('connu')]));
    const answer = new Subject<Proposal[]>();
    api.suggest.and.returnValue(answer);
    service.load('t1');
    service.ask(track);
    service.ask(track);
    expect(api.suggest).toHaveBeenCalledOnceWith(track);
    expect(service.get('t1').status).toBe('loading');
    expect(shown()).toEqual(['connu']);

    answer.next([proposal('nouveau', { isOnDemand: true })]);
    expect(shown()).toEqual(['nouveau', 'connu']);
    expect(service.get('t1').isAnswered).toBeTrue();
    expect(service.get('t1').status).toBe('idle');
  });

  it('explique un échec, et permet de réessayer', () => {
    api.suggest.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    service.ask(track);
    expect(service.get('t1').error).toContain('npm run ai');

    api.suggest.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503, error: { message: 'Base arrêtée' } })));
    service.ask(track);
    expect(service.get('t1').error).toBe('Base arrêtée');

    api.suggest.and.returnValue(of([proposal('a', { isOnDemand: true })]));
    service.ask(track);
    expect(service.get('t1').error).toBeUndefined();
    expect(shown()).toEqual(['a']);
  });

  it('relit la base plus tard si elle ne répondait pas', () => {
    api.getForTrack.and.returnValue(throwError(() => new Error('arrêtée')));
    service.load('t1');
    api.getForTrack.and.returnValue(of([proposal('a')]));
    service.load('t1');
    expect(shown()).toEqual(['a']);
  });

  it('ne fait rien en production', () => {
    (service as { isAvailable: boolean }).isAvailable = false;
    service.load('t1');
    service.ask(track);
    expect(api.getForTrack).not.toHaveBeenCalled();
    expect(api.suggest).not.toHaveBeenCalled();
  });
});
