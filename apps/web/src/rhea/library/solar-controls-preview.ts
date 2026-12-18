import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { SolarCaption } from './solar-controls';

export function mountSolarControlsPreview(caption: HTMLElement, plain: (rows: readonly SolarCaption[]) => void) {
  return mountDeferredLibraryRows(caption, plain, async () => (await import('./solar-controls')).mountSolarControls,
    { keepPlainRowsWhileLoading: true });
}
