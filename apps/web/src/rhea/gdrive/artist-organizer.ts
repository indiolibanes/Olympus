import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { createDialogs } from './dialogs';
import type { Entry } from './listing';

interface Origin {
  id: string;
  name: string;
  account: string;
  epoch: number;
}

const labels = {
  ready: 'Pronta para mover', pending: 'Aguardando o Pixiv', unavailable: 'Obra indisponível no Pixiv',
  ambiguous: 'Mais de um artista', 'no-id': 'Sem ID do Pixiv', 'missing-target': 'Coleção de destino ausente',
};

interface Artist {
  state: keyof typeof labels;
  file: Pick<Entry, 'id' | 'name' | 'version'>;
  destination?: string;
  destinationParent?: string;
  destinationPath?: string;
}

interface Receipt {
  id: string;
  state: string;
  destinationId?: string;
  reason?: string;
}

interface Plan {
  rows: Artist[];
  paused: string | null;
}

interface Progress {
  signal: AbortSignal;
  onStep(message: string): void;
}

interface Options {
  mount: typeof mountReact;
  trigger: HTMLButtonElement;
  progress: HTMLProgressElement;
  stop: HTMLButtonElement;
  dialog: HTMLDialogElement;
  ask: ReturnType<typeof createDialogs>['ask'];
  scope(): Origin | null;
  acquire(): AbortController | null;
  release(controller: AbortController): void;
  syncButtons(): void;
  plan(origin: Origin, progress: Progress): Promise<Plan>;
  apply(origin: Origin, rows: Artist[], progress: Progress & {
    isCurrent(): boolean;
    onChange(row: Artist, receipt: Receipt): Promise<void>;
  }): Promise<{ moved: number; already: number; skipped: Receipt[]; retry: boolean; cancelled: boolean }>;
  journal(origin: Origin): (row: Artist, receipt: Receipt) => Promise<void>;
  status(message: string): void;
  toast(message: string, options: { tone: 'yellow' | 'green' }): void;
  failure(error: unknown): void;
  reload(): Promise<void>;
}

function preview(plan: Plan, ready: Artist[]) {
  const counts = new Map<Artist['state'], number>();
  for (const row of plan.rows) counts.set(row.state, (counts.get(row.state) ?? 0) + 1);
  const summary = [...counts].map(([state, count]) => count + ' · ' + labels[state]).join('  |  ');
  return [
    h('p', { key: 'summary', className: 'meta' }, summary || 'Nenhuma mídia com ID do Pixiv nesta pasta.'),
    plan.paused && h('p', { key: 'paused', className: 'meta' }, plan.paused + ' As autorias já confirmadas ficam guardadas.'),
    h('ol', { key: 'list', className: 'gd-plan' }, [
      ...ready.slice(0, 40).map(row => h('li', { key: row.file.id }, row.file.name + ' → ' + row.destinationPath)),
      ready.length > 40 ? h('li', { key: 'more' }, '… e mais ' + (ready.length - 40) + '.') : null,
    ]),
  ];
}

export function createArtistOrganizer(options: Options) {
  const { trigger, progress, stop, dialog, status, toast } = options;
  let active: AbortController | null = null;
  let disposed = false;
  let moving = false;

  function running(value: boolean) {
    if (value) progress.removeAttribute('value');
    progress.hidden = !value;
    stop.hidden = !value;
  }

  async function run() {
    if (disposed || active || dialog.open) return;
    const origin = options.scope();
    if (!origin) return;
    const job = options.acquire();
    if (!job) return;
    active = job;
    const { signal } = job;
    const hadFocus = trigger.ownerDocument.activeElement === trigger;
    const isCurrent = () => {
      const scope = options.scope();
      return scope?.id === origin.id && scope.account === origin.account && scope.epoch === origin.epoch;
    };
    const onStep = (text: string) => { if (!disposed && !signal.aborted && isCurrent()) status(text); };
    const stale = 'A pasta ou a conta mudou. Gere uma nova prévia.';

    try {
      options.syncButtons();
      running(true);
      const plan = await options.plan(origin, { signal, onStep });
      signal.throwIfAborted();
      if (!isCurrent()) { status(stale); return; }
      if (dialog.open) return;

      const ready = plan.rows.filter(row => row.state === 'ready' && row.destination);
      status(ready.length ? ready.length + ' mídias prontas para mover.' : 'Nada para mover agora.');
      const body = trigger.ownerDocument.createElement('div');
      const view = options.mount(body, null);
      let answer;
      running(false);
      try {
        flushSync(() => view.render(preview(plan, ready)));
        answer = await options.ask({
          title: ready.length ? 'Mover ' + ready.length + ' mídias para pastas de artistas?' : 'Organizar por artista',
          confirm: ready.length ? 'Mover ' + ready.length : 'Entendi',
          note: ready.length ? 'Cada mídia vai para a pasta do artista indicada na prévia, com o nome original. Não há desfazer automático.' : '',
          danger: Boolean(ready.length), body, signal,
        });
      } finally {
        view.unmount();
      }
      if (answer !== true || !ready.length || signal.aborted) return;
      if (!isCurrent()) { status(stale); return; }

      moving = true;
      running(true);
      const record = options.journal(origin);
      let logFailed = false;
      const result = await options.apply(origin, ready, {
        signal, isCurrent, onStep,
        onChange: async (row, receipt) => {
          try { await record(row, receipt); } catch { logFailed = true; }
        },
      });
      if (disposed || !isCurrent()) return;
      if (logFailed) toast('O navegador não conseguiu guardar parte do histórico.', { tone: 'yellow' });
      const counts = result.moved + ' movidas' + (result.already ? ', ' + result.already + ' já estavam no lugar' : '')
        + (result.skipped.length ? ', ' + result.skipped.length + ' ficaram' : '');
      status((result.cancelled ? 'Movimentação cancelada. ' : '') + counts
        + (result.retry ? '. Reconecte e repita para o restante.' : '.'));
      if (!result.cancelled) toast(result.moved + ' imagens organizadas por artista.', { tone: 'green' });
      await options.reload();
    } catch (error) {
      if (disposed) return;
      if (signal.aborted && !moving) {
        if (isCurrent()) status('Consulta cancelada.');
        return;
      }
      if (!isCurrent()) return;
      status(error instanceof Error ? error.message : 'A organização não foi concluída.');
      if (moving) options.failure(error);
    } finally {
      moving = false;
      active = null;
      options.release(job);
      if (!disposed) {
        running(false);
        options.syncButtons();
        if (isCurrent() && hadFocus && trigger.ownerDocument.activeElement === trigger.ownerDocument.body) {
          trigger.focus({ preventScroll: true });
        }
      }
    }
  }

  return {
    run,
    cancel() {
      if (!active) return false;
      active.abort();
      if (moving) status('Cancelando após o lote em andamento…');
      return true;
    },
    dispose() { disposed = true; active?.abort(); },
  };
}
