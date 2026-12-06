import { Hono } from 'hono';
import { z } from 'zod';
import { audit, type Env } from './context';
import { csrfProtection, requireAuth } from './security';
import { destroySessions } from './sessions';
import { publicUser } from './auth';

export function accountRoutes() {
  const app = new Hono<Env>();
  app.use('*', requireAuth, csrfProtection);

  app.get('/export', (c) => {
    const { db } = c.get('deps');
    const userId = c.get('auth')!.user.id;
    audit(db, userId, 'account.export');
    const records = db.all<{ collection: string; id: string; rev: number; deleted: number; data: string; updated_at: string }>('SELECT collection, id, rev, deleted, data, updated_at FROM records WHERE user_id = ?', userId);
    const body = {
      exportedAt: new Date().toISOString(),
      note: 'Everything Terrain holds about you on the server. Provider tokens are never exported. Personal context appears only as end-to-end encrypted ciphertext.',
      user: publicUser(db, userId),
      records: records.map((r) => ({ collection: r.collection, id: r.id, rev: Number(r.rev), deleted: !!r.deleted, updatedAt: r.updated_at, data: JSON.parse(String(r.data)) })),
      audit: db.all('SELECT ts, action, detail FROM audit WHERE user_id = ? ORDER BY id', userId),
    };
    c.header('Content-Disposition', 'attachment; filename="terrain-export.json"');
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });

  app.get('/audit', (c) => {
    const { db } = c.get('deps');
    const rows = db.all<{ ts: string; action: string; detail: string | null }>('SELECT ts, action, detail FROM audit WHERE user_id = ? ORDER BY id DESC LIMIT 200', c.get('auth')!.user.id);
    return c.json({ events: rows.map((r) => ({ ts: r.ts, action: r.action, detail: r.detail ? JSON.parse(String(r.detail)) : null })) });
  });

  async function revokeGithub(c: import('hono').Context<Env>, userId: string) {
    const deps = c.get('deps');
    const row = deps.db.get<{ token_enc: string | null; provider_user_id: string }>("SELECT token_enc, provider_user_id FROM identities WHERE user_id = ? AND provider = 'github'", userId);
    if (!row?.token_enc || !deps.config.github) return;
    const token = deps.keys.open('github-token', String(row.token_enc), String(row.provider_user_id));
    if (!token) return;
    try {
      await deps.fetch(`https://api.github.com/applications/${deps.config.github.id}/grant`, {
        method: 'DELETE',
        headers: { authorization: 'Basic ' + Buffer.from(`${deps.config.github.id}:${deps.config.github.secret}`).toString('base64'), accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'terrain' },
        body: JSON.stringify({ access_token: token }),
      });
    } catch { /* best effort: the token is deleted locally regardless */ }
  }

  app.delete('/identities/:provider', async (c) => {
    const deps = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const provider = c.req.param('provider');
    if (provider !== 'google' && provider !== 'github') return c.json({ error: 'bad_request' }, 400);
    const count = Number(deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM identities WHERE user_id = ?', userId)!.n);
    if (count < 2) return c.json({ error: 'last_identity', hint: 'Connect another sign-in method first, or delete your account.' }, 409);
    if (provider === 'github') await revokeGithub(c, userId);
    deps.db.run('DELETE FROM identities WHERE user_id = ? AND provider = ?', userId, provider);
    audit(deps.db, userId, 'identity.unlink', { provider });
    return c.json({ ok: true });
  });

  app.delete('/', async (c) => {
    const deps = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const body = z.object({ confirm: z.literal('DELETE') }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'confirmation_required' }, 400);
    await revokeGithub(c, userId);
    destroySessions(c, { userId });
    audit(deps.db, null, 'account.delete', { userId }); // retained without a user reference for abuse/audit purposes
    deps.db.run('DELETE FROM users WHERE id = ?', userId); // cascades identities, sessions, records, seq
    deps.db.run('DELETE FROM audit WHERE user_id = ?', userId);
    return c.json({ ok: true });
  });

  return app;
}
