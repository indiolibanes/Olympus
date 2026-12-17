import { mountDeferredLibraryRows } from './deferred-library-rows';
import type { AuditEvidence, MetadataEvidence } from './evidence-cards';
import type { ForumCard } from './forum-post-cards';
import type { SeriesEvidenceCard } from './series-evidence-cards';

export const libraryEvidenceViews = {
  metadata: (target: HTMLElement, plain: (rows: readonly MetadataEvidence[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./evidence-cards')).mountMetadataEvidence),
  forum: (target: HTMLElement, plain: (rows: readonly ForumCard[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./forum-post-cards')).mountForumCards),
  series: (target: HTMLElement, plain: (rows: readonly SeriesEvidenceCard[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./series-evidence-cards')).mountSeriesEvidence),
  recorded: (target: HTMLElement, plain: (rows: readonly AuditEvidence[]) => void) =>
    mountDeferredLibraryRows(target, plain, async () => (await import('./evidence-cards')).mountAuditEvidence),
};
