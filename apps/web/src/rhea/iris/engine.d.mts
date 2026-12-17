export interface NameMatch {
  name: string;
  kind: string;
  score?: number;
  tentative?: boolean;
}

export function teach(blob: Blob, name: string, options?: {
  previous?: string;
  previousKind?: 'guess' | 'source' | '';
  confirmed?: boolean;
}): Promise<{ lesson: { id: string; name: string }; visual: boolean }>;

export function recognition(options?: { signal?: AbortSignal; hints?: string[] }): {
  name(item: { key: string; name: string }, blob: Blob): Promise<NameMatch | null>;
};
