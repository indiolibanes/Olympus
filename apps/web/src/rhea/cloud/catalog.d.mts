import type { EntryType, Location, Media, OrganizedWorks } from './organized-view';

export interface CatalogFile extends Location {
  role: string;
  media: string;
  mime: string;
  title?: string;
  entryType?: EntryType;
  season?: number;
  episode?: number;
  edition?: string;
}

export function catalogTopicLabel(title: string): string;
export function catalogQueries(value: string): string[];
export function catalogMedia(files: CatalogFile[]): Media[];
export function catalogWorks(items: Media[]): OrganizedWorks;
