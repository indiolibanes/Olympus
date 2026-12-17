import { mountDeferredLibraryRows } from './deferred-library-rows';

export function mountTextListPreview(list: HTMLElement, plain: (rows: readonly string[]) => void) {
  return mountDeferredLibraryRows(list, plain, async () => (await import('./text-list-rows')).mountTextListRows,
    { keepPlainRowsWhileLoading: true });
}
