export interface SeriesEntry {
  topic: number;
  id: number;
  title: string;
  link: string;
  work: string;
  workTitle: string;
  malId?: number;
  format?: string;
  year?: number;
  episodes?: number;
  score?: number;
  status?: string;
  season?: number;
  part?: number;
  edition?: string;
  studios: string[];
  genres: string[];
  aliases: string[];
  fansubs: string[];
  files: number;
  size: number;
  cover: boolean;
  unordered: boolean;
  duplicates?: number[];
  sheetTitle?: string;
  synopsis?: string;
}

export interface MalRecord {
  cover?: string;
  titles: string[];
  synopsis?: string;
  relations?: { id: number; type: string }[];
  year?: number;
}

export interface Work {
  key: string;
  title: string;
  entries: SeriesEntry[];
}

export interface Match {
  work: Work;
  hits: number[];
}

type Records = (item: SeriesEntry) => MalRecord | undefined;

export function normalizeName(text: string): string;
export function compactTitle(text: string): string;
export function rebuildFilm(title: string): number | undefined;
export function infoKey(item: SeriesEntry): string;
export function letterOf(topicTitle: string): string;
export function groupWorks(series: SeriesEntry[], info?: Records): Work[];
export function entryLabel(item: SeriesEntry, siblings: SeriesEntry[]): string;
export function entryIssues(item: SeriesEntry): string[];
export function searchWorks(works: Work[], text: string, info?: Records): Match[];
export function searchTitle(title: string): { name: string; year?: number };
export function byFansub<T extends { fansub?: string }>(files: T[]): [string, T[]][];
export function exactCandidate<T extends { titles?: string[]; year?: number }>(title: string, candidates: T[], aliases?: string[]): T | undefined;
