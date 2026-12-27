import type { MalRecord, SeriesEntry } from './series-catalog.mjs';

export interface RecordStore {
  get(item: SeriesEntry): MalRecord | undefined;
  knows(item: SeriesEntry): boolean;
  lookUp(item: SeriesEntry, signal?: AbortSignal): Promise<{ retryAfter?: number; failed?: boolean }>;
}

export function recordStore(): RecordStore;
