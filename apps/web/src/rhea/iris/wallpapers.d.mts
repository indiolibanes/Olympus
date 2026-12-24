export declare function candidates(files: any[], characters: any[], known?: any): { groups: Record<'phone' | 'tablet', Map<string, any[]>>; unnamed: number };
export declare function characterOrder(characters: any[], groups: any): any[];
export declare function pixivWallpaperId(name: string): string | null;
export declare function danbooruId(name: string): string | null;
export type WallpaperRating = 'adult' | 'sensitive' | 'general' | 'unknown';
export declare function isAdult(tags: unknown[] | undefined): boolean;
export declare function classification(file: { name: string; folder?: string }, metadata?: any): WallpaperRating;
export declare function identify(file: any, characters: any[], metadata?: any): any;
export declare const fits: Record<'phone' | 'tablet', (file: { width: number; height: number }) => boolean>;
