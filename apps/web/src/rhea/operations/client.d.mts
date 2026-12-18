// Browser types for the payloads already validated by the shared runtime contract.
export type OperationAction = 'pause' | 'cancel' | 'resume' | 'retry' | 'dismiss';
export type OperationOrigin = 'primary' | 'backup';
type OperationState = 'queued' | 'running' | 'waiting_connector' | 'waiting_telegram'
  | 'partial' | 'interrupted' | 'paused' | 'cancelling' | 'cancelled' | 'completed' | 'failed';
type StorageStatus = 'ok' | 'migration_not_authorized' | 'migration_pending' | 'migration_blocked'
  | 'integrity_failed' | 'read_only';

export interface Operation {
  id: string;
  runId: string;
  module: 'telegram';
  kind: 'inventory';
  origin: OperationOrigin;
  topicId?: number;
  state: OperationState;
  version: number;
  view?: string;
  processed: number;
  pages: number;
  coverage: 'not_queried' | 'partial' | 'verified' | 'empty' | 'blocked' | 'unavailable';
  createdAt: number;
  updatedAt: number;
  prior?: { runId: string; count: number; pages: number };
  reason?: string;
  waitUntil?: number;
  storage?: { status: StorageStatus; format: 1 | 2; baseline?: number; candidate?: number; confirmed?: boolean };
  actions: OperationAction[];
}

export type OperationCommand = { action: 'start'; key: string } & (
  { origin: 'primary'; topicId?: number } | { origin: 'backup'; topicId?: never }
) | { action: OperationAction; id: string; runId: string };

type InventoryPage = {
  state: 'forum_topics';
  forum: { channelId: string; next: null; scope?: 'backup'; topics: { id: number; title: string }[] };
} | {
  state: 'forum_page';
  forum: {
    channelId: string; next: null; topicId: number;
    posts: { id: number; kind: 'cover' | 'document' | 'note' | 'media'; filename?: string; heading?: string }[];
  };
};

export type OperationsOffset = string | number;
type Options = { signal?: AbortSignal };
export const recoverableStates: ReadonlySet<OperationState>;

export function operationsRequest(options: Options & { command: OperationCommand }): Promise<{ operation: Operation }>;
export function operationsRequest(options: Options & {
  query: { id: string; runId: string; page: number; view?: string };
}): Promise<{ operation: Operation; page: InventoryPage }>;
export function operationsRequest(options?: Options & {
  query?: { offset?: OperationsOffset };
}): Promise<{ active: number; operations: Operation[]; next: OperationsOffset | null }>;
