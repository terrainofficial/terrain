import { z } from 'zod';
import { SYNC_COLLECTIONS } from './domain';

export const IdSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const CollectionSchema = z.enum(SYNC_COLLECTIONS);
export const MAX_RECORD_BYTES = 256 * 1024;

export const SyncRecordIn = z.object({
  collection: CollectionSchema,
  id: IdSchema,
  /** server revision this edit was based on; 0 = new record */
  baseRev: z.number().int().min(0),
  deleted: z.boolean().default(false),
  data: z.record(z.string(), z.unknown()),
});
export const SyncPushBody = z.object({
  deviceId: IdSchema,
  records: z.array(SyncRecordIn).min(1).max(100),
});
export type SyncPushBody = z.infer<typeof SyncPushBody>;

export interface SyncRecordOut { collection: string; id: string; rev: number; seq: number; deleted: boolean; data: Record<string, unknown>; updatedAt: string }
export interface SyncPushResponse {
  applied: { collection: string; id: string; rev: number; seq: number }[];
  conflicts: { collection: string; id: string; server: SyncRecordOut }[];
  rejected: { collection: string; id: string; reason: string }[];
}
export interface SyncPullResponse { records: SyncRecordOut[]; cursor: number; more: boolean }

export type AuthProvider = 'google' | 'github';
export interface PublicUser {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  identities: { provider: AuthProvider; handle: string; scopes?: string[] }[];
}
export interface SessionResponse {
  user: PublicUser | null;
  accounts: { id: string; displayName: string; avatarUrl: string | null }[];
  csrf: string | null;
  providers: { google: boolean; github: boolean };
  cloud: { sync: boolean };
}

export const TelemetryBody = z.object({
  kind: z.enum(['error', 'perf']),
  name: z.string().max(80),
  message: z.string().max(500).optional(),
  stack: z.string().max(2000).optional(),
  value: z.number().optional(),
  route: z.string().max(120).optional(),
  appVersion: z.string().max(40).optional(),
});

export const GITHUB_SCOPE_TIERS = {
  identity: { scopes: ['read:user'], label: 'Identity', why: 'Know who you are on GitHub (login, avatar). No repository access.' },
  public: { scopes: ['read:user'], label: 'Public repositories', why: 'Read public repositories and organisations that are public. No extra OAuth scope is needed for public data.' },
  orgs: { scopes: ['read:user', 'read:org'], label: 'Organisation membership', why: 'See the organisations you belong to so you can pick one. Read-only.' },
  private: { scopes: ['read:user', 'read:org', 'repo'], label: 'Private repositories', why: 'GitHub OAuth Apps have no read-only private-repo scope: `repo` grants read AND write to private repositories you can access. Terrain only writes when you approve an agent request.' },
} as const;
export type GithubTier = keyof typeof GITHUB_SCOPE_TIERS;
