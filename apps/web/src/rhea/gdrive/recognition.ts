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
      onItem(id: string): void;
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
  let processed = 0;
  try {
    const verdict = await recognizer.run(images, {
      signal,
      onProgress(done, total) {
        if (signal.aborted) return;
        progress.max = Math.max(total, 1);
        progress.value = done;
        recogStatus('Analisando ' + Math.min(done + 1, total) + ' de ' + total + '…');
      },
      onItem() { processed++; },
    });
    const { analyzed, failed, skipped } = verdict;
    const counts = analyzed + (analyzed === 1 ? ' imagem analisada' : ' imagens analisadas')
      + (failed ? ', ' + failed + ' com falha' : '')
      + (skipped ? ', ' + skipped + ' sem prévia' : '') + '.';
    recogStatus((signal.aborted ? 'Análise cancelada. ' : '') + counts);
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      const partial = processed === 1 ? ' 1 item processado.' : processed ? ' ' + processed + ' itens processados.' : '';
      recogStatus('Análise cancelada.' + partial);
    } else {
      recogStatus(error instanceof Error && error.message || 'A análise foi interrompida.');
    }
  } finally {
    refreshBadges();
    progress.hidden = true;
    byId('gd-recognize-stop').hidden = true;
    byId('gd-recognize').disabled = !state.items.some(file => file.image && file.preview);
  }
}
