-- Structure de la base locale, lue une seule fois, à sa création (voir compose.yaml).
-- L'application et le service de propositions n'y accèdent qu'à travers PostgREST, avec le rôle `web`.

create schema api;
create role web nologin;
grant usage on schema api to web;


-- Playlists -----------------------------------------------------------------------------------------

-- Ce que chaque playlist doit contenir, selon l'utilisateur et selon l'IA
create table api.playlist_notes (
  playlist_id text primary key,
  playlist_name text not null,
  -- Règle écrite par l'utilisateur
  description text not null default '',
  -- Ce que l'IA a compris de la playlist, qu'elle seule écrit
  ai_summary text not null default '',
  -- Degré de sélection choisi par l'utilisateur, de 1 (très large) à 5 (très serrée) ; null s'il ne l'a pas indiqué
  selectivity smallint check (selectivity between 1 and 5)
);

grant select, insert, update on api.playlist_notes to web;

-- Titres des playlists, recopiés de Spotify par l'application : l'IA y voit ce que l'utilisateur y range déjà.
-- La ligne `liked` contient les titres likés, à ranger.
create table api.playlist_contents (
  playlist_id text primary key,
  playlist_name text not null,
  -- Version donnée par Spotify : la playlist n'est relue que si elle a changé
  snapshot_id text not null,
  -- [{ "id", "name", "artist", "image" }]
  tracks jsonb not null
);

grant select, insert, update on api.playlist_contents to web;

-- Playlists que l'IA ne doit pas proposer, choisies par l'utilisateur
create table api.excluded_playlists (
  playlist_id text primary key,
  playlist_name text not null
);

grant select, insert, delete on api.excluded_playlists to web;


-- Propositions --------------------------------------------------------------------------------------

-- Playlists proposées par l'IA : une ligne par titre et par playlist
create table api.proposals (
  id integer generated always as identity primary key,
  -- Numéro de l'essai, pour comparer les notes d'un essai à l'autre ; 0 : demandé titre par titre
  batch integer not null,
  track_id text not null,
  track_name text not null,
  artist text not null,
  album_image text not null default '',
  -- Playlist proposée, null si aucune ne convient
  playlist_id text,
  playlist_name text,
  confidence text not null check (confidence in ('forte', 'moyenne', 'faible')),
  -- Note de l'utilisateur, en étoiles ; null tant qu'il n'a pas noté
  rating smallint check (rating between 1 and 5),
  check ((playlist_id is null) = (playlist_name is null)),
  unique nulls not distinct (batch, track_id, playlist_id)
);

-- Une proposition s'ajoute et se note, mais ne se modifie pas et ne se supprime pas
grant
  select,
  insert (batch, track_id, track_name, artist, album_image, playlist_id, playlist_name, confidence),
  update (rating)
on api.proposals to web;
