export interface ShaftStatus {
  total: number;
  labelled: number;
  pending: number;
  resume: number;
  checkedAt: number | null;
}

export type ShaftProgress =
  | { phase: 'list'; folder: string; done: number }
  | { phase: 'index'; done: number; total: number; mode: string }
  | { phase: 'done'; done: number; total: number; mode: string; pixivPaused: boolean };

export function shaftStatus(): Promise<ShaftStatus>;

export function updateShaft(options: {
  signal: AbortSignal;
  onProgress: (step: ShaftProgress) => void;
}): Promise<ShaftStatus & { read: number; pixivPaused: boolean }>;
export function shaftLabelled(): Promise<Map<string, unknown>>;
export function walk(client: unknown, start: { id: string; name: string }[], folders: Map<string, string>, signal: AbortSignal,
  onFolder?: (name: string, found: number) => void, pick?: (file: any, folder: string, path: string) => any): Promise<any[]>;
