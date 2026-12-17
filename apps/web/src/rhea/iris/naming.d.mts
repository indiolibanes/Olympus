import type { ChooseViews } from '../image-catalog-tagger';
import type { TagResult } from '../image-catalog-analysis.mjs';

export interface ImageNameSuggestion {
  name: string;
  score: number;
  views: number;
  kind: 'personagem' | 'obra';
}

export function needsImageName(filename: string): boolean;
export function imageNameStem(value: string): string;
export const namingViews: ChooseViews;
export function suggestedImageName(views: readonly TagResult[]): ImageNameSuggestion | null;
export function galleryTitle(item: { title?: string; name: string }): string;
