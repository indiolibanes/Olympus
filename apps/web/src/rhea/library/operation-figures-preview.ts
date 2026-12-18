import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { OperationFigure } from './operation-figures';

export function mountOperationFiguresPreview(list: HTMLElement, plain: (rows: readonly OperationFigure[]) => void) {
  return mountDeferredLibraryRows(list, plain, async () => (await import('./operation-figures')).mountOperationFigures,
    { keepPlainRowsWhileLoading: true });
}
