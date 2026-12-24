export interface Wrapped { salt: string; data: string }
export interface VaultHeader { v: 1; revision: number; iterations: number; password: Wrapped; recovery: Wrapped }
// `folder` is the uid of the folder an item sits in; only folders carry their own `uid`.
export interface ItemMeta { kind: 'text' | 'file' | 'folder'; title: string; name?: string; type?: string; size: number; note?: boolean; folder?: string; uid?: string }

export const iterations: number;
export const minPassword: number;
export const maxItemBytes: number;
export function recoveryCode(): string;
export function normalizeRecovery(text: string): string | null;
export function passwordProblem(password: string, repeat: string): string | null;
export function createVault(password: string, rounds?: number): Promise<{ header: VaultHeader; key: CryptoKey; recovery: string }>;
export function unlockVault(header: VaultHeader, secret: string): Promise<CryptoKey>;
export function changePassword(header: VaultHeader, secret: string, password: string, rounds?: number): Promise<VaultHeader>;
export function renewRecovery(header: VaultHeader, secret: string, rounds?: number): Promise<{ header: VaultHeader; recovery: string }>;
export function sealItem(key: CryptoKey, id: string, meta: ItemMeta, bytes: Uint8Array): Promise<{ meta: string; body: Uint8Array }>;
export function openMeta(key: CryptoKey, id: string, meta: string): Promise<ItemMeta>;
export function openBody(key: CryptoKey, id: string, body: Uint8Array): Promise<Uint8Array>;
