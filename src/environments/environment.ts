export const environment = {
    production: true,
    redirectUri: 'https://yspo.vercel.app/callback',
    /** API de la base locale (voir compose.yaml), qui n'existe qu'en développement. */
    proposalsUrl: null as string | null,
    /** Service de propositions de l'IA (voir ai/server.mjs), lui aussi réservé au développement. */
    aiUrl: null as string | null,
};
