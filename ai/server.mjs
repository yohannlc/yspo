// Service local de propositions, pour le développement uniquement : `npm run ai`.
// Il reçoit un titre de l'application, demande à Claude où le ranger, et enregistre la réponse dans la base.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { askClaude } from './claude.mjs';
import { ANSWER_SCHEMA, readAnswer, systemPrompt, trackPrompt } from './prompt.mjs';

const PORT = 3002;
const APP_ORIGIN = 'http://127.0.0.1:8888';
const DB_URL = 'http://127.0.0.1:3001';
/** Numéro d'essai des propositions demandées depuis l'application ; les essais comparés partent de 1. */
const ON_DEMAND_BATCH = 0;
const MAX_BODY = 10_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createAiServer({ ask = askClaude, dbUrl = DB_URL, port = PORT } = {}) {
  /** Demandes en cours, par titre : deux clics ne posent la question qu'une fois. */
  const pending = new Map();

  async function db(path, options) {
    let response;
    try {
      response = await fetch(`${dbUrl}/${path}`, options);
    } catch {
      throw new HttpError(503, 'La base locale ne répond pas. Lance « docker compose up -d ».');
    }
    if (!response.ok) throw new Error(`Base locale : ${response.status} ${await response.text()}`);
    return response;
  }
  const read = async (path) => (await db(path)).json();
  const readSaved = (id) => read(`proposals?batch=eq.${ON_DEMAND_BATCH}&track_id=eq.${id}&order=id`);

  async function suggest(track) {
    const saved = await readSaved(track.id);
    if (saved.length) return saved;

    const [notes, excluded, contents, ratings] = await Promise.all([
      read('playlist_notes'),
      read('excluded_playlists'),
      read('playlist_contents?playlist_id=neq.liked&select=playlist_id,tracks'),
      read('proposals?rating=not.is.null&playlist_id=not.is.null'),
    ]);
    // Sans le contenu des playlists, l'IA répondrait au hasard, et sa réponse serait gardée
    if (!contents.length) {
      throw new HttpError(409, 'Ouvre une fois la présentation « Propositions », pour que l’IA connaisse tes playlists.');
    }
    const data = { notes, excluded, contents, ratings };
    const answer = await ask({
      system: systemPrompt(data),
      prompt: trackPrompt(track, data),
      schema: ANSWER_SCHEMA,
    });
    const found = readAnswer(answer, track, data);
    // « Aucune playlist » s'enregistre aussi, pour ne pas reposer la question
    const rows = found.length ? found : [{ playlist_id: null, playlist_name: null, confidence: 'forte' }];
    await db('proposals?on_conflict=batch,track_id,playlist_id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify(
        rows.map((row) => ({
          batch: ON_DEMAND_BATCH,
          track_id: track.id,
          track_name: track.name,
          artist: track.artist,
          album_image: track.albumImage,
          ...row,
        }))
      ),
    });
    return readSaved(track.id);
  }

  async function handle(request) {
    // Aucun autre site ouvert dans le navigateur ne doit pouvoir consommer l'abonnement
    if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin !== APP_ORIGIN) {
      throw new HttpError(403, 'Requête refusée');
    }
    if (request.method === 'OPTIONS') return null;
    if (request.method !== 'POST' || request.url !== '/suggestions') throw new HttpError(404, 'Adresse inconnue');

    const track = readTrack(await readBody(request));
    let suggestion = pending.get(track.id);
    if (!suggestion) {
      suggestion = suggest(track).finally(() => pending.delete(track.id));
      pending.set(track.id, suggestion);
    }
    return suggestion;
  }

  return createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Vary', 'Origin');
    try {
      const body = await handle(request);
      if (!body) return response.writeHead(204).end();
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      const { status = 502, message = '' } = error instanceof HttpError ? error : {};
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message }));
    }
  });
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HttpError(413, 'Requête trop longue');
  }
  return body;
}

function readTrack(body) {
  let track;
  try {
    track = JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Titre illisible');
  }
  const { id, name, artist, albumImage = '' } = track ?? {};
  const isText = [id, name, artist, albumImage].every((text) => typeof text === 'string');
  if (!isText || !/^[A-Za-z0-9]{1,40}$/.test(id)) {
    throw new HttpError(400, 'Titre illisible');
  }
  return { id, name, artist, albumImage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createAiServer().listen(PORT, '127.0.0.1', () =>
    console.log(`Propositions de l'IA prêtes sur http://127.0.0.1:${PORT} (Ctrl+C pour arrêter)`)
  );
}
