import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { AuditEvidence, MetadataEvidence } from './evidence-cards';

export const libraryEvidenceViews = {
  metadata: (target: HTMLElement, plain: (rows: readonly MetadataEvidence[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./evidence-cards')).mountMetadataEvidence),
  recorded: (target: HTMLElement, plain: (rows: readonly AuditEvidence[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./evidence-cards')).mountAuditEvidence),
};
