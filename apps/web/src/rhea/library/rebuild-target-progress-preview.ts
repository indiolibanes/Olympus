import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { TargetProgress } from './rebuild-target-progress';

export function mountRebuildTargetProgressPreview(label: HTMLElement, plain: (rows: readonly TargetProgress[]) => void) {
  return mountDeferredLibraryRows(label, plain, async () => (await import('./rebuild-target-progress')).mountTargetProgress,
    { keepPlainRowsWhileLoading: true });
}
