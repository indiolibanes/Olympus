import { mountDeferredLibraryRows } from './deferred-library-rows';

export interface DuplicateRow {
  key: string;
  text: string;
}

type RenderRows = (rows: readonly DuplicateRow[]) => void;

export function mountDuplicatePreview(list: HTMLElement, renderPlainRows: RenderRows): RenderRows {
  return mountDeferredLibraryRows(list, renderPlainRows, async () => (await import('./duplicate-rows')).mountDuplicateRows);
}
