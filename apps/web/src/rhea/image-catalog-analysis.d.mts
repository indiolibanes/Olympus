export type ContentRating = 'general' | 'sensitive' | 'questionable' | 'explicit' | 'uncertain';

export interface ScoredTag {
  name: string;
  score: number;
}

export interface TagResult {
  rating: ContentRating;
  characters: ScoredTag[];
  works: ScoredTag[];
  traits: string[];
}

interface Tag {
  name: string;
  category: number;
}

interface Frame {
  id: string;
  index: number;
}

export function parseTagList(csv: string): Tag[];
export function summarizeTags(tags: Tag[], scores: ArrayLike<number>): TagResult;
export function characterScore(characters: ScoredTag[], query: string): number;
export function imageSequences(images: readonly { id: string; name: string }[]):
  Map<string, { index: number; sequence: Frame[] }>;
