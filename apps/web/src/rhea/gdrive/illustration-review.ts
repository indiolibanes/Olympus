import { createElement as h, Fragment } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { createDialogs } from './dialogs';
import type { Entry } from './listing';

interface Scope {
  account: string;
  epoch: number;
  root: string;
  folder: string;
}

interface Candidate extends Entry { version: string }

interface Review {
  id: string;
  name: string;
  version: string;
  state: 'ready' | 'current' | 'skipped';
  newName?: string;
  reason?: string;
  token?: string;
  details?: { source: string; title: string; artist: string; tags: string; published?: string; rating?: string };
}

interface Options {
  mount: typeof mountReact;
  trigger: HTMLButtonElement;
  dialog: HTMLDialogElement;
  progress: HTMLProgressElement;
  stop: HTMLButtonElement;
  ask: ReturnType<typeof createDialogs>['ask'];
  scope(): Scope | null;
  acquire(): AbortController | null;
  release(job: AbortController): void;
  syncButtons(): void;
  files(scope: Scope, signal: AbortSignal): Promise<Entry[]>;
  preview(scope: Scope, file: Candidate, signal: AbortSignal): Promise<Review>;
  apply(scope: Scope, row: Review): Promise<{ state: string; file?: Entry }>;
  status(message: string): void;
  failure(error: unknown): void;
  accountChanged(error: unknown): boolean;
  reload(): Promise<void>;
}

