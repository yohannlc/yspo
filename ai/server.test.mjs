// Ni la vraie base ni Claude ne sont appelés : `npm run test:ai`.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { afterEach, beforeEach, test } from 'node:test';
import { candidates, readAnswer, systemPrompt, trackPrompt } from './prompt.mjs';
import { createAiServer } from './server.mjs';

const note = (id, more) => ({ playlist_id: id, playlist_name: `Nom ${id}`, description: '', ai_summary: '', selectivity: null, ...more });
const song = (id, artist) => ({ id, name: `Titre ${id}`, artist, image: '' });
const TRACK = { id: 't1', name: 'Nouveau', artist: 'Kygo, Miguel', albumImage: 'https://image' };

let tables;
let asked;
let answer;
let db;
let server;
let port;

const listen = async (instance, at = 0) => {
  instance.listen(at, '127.0.0.1');
  await once(instance, 'listening');
  return instance.address().port;
};

beforeEach(async () => {
  tables = {
    playlist_notes: [note('b', { description: 'Pour rouler', selectivity: 4 }), note('a'), note('x')],
    excluded_playlists: [{ playlist_id: 'x' }],
    playlist_contents: [
      { playlist_id: 'a', tracks: [song('t2', 'Kygo'), song('t3', 'Kygo, Sia')] },
      { playlist_id: 'b', tracks: [] },
    ],
    proposals: [],
  };
  asked = [];
  answer = () => ({ propositions: [{ playlist: 1, confiance: 'forte' }] });
  // Imite PostgREST, pour les seules requêtes du service
  db = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://db');
    const table = url.pathname.slice(1);
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      tables[table].push(...JSON.parse(body));
      return res.writeHead(201).end();
    }
    const isSaved = url.searchParams.get('batch') === 'eq.0';
    const rows = table === 'proposals' && isSaved
      ? tables.proposals.filter((row) => row.batch === 0 && `eq.${row.track_id}` === url.searchParams.get('track_id'))
      : table === 'proposals' ? tables.proposals.filter((row) => row.rating) : tables[table];
    res.end(JSON.stringify(rows));
  });
  const dbUrl = `http://127.0.0.1:${await listen(db)}`;
  // Le service vérifie l'hôte demandé : il lui faut son port avant d'écouter
  const probe = createServer();
  port = await listen(probe);
  probe.close();
  await once(probe, 'close');
  server = createAiServer({ dbUrl, port, ask: async (question) => (asked.push(question), answer()) });
  await listen(server, port);
});

afterEach(() => {
  server.close();
  db.close();
});

const call = ({ body = TRACK, method = 'POST', headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/suggestions', method, headers: { Origin: 'http://127.0.0.1:8888', ...headers } },
      async (res) => {
        let text = '';
        for await (const chunk of res) text += chunk;
        resolve({ status: res.statusCode, body: text && JSON.parse(text) });
      }
    );
    req.on('error', reject);
    req.end(method === 'POST' ? JSON.stringify(body) : undefined);
  });

test('demande une fois, puis répond depuis la base', async () => {
  const [first, second] = await Promise.all([call(), call()]);
  const third = await call();
  assert.equal(asked.length, 1);
  for (const { status, body } of [first, second, third]) {
    assert.equal(status, 200);
    assert.deepEqual(body, [
      { batch: 0, track_id: 't1', track_name: 'Nouveau', artist: 'Kygo, Miguel', album_image: 'https://image', playlist_id: 'a', playlist_name: 'Nom a', confidence: 'forte' },
    ]);
  }
});

test('retient aussi qu’aucune playlist ne convient', async () => {
  answer = () => ({ propositions: [] });
  assert.equal((await call()).body[0].playlist_id, null);
  await call();
  assert.equal(asked.length, 1);
});

test('n’enregistre rien si l’IA échoue, et permet de réessayer', async (t) => {
  t.mock.method(console, 'error', () => {});
  answer = () => {
    throw new Error('panne');
  };
  assert.equal((await call()).status, 502);
  assert.equal(tables.proposals.length, 0);
  answer = () => ({ propositions: [] });
  assert.equal((await call()).status, 200);
});

test('refuse les autres sites et les titres mal formés', async () => {
  assert.equal((await call({ headers: { Origin: 'https://ailleurs.example' } })).status, 403);
  assert.equal((await call({ headers: { Host: `ailleurs.example:${port}` } })).status, 403);
  assert.equal((await call({ method: 'OPTIONS' })).status, 204);
  assert.equal((await call({ method: 'GET' })).status, 404);
  assert.equal((await call({ body: { ...TRACK, id: 'eq.1&x=1' } })).status, 400);
  assert.equal((await call({ body: { ...TRACK, id: undefined } })).status, 400);
  assert.equal((await call({ body: { ...TRACK, name: 'x'.repeat(20_000) } })).status, 413);
  assert.equal(asked.length, 0);
});

test('ne demande rien tant que le contenu des playlists est inconnu', async () => {
  tables.playlist_contents = [];
  assert.equal((await call()).status, 409);
  assert.equal(asked.length, 0);
});

test('décrit les playlists non exclues, et où sont les titres du même artiste', () => {
  const data = { notes: tables.playlist_notes, excluded: tables.excluded_playlists, contents: tables.playlist_contents, ratings: [{ id: 1, playlist_id: 'b', track_id: 't9', track_name: 'Vu', artist: 'Sia', rating: 2 }] };
  assert.deepEqual(candidates(data).map(({ playlist_id }) => playlist_id), ['a', 'b']);
  const [a, b] = systemPrompt(data).split('\n').slice(-2).map((line) => JSON.parse(line));
  assert.equal(a.artistes, 'Kygo ×2, Sia');
  assert.deepEqual([b.regle, b.selection, b.notes], ['Pour rouler', 'serrée', ['Sia – Vu : 2/5']]);
  assert.deepEqual(JSON.parse(trackPrompt(TRACK, data)).memes_artistes_deja_ranges, [
    { playlist: 1, titres: ['Titre t2', 'Titre t3'] },
  ]);
});

test('écarte les numéros inconnus, les doublons et les playlists déjà notées, mais garde celles qui ont le titre', () => {
  const data = { notes: [note('a'), note('b'), note('c')], excluded: [], contents: [{ playlist_id: 'a', tracks: [song('t1', 'Kygo')] }], ratings: [{ playlist_id: 'b', track_id: 't1', rating: 1 }] };
  const propositions = [1, 2, 3, 3, 0, 9].map((playlist) => ({ playlist, confiance: 'forte' }));
  assert.deepEqual(readAnswer({ propositions }, TRACK, data).map(({ playlist_id }) => playlist_id), ['a', 'c']);
  assert.throws(() => readAnswer({}, TRACK, data));
});
