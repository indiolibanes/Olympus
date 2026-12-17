import type { CatalogFile } from './image-catalog-data';
import type { ContentRating } from './image-catalog-analysis.mjs';
import type { Fingerprint } from './image-fingerprint';

export interface ImageSample extends Fingerprint {
  mean: number;
  contrast: number;
  edges: number;
  dark: number;
  bright: number;
}

export interface CopyGroup {
  exactGroup?: number;
  anchor?: string;
}

export function describeFingerprint(fingerprint: Fingerprint): ImageSample;
export function qualityFlags(image: CatalogFile, sample?: ImageSample): string[];
export function reviewRating(views: readonly { rating: ContentRating }[]): ContentRating | null;
export function reviewDuplicates(images: readonly CatalogFile[], samples: ReadonlyMap<string, ImageSample>):
  Map<string, CopyGroup>;
