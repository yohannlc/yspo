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

## Organisation

| Fichier (`src/app`) | Rôle |
| --- | --- |
| `spotify-auth.service.ts` | Connexion (Authorization Code + PKCE), stockage et renouvellement des tokens |
| `spotify.interceptor.ts` | Ajoute le token aux appels API, gère les erreurs 401 et 429 |
| `spotify.service.ts` | Appels à l'API Spotify |
| `spotify.models.ts` | Types de l'API et de l'application |
| `playlist-content.service.ts` | Contenu des playlists : lecture, ajout et retrait de titres |
| `playlist-list.ts` | Chargement, ordre, groupes et recherche des playlists |
| `playback.service.ts` | Suivi et commandes de la lecture en cours |
| `layout.service.ts`, `settings/` | Choix de la présentation |
| `welcome/` | Écran de connexion |
| `primeng-playlist/` | Recherche, sélection, ordre et groupes de playlists |
| `primeng-music/` | Tableau des titres likés |
| `focus-view/` | Présentation « Titre par titre » ; réutilise `primeng-playlist/` pour organiser les playlists |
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
