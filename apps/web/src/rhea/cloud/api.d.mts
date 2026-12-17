import type { CatalogFile } from './catalog.mjs';

type CatalogStatus = 'ready' | 'partial' | 'unavailable' | 'blocked';

export interface CatalogTopic {
  id: number | string;
  title: string;
  role: string;
  link: string;
}

interface CatalogSource {
  key: string;
  status: CatalogStatus;
  topics: CatalogTopic[];
}

interface CatalogPage {
  source: string;
  status: CatalogStatus;
  files: CatalogFile[];
  next: number | string | null;
}

export class CloudError extends Error {
  constructor(state: string, message?: string, retryAfter?: number);
  state: string;
  retryAfter?: number;
}

export const cloudMessages: { unavailable: string };

export const cloud: {
  organizedTopics(signal?: AbortSignal): Promise<{ sources: CatalogSource[] }>;
  organizedEntries(
    query: { folder?: number | string; q: string; before?: number },
    signal?: AbortSignal,
  ): Promise<CatalogPage>;
};
