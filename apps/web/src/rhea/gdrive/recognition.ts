import type { Entry, ListingState } from './listing';

interface Recognition {
  images: Entry[];
  state: Pick<ListingState, 'items'>;
  signal: AbortSignal;
  byId(id: 'gd-recognize'): HTMLButtonElement;
  byId(id: 'gd-progress'): HTMLProgressElement;
  byId(id: string): HTMLElement;
  refreshBadges(): void;
  recogStatus(text: string): void;
  recognizer: {
    run(images: Entry[], options: {
      signal: AbortSignal;
      onProgress(done: number, total: number): void;
      onItem(): void;
    }): Promise<{ analyzed: number; failed: number; skipped: number }>;
  };
}

export async function runRecognition({
  images, state, signal, byId, refreshBadges, recogStatus, recognizer,
}: Recognition) {
  byId('gd-recognize').disabled = true;
  byId('gd-recognize-stop').hidden = false;
  const progress = byId('gd-progress');
  progress.hidden = false;
  try {
    const verdict = await recognizer.run(images, {
      signal,
      onProgress: (done, total) => { progress.max = Math.max(total, 1); progress.value = done; recogStatus('Analisando ' + Math.min(done + 1, total) + ' de ' + total + '…'); },
      onItem: () => {},
    });
    refreshBadges();
    recogStatus(verdict.analyzed + ' imagens analisadas' + (verdict.failed ? ', ' + verdict.failed + ' com falha' : '') + (verdict.skipped ? ', ' + verdict.skipped + ' sem prévia' : '') + '.');
  } catch (error) {
    recogStatus(signal.aborted || (error instanceof Error && error.name === 'AbortError') ? 'Análise cancelada.' : (error instanceof Error && error.message || 'A análise foi interrompida.'));
    refreshBadges();
  } finally {
    progress.hidden = true;
    byId('gd-recognize-stop').hidden = true;
    byId('gd-recognize').disabled = !state.items.some(file => file.image && file.preview);
  }
}
