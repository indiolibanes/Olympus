export const lowResolution: number;
export const comparisonLimit: number;
export const modelUrl: string;

export function duplicateGroups(images: readonly { id: string; md5?: string; size?: number | null }[]): Map<string, number>;
export function isLowResolution(image: { width?: number | null; height?: number | null }): boolean;

export function rankImages<T extends { id: string }>(
  images: readonly T[], vectors: ReadonlyMap<string, Float32Array>, references: readonly Float32Array[],
): { image: T; score: number }[];
