import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { ActivityDetail } from './rebuild-activity-detail';

export function mountRebuildActivityDetailPreview(element: HTMLElement, plain: (rows: readonly ActivityDetail[]) => void) {
  return mountDeferredLibraryRows(element, plain, async () => (await import('./rebuild-activity-detail')).mountActivityDetail,
    { keepPlainRowsWhileLoading: true });
}
