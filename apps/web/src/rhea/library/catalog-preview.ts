import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { CatalogCard } from './catalog-cards';

export function mountCatalogPreview(
  list: HTMLElement,
  renderPlainRows: (rows: readonly CatalogCard[]) => void,
  correct: (id: number) => void,
) {
  return mountDeferredLibraryRows(list, renderPlainRows, async () => {
    const { mountCatalogCards } = await import('./catalog-cards');
    return target => mountCatalogCards(target, correct);
  });
}
