import type { CatalogFile } from './catalog.mjs';
import type { SeriesEntry } from './series-catalog.mjs';

export interface SeriesFile {
  id: number;
  name: string;
  link: string;
  size: number;
  fansub?: string;
  episode?: number;
  season?: number;
  part?: number;
}

interface SeriesPage {
  status: CatalogStatus;
  series: Omit<SeriesEntry, 'topic'>[];
  files: SeriesFile[];
  next: number | null;
}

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
  series(query: { folder: number; id?: number; after?: number; fresh?: 1 }, signal?: AbortSignal): Promise<SeriesPage>;
  organizedEntries(
    query: { folder?: number | string; q: string; before?: number },
    signal?: AbortSignal,
  ): Promise<CatalogPage>;
};
