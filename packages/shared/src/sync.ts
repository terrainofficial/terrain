import { z } from 'zod';
import { SYNC_COLLECTIONS } from './domain';

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/);
export const collectionSchema = z.enum(SYNC_COLLECTIONS);

export const MAX_DOC_BYTES = 128 * 1024;
export const MAX_PUSH_OPS = 200;

export const pushOpSchema = z.object({
  collection: collectionSchema,
  id: idSchema,
  /** The server version this edit was based on (0 = new record). */
  baseVersion: z.number().int().min(0),
  deleted: z.boolean(),
  updatedAt: z.number().int().min(0),
  data: z.record(z.unknown()),
});
export type PushOp = z.infer<typeof pushOpSchema>;

export const pushRequestSchema = z.object({
  ops: z.array(pushOpSchema).min(1).max(MAX_PUSH_OPS),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

export interface ServerRecord {
  collection: z.infer<typeof collectionSchema>;
  id: string;
  version: number;
  seq: number;
  deleted: boolean;
  updatedAt: number;
  data: Record<string, unknown>;
}

export type PushResult =
  | { collection: string; id: string; status: 'ok'; version: number; seq: number }
  | { collection: string; id: string; status: 'conflict'; server: ServerRecord }
  | { collection: string; id: string; status: 'rejected'; reason: string };

export interface PushResponse {
  results: PushResult[];
}

export interface PullResponse {
  records: ServerRecord[];
  cursor: number;
  hasMore: boolean;
}