function ReviewList({ rows, selected, notice }: { rows: Review[]; selected: Set<string>; notice: string }) {
  const current = rows.filter(row => row.state === 'current').length;
  const skipped = rows.filter(row => row.state === 'skipped').length;
  return h(Fragment, null,
    h('p', { className: 'meta' }, selected.size + ' com proposta · ' + current + ' em dia · ' + skipped + ' sem proposta'),
    notice && h('p', { className: 'meta' }, notice),
    h('ul', { className: 'gd-duplicate-plan' }, rows.filter(row => row.state !== 'current').map(row => h('li', { key: row.id },
      row.state === 'ready' ? h('label', { className: 'gd-row' },
        h('input', { type: 'checkbox', defaultChecked: true, onChange(event: { currentTarget: HTMLInputElement }) {
          if (event.currentTarget.checked) selected.add(row.id);
          else selected.delete(row.id);
        } }), h('span', null, row.name, row.newName !== row.name && h('strong', null, ' → ' + row.newName)))
        : h('strong', null, row.name),
      row.details && h('div', { className: 'meta' },
        [row.details.title, row.details.artist, row.details.published, row.details.rating].filter(Boolean).join(' · '), ' ',
        h('a', { href: row.details.source, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir fonte'),
        row.details.tags && h('p', null, row.details.tags)),
      row.reason && h('div', { className: 'meta' }, row.reason)))));

}

const isMedia = (file: Entry): file is Candidate => Boolean(file.version && /^(image|video)\//i.test(file.mimeType ?? ''));
const message = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível concluir a revisão.';
const updatedText = (count: number) => count + (count === 1 ? ' arquivo atualizado.' : ' arquivos atualizados.');
const statusOf = (error: unknown) => error instanceof Error && 'status' in error ? error.status : null;

async function spaceReads(started: number, signal: AbortSignal) {
  const interval = 1100 - (Date.now() - started);
  if (interval <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, interval);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

export function createIllustrationReview(options: Options) {
  const { trigger, progress, stop, dialog, status } = options;
  let active: AbortController | null = null;
  let disposed = false;

  function running(value: boolean) {
    if (value) progress.removeAttribute('value');
    progress.hidden = !value;
    stop.hidden = !value;
  }

  async function run() {
    if (disposed || active || dialog.open) return;
    const scope = options.scope();
    if (!scope) return;
    const job = options.acquire();
    if (!job) return;
    active = job;
    const { signal } = job;
    const isCurrent = () => {
      const current = options.scope();
      return current?.epoch === scope.epoch && current.account === scope.account &&
        current.folder === scope.folder && current.root === scope.root;
    };
    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (!isCurrent()) throw new Error('A pasta ou a conta mudou. Gere uma nova prévia.');
    };
    const show = (text: string) => { if (!disposed && isCurrent()) status(text); };
    const rows: Review[] = [];
    let updated = 0;

    try {
      options.syncButtons();
      running(true);
      show('Lendo as ilustrações da pasta…');
      const files = (await options.files(scope, signal)).filter(isMedia);
      let lastRead = 0;
      let notice = '';
      for (const [index, file] of files.entries()) {
        await spaceReads(lastRead, signal);
        ensureCurrent();
        show('Consultando metadados · ' + (index + 1) + ' de ' + files.length);
        lastRead = Date.now();
        try { rows.push(await options.preview(scope, file, signal)); }
        catch (error) {
          ensureCurrent();
          if (statusOf(error) === 401 || options.accountChanged(error)) throw error;
          if (statusOf(error) === 429) {
            notice = message(error) + ' Consulta parcial · ' + rows.length + ' de ' + files.length + '.';
            break;
          }
          rows.push({ id: file.id, name: file.name, version: file.version, state: 'skipped', reason: message(error) });
        }
      }
      ensureCurrent();
      if (!files.length) { show('Nenhuma ilustração na pasta ou na seleção.'); return; }
      if (dialog.open) return;
      const ready = rows.filter(row => row.state === 'ready' && row.token);
      const selected = new Set(ready.map(row => row.id));
      const body = trigger.ownerDocument.createElement('div');
      const view = options.mount(body, null);
      running(false);
      let answer;
      try {
        flushSync(() => view.render(h(ReviewList, { rows, selected, notice })));
        answer = await options.ask({
          title: 'Revisar nomes e metadados',
          note: 'Confira o nome proposto e os metadados que serão gravados na descrição do Drive.',
          confirm: ready.length ? 'Aplicar aos selecionados' : 'Fechar', body, signal,
        });
      } finally { view.unmount(); }
      if (answer !== true || !selected.size) {
        show(notice || 'Revisão concluída · ' + rows.length + ' arquivos examinados.');
        return;
      }
      ensureCurrent();
      running(true);
      const changes = ready.filter(row => selected.has(row.id));
      const failures: string[] = [];
      for (const [index, row] of changes.entries()) {
        if (signal.aborted || !isCurrent()) break;
        show('Atualizando · ' + (index + 1) + ' de ' + changes.length);
        try {
          const receipt = await options.apply(scope, row);
          if (receipt.state !== 'updated' || receipt.file?.id !== row.id) throw new Error('O Drive não confirmou este arquivo.');
          updated++;
        } catch (error) {
          if (statusOf(error) === 401 || options.accountChanged(error) || statusOf(error) === 429) throw error;
          failures.push(row.name + ' — ' + message(error));
        }
      }
      show((signal.aborted ? 'Atualização interrompida. ' : '') + updatedText(updated)
        + (failures.length ? ' ' + failures.length + ' com erro. ' + failures[0] : ''));
    } catch (error) {
      if (signal.aborted) show('Revisão cancelada · ' + updatedText(updated));
      else if (isCurrent()) {
        show((updated ? updatedText(updated) + ' ' : '') + message(error));
        options.failure(error);
      }
    } finally {
      active = null;
      options.release(job);
      if (!disposed) {
        running(false);
        options.syncButtons();
        if (isCurrent()) {
          if (updated) await options.reload();
          if (trigger.ownerDocument.activeElement === trigger.ownerDocument.body) trigger.focus({ preventScroll: true });
        }
      }
    }
  }

  return {
    run,
    cancel() { active?.abort(); return Boolean(active); },
    dispose() { disposed = true; active?.abort(); },
  };
}
