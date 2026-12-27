# yspo

Application Angular pour ranger ses titres likés Spotify dans ses playlists : chaque titre est une ligne, chaque playlist active une colonne, et une case à cocher ajoute ou retire le titre.

Le bouton ⚙ permet de choisir une autre présentation, « Titre par titre » : une liste de titres (likés ou d'une playlist), et à côté toutes les playlists avec un interrupteur pour le titre sélectionné ou en cours de lecture. Les flèches haut et bas passent d'un titre à l'autre, et Entrée lance celui choisi. Un lecteur pilote l'appareil Spotify actif.

## Développement

```bash
npm install
npm start        # http://127.0.0.1:8888
npm test         # tests unitaires (Karma + Chrome)
npm run build    # build de production dans dist/spotify
```

Utiliser `127.0.0.1` et non `localhost` : l'adresse doit correspondre à l'URI de redirection déclarée dans le [tableau de bord Spotify](https://developer.spotify.com/dashboard).

| Environnement | URI de redirection |
| --- | --- |
| Développement | `http://127.0.0.1:8888/callback` |
| Production | `https://yspo.vercel.app/callback` |

En production, l'hébergeur doit servir `index.html` pour `/callback`.

### Propositions de l'IA, titre par titre

En développement, un bouton « Proposer » demande à Claude où ranger le titre choisi dans « Titre par titre ». Il passe par un service local, à lancer à côté de `npm start` et de la base ci-dessous :

```bash
npm run ai         # http://127.0.0.1:3002
npm run test:ai    # tests du service, sans base ni appel à Claude
```

Le service utilise [Claude Code](https://claude.com/claude-code), installé et connecté sur la machine : chaque demande compte dans l'abonnement. Il lui envoie le titre, et pour chaque playlist non exclue sa description, son résumé, son degré de sélection, ses artistes et les notes déjà données. Claude n'a ni outil ni accès aux fichiers. La réponse, même « aucune », est enregistrée dans `proposals` avec le numéro d'essai 0 : un titre n'est demandé qu'une fois. `YSPO_AI_MODEL` change le modèle (`claude-opus-5-6` par défaut).

### Base de données locale

La présentation « Propositions » (bouton ⚙) affiche les playlists proposées par l'IA, une ou plusieurs par titre, et enregistre une note sur 5 étoiles pour chacune. Un bouton ajoute le titre à la playlist proposée dans Spotify, ou l'en retire. Elle n'existe qu'en développement et lit une base Postgres locale, à travers [PostgREST](https://postgrest.org) :

```bash
docker compose up -d     # démarre la base (port 5432) et son API (http://127.0.0.1:3001)
docker compose exec db psql -U yspo -c 'select track_name, playlist_name, rating from api.proposals'
docker compose down      # arrête, en gardant les données ; avec -v, les efface, notes comprises
```

Les propositions s'ajoutent par l'API :

```bash
curl -H "Content-Type: application/json" --data-binary "@db/proposals.local.json" -H "Prefer: resolution=ignore-duplicates" "http://127.0.0.1:3001/proposals?on_conflict=batch,track_id,playlist_id"
```

La commande peut être relancée : les propositions déjà présentes sont ignorées et gardent leur note. Les fichiers `db/*.local.json` contiennent des données personnelles et ne sont pas versionnés. La structure de la base est décrite dans `db/init/schema.sql`, lu seulement à sa création : une modification est aussi à appliquer à la main aux bases existantes (`alter table …`, puis `notify pgrst, 'reload schema'`).

Le bouton « Exclusions » choisit les playlists à ne pas proposer. L'onglet « Playlists » les décrit toutes : `description` est la règle écrite par l'utilisateur ; `ai_summary` est ce que l'IA a compris, qu'elle seule écrit, et qui a le même poids ; `selectivity` est le degré de sélection choisi par l'utilisateur, de 1 (très large) à 5 (très serrée). Ouvrir la présentation y inscrit toutes les playlists de l'utilisateur, et recopie dans `playlist_contents` les titres de celles qui ne sont pas exclues, ainsi que les titres likés (`playlist_id` = `liked`). L'IA doit lire ces trois listes avant chaque série de propositions :

```bash
curl http://127.0.0.1:3001/excluded_playlists
curl http://127.0.0.1:3001/playlist_notes
curl http://127.0.0.1:3001/playlist_contents
```

## Organisation

| Fichier (`src/app`) | Rôle |
| --- | --- |
| `spotify-auth.service.ts` | Connexion (Authorization Code + PKCE), stockage et renouvellement des tokens |
| `spotify.interceptor.ts` | Ajoute le token aux appels API, gère les erreurs 401 et 429 |
| `spotify.service.ts` | Appels à l'API Spotify |
| `spotify.models.ts` | Types de l'API et de l'application |
| `playlist-content.service.ts` | Contenu des playlists : lecture, ajout et retrait de titres |
| `playlist-list.ts` | Chargement, ordre, groupes et recherche des playlists |
| `own-playlists.service.ts` | Liste des playlists retenue sur le navigateur, pour la présentation « Propositions » |
| `playback.service.ts` | Suivi et commandes de la lecture en cours |
| `layout.service.ts`, `settings/` | Choix de la présentation |
| `welcome/` | Écran de connexion |
| `primeng-playlist/` | Recherche, sélection, ordre et groupes de playlists |
| `primeng-music/` | Tableau des titres likés |
| `focus-view/` | Présentation « Titre par titre » ; réutilise `primeng-playlist/` pour organiser les playlists |
| `proposals/` | Présentation « Propositions » : playlists proposées par l'IA, à noter (développement uniquement) |
| `../../ai/` | Service local qui interroge Claude pour « Titre par titre » (développement uniquement) |
| `player/` | Lecteur |
| `source-picker/` | Choix de la liste de titres affichée |
| `playlist-menu/` | Menu de playlists avec recherche, commun au choix de la liste et aux groupes |

## Limites

- Les colonnes du tableau suivent l'ordre de la liste des playlists.
- La sélection, l'ordre et les groupes sont enregistrés dans le navigateur, pas dans Spotify.
- Environ 200 playlists chargées au maximum. Les titres likés sont chargés au fil du défilement, sans limite.
- Le bouton de lecture lance le titre sur l'appareil où Spotify est déjà en cours de lecture (compte Premium requis). Sinon, il ouvre le titre dans Spotify.
- L'API Spotify ne sait pas chercher dans une liste de titres : la première recherche charge toute la liste. Une playlist est chargée en entier dès son ouverture.
- L'API Spotify n'envoie pas de notifications : la lecture en cours est relue toutes les 5 secondes, et les playlists à l'ouverture d'une présentation.
- Seules les playlists appartenant à l'utilisateur sont affichées.
