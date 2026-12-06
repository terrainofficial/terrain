import { Hono } from 'hono';
import { MAX_RECORD_BYTES, SyncPushBody, CollectionSchema, type SyncPullResponse, type SyncPushResponse, type SyncRecordOut } from '@terrain/shared';
import { audit, type Env } from './context';
import { csrfProtection, requireAuth } from './security';

const MAX_RECORDS_PER_USER = 50_000;
const MAX_BYTES_PER_USER = 100 * 1024 * 1024;

interface Row { collection: string; id: string; rev: number; seq: number; deleted: number; data: string; updated_at: string }
const out = (r: Row): SyncRecordOut => ({ collection: String(r.collection), id: String(r.id), rev: Number(r.rev), seq: Number(r.seq), deleted: !!r.deleted, data: JSON.parse(String(r.data)) as Record<string, unknown>, updatedAt: String(r.updated_at) });

/** Server-side guards that make the "secrets and plaintext context never leave the device" promises enforceable. */
function validateRecord(collection: string, id: string, data: Record<string, unknown>): string | null {
  if (data['id'] !== id) return 'id_mismatch';
  if (typeof data['updatedAt'] !== 'string') return 'missing_updatedAt';
  if (collection === 'context') {
    // personal context is accepted only as client-side encrypted blobs
    if (data['v'] !== 1 || data['alg'] !== 'AES-256-GCM' || typeof data['ct'] !== 'string' || typeof data['iv'] !== 'string' || typeof data['salt'] !== 'string') return 'context_must_be_encrypted';
    if (Object.keys(data).some((k) => !['id', 'updatedAt', 'createdAt', 'v', 'alg', 'kdf', 'iter', 'salt', 'iv', 'ct'].includes(k))) return 'context_has_plaintext_fields';
  }
  if (collection === 'mcpServers' && ('headers' in data || 'secrets' in data || 'token' in data)) return 'secrets_not_allowed';
  if (collection === 'settings' && ('apiKeys' in data || 'providerKeys' in data)) return 'secrets_not_allowed';
  return null;
}

export function syncRoutes() {
  const app = new Hono<Env>();
  app.use('*', requireAuth, csrfProtection);

  app.get('/pull', (c) => {
    const { db } = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const cursor = Math.max(0, parseInt(c.req.query('cursor') ?? '0', 10) || 0);
    const limit = 200;
    const rows = db.all<Row>('SELECT collection, id, rev, seq, deleted, data, updated_at FROM records WHERE user_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?', userId, cursor, limit + 1);
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const body: SyncPullResponse = { records: page.map(out), cursor: page.length ? Number(page[page.length - 1]!.seq) : cursor, more };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });

  app.post('/push', async (c) => {
    const deps = c.get('deps');
    const { db } = deps;
    const userId = c.get('auth')!.user.id;
    const raw = await c.req.text();
    if (raw.length > 4 * 1024 * 1024) return c.json({ error: 'payload_too_large' }, 413);
    let json: unknown;
    try { json = JSON.parse(raw); } catch { return c.json({ error: 'bad_request' }, 400); }
    const parsed = SyncPushBody.safeParse(json);
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const result: SyncPushResponse = { applied: [], conflicts: [], rejected: [] };

    db.tx(() => {
      db.run('INSERT OR IGNORE INTO user_seq(user_id, seq) VALUES (?, 0)', userId);
      const usage = db.get<{ n: number; b: number | null }>('SELECT COUNT(*) AS n, SUM(bytes) AS b FROM records WHERE user_id = ?', userId);
      let n = Number(usage?.n ?? 0), bytes = Number(usage?.b ?? 0);
      for (const rec of parsed.data.records) {
        const key = { collection: rec.collection, id: rec.id };
        const serialized = JSON.stringify(rec.data);
        const size = Buffer.byteLength(serialized);
        if (size > MAX_RECORD_BYTES) { result.rejected.push({ ...key, reason: 'record_too_large' }); continue; }
        const invalid = validateRecord(rec.collection, rec.id, rec.data);
        if (invalid) { result.rejected.push({ ...key, reason: invalid }); continue; }
        const cur = db.get<Row & { bytes: number }>('SELECT collection, id, rev, seq, deleted, data, updated_at, bytes FROM records WHERE user_id = ? AND collection = ? AND id = ?', userId, rec.collection, rec.id);
        if (cur && Number(cur.rev) !== rec.baseRev) { result.conflicts.push({ ...key, server: out(cur) }); continue; }
        if (!cur && rec.baseRev !== 0) { result.conflicts.push({ ...key, server: { collection: rec.collection, id: rec.id, rev: 0, seq: 0, deleted: true, data: {}, updatedAt: '' } }); continue; }
        if (!cur && (n + 1 > MAX_RECORDS_PER_USER || bytes + size > MAX_BYTES_PER_USER)) { result.rejected.push({ ...key, reason: 'quota_exceeded' }); continue; }
        const seq = Number(db.get<{ seq: number }>('UPDATE user_seq SET seq = seq + 1 WHERE user_id = ? RETURNING seq', userId)!.seq);
        const rev = cur ? Number(cur.rev) + 1 : 1;
        const updatedAt = String(rec.data['updatedAt']);
        if (cur) { bytes += size - Number(cur.bytes); db.run('UPDATE records SET rev = ?, seq = ?, deleted = ?, data = ?, bytes = ?, updated_at = ?, device_id = ? WHERE user_id = ? AND collection = ? AND id = ?', rev, seq, rec.deleted ? 1 : 0, serialized, size, updatedAt, parsed.data.deviceId, userId, rec.collection, rec.id); }
        else { n++; bytes += size; db.run('INSERT INTO records(user_id, collection, id, rev, seq, deleted, data, bytes, updated_at, device_id) VALUES (?,?,?,?,?,?,?,?,?,?)', userId, rec.collection, rec.id, rev, seq, rec.deleted ? 1 : 0, serialized, size, updatedAt, parsed.data.deviceId); }
        result.applied.push({ ...key, rev, seq });
      }
      audit(db, userId, 'sync.push', { applied: result.applied.length, conflicts: result.conflicts.length, rejected: result.rejected.length });
    });
    return c.json(result);
  });

  /** Delete cloud copies. `collection` limits it (e.g. only the encrypted personal context). */
  app.delete('/data', (c) => {
    const { db } = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const col = c.req.query('collection');
    let r;
    if (col) {
      const p = CollectionSchema.safeParse(col);
      if (!p.success) return c.json({ error: 'bad_request' }, 400);
      r = db.run('DELETE FROM records WHERE user_id = ? AND collection = ?', userId, p.data);
    } else r = db.run('DELETE FROM records WHERE user_id = ?', userId);
    audit(db, userId, 'sync.delete', { collection: col ?? 'all', count: Number(r.changes) });
    return c.json({ deleted: Number(r.changes) });
  });

  return app;
}
