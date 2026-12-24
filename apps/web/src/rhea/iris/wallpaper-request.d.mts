export type WallpaperRequest = { work: string; phone: number; tablet: number };
export declare function parseRequest(text: string): WallpaperRequest;
export declare function clampCount(value: unknown, fallback?: number): number;
export declare function workTag(value: string | null | undefined): string;
