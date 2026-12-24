import type { ItemMeta } from './crypto.mjs';

export interface Foldered { meta: ItemMeta | null }
export interface Dropped { file: File; path: string[] }
export function isFolder(entry: Foldered): boolean;
export function folderMap<T extends Foldered>(entries: T[]): Map<string, T>;
export function trail<T extends Foldered>(uid: string, folders: Map<string, T>): T[];
export function folderOf<T extends Foldered>(entry: Foldered, folders: Map<string, T>): string;
export function folderPath<T extends Foldered>(uid: string, folders: Map<string, T>): string;
export function droppedFiles(transfer: DataTransfer): Promise<Dropped[]>;
