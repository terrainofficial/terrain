/** The marketing site is a separate deployment (see /site). */
export const SITE_URL = ((import.meta.env.VITE_SITE_URL as string | undefined) || (import.meta.env.PROD ? 'https://theaiterrain.vercel.app' : 'http://localhost:5174')).replace(/\/$/, '');
