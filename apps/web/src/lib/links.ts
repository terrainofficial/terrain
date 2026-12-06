/** The marketing site is a separate deployment (see /site). */
export const SITE_URL = ((import.meta.env.VITE_SITE_URL as string | undefined) ?? 'http://localhost:5174').replace(/\/$/, '');
