export type ActivityScope = 'drive' | 'iris';
export type ReceiptResult = 'confirmed' | 'failed' | 'skipped' | 'requested';

export interface ActivityReceipt {
  key: string;
  at: number;
  name?: string;
  from?: string;
  to?: string;
  note?: string;
  folder?: boolean;
  count?: number;
  result: ReceiptResult;
}

export interface ActivityInput {
  id: string;
  type: string;
  at: number;
  label?: string;
  scheduledAt?: number;
  area?: string;
}

export interface ActivityAction extends ActivityInput {
  updatedAt: number;
  receipts: ActivityReceipt[];
}

export interface ActivityJournal {
  actions: ActivityAction[];
  days: Record<string, number>;
}

export type ActivityDay = { day: string; count: number };
export type ActivityPeriod = 'week' | 'month';

type TransferItem = string | number;

export const activityChange: 'rhea:activity-changed';
export function localDay(at: number | Date): string;
export function reduceActivity(previous: ActivityJournal, action: ActivityInput, receipt: ActivityReceipt): ActivityJournal;
export function readActivity(scope: ActivityScope, account?: string): Promise<ActivityJournal>;
export function recordActivity(scope: ActivityScope, account: string, action: ActivityInput, receipt: ActivityReceipt): Promise<void>;
export function irisTransfers<T = unknown>(account: string, job: string): {
  get(item: TransferItem): Promise<T | undefined>;
  save(item: TransferItem, state: T): Promise<T>;
  readStates(items: TransferItem[]): Promise<(T | undefined)[]>;
};
export function dailyReport(days: ActivityJournal['days'], period: ActivityPeriod, date?: Date): ActivityDay[];
