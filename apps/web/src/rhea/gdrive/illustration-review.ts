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
  selection: string;
}

interface Medium extends Entry { parent: string; path?: string }
interface Candidate extends Medium { version: string }

interface Review {
  id: string;
  name: string;
  version: string;
  state: 'ready' | 'current' | 'skipped';
  folder?: string;
  path?: string;
  note?: string;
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
  files(scope: Scope, signal: AbortSignal, onFolder: (path: string) => void): Promise<Entry[]>;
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
    h('p', { className: 'meta' }, rows.filter(row => row.state === 'ready').length + ' com proposta · ' + current + ' em dia · ' + skipped + ' sem proposta'),
    notice && h('p', { className: 'meta' }, notice),
    h('ul', { className: 'gd-duplicate-plan' }, rows.filter(row => row.state !== 'current').map(row => h('li', { key: row.id },
      row.state === 'ready' ? h('label', { className: 'gd-row' },
        h('input', { type: 'checkbox', defaultChecked: selected.has(row.id), onChange(event: { currentTarget: HTMLInputElement }) {
          if (event.currentTarget.checked) selected.add(row.id);
          else selected.delete(row.id);
        } }), h('span', null, row.name, row.newName !== row.name && h('strong', null, ' → ' + row.newName)))
        : h('strong', null, row.name),
      row.path && h('div', { className: 'meta muted' }, row.path),
      row.details && h('div', { className: 'meta' },
        [row.details.title, row.details.artist, row.details.published, row.details.rating].filter(Boolean).join(' · '), ' ',
        h('a', { href: row.details.source, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir fonte'),
        row.details.tags && h('p', null, row.details.tags)),
      row.reason && h('div', { className: 'meta' }, row.reason),
      row.note && h('div', { className: 'meta' }, row.note)))));

}

const isMedia = (file: Entry): file is Medium => Boolean(file.parent && /^(image|video)\//i.test(file.mimeType ?? ''));
const sameScope = (a: Scope, b: Scope | null) => b?.epoch === a.epoch && b.account === a.account &&
  b.root === a.root && b.folder === a.folder && b.selection === a.selection;
interface Checkpoint {
  scope: Scope;
  files: Medium[];
  rows: Review[];
  selected: Set<string>;
  next: number;
}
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
  let checkpoint: Checkpoint | null = null;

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
    const isCurrent = () => sameScope(scope, options.scope());
    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (!isCurrent()) throw new Error('A pasta, a seleção ou a conta mudou. Gere uma nova prévia.');
    };
    const show = (text: string) => { if (!disposed && isCurrent()) status(text); };
    let updated = 0;

    try {
      options.syncButtons();
      running(true);
      if (!checkpoint || !sameScope(checkpoint.scope, scope)) {
        checkpoint = null;
        show('Lendo as ilustrações da pasta e das subpastas…');
        const files = (await options.files(scope, signal, path => show('Lendo ' + path + '…'))).filter(isMedia);
        ensureCurrent();
        checkpoint = { scope, files, rows: [], selected: new Set(), next: 0 };
      }
      const scan = checkpoint;
      const { files, rows, selected } = scan;
      let lastRead = 0;
      let notice = '';
      for (; scan.next < files.length; scan.next++) {
        const file = files[scan.next];
        if (!file) break;
        await spaceReads(lastRead, signal);
        ensureCurrent();
        show('Consultando metadados · ' + (scan.next + 1) + ' de ' + files.length);
        lastRead = Date.now();
        const record = { id: file.id, name: file.name, folder: file.parent, version: file.version ?? '',
          path: file.parent !== scope.folder ? file.path : undefined };
        if (!file.version) {
          rows.push({ ...record, state: 'skipped', reason: 'O Drive não retornou a revisão deste arquivo.' });
          continue;
        }
        try {
          const reviewed = await options.preview(scope, { ...file, version: file.version }, signal);
          rows.push({ ...record, ...reviewed, folder: file.parent });
          if (reviewed.state === 'ready' && reviewed.token) selected.add(file.id);
        } catch (error) {
          ensureCurrent();
          if (statusOf(error) === 401 || options.accountChanged(error)) throw error;
          if (statusOf(error) === 429) {
            notice = message(error) + ' Consulta parcial · ' + scan.next + ' de ' + files.length +
              '. Use Revisar nomes e metadados para continuar quando a fonte liberar a consulta.';
            break;
          }
          rows.push({ ...record, state: 'skipped', reason: message(error) });
        }
      }
      ensureCurrent();
      if (scan.next === files.length) checkpoint = null;
      if (!files.length) { show('Nenhuma ilustração na pasta ou na seleção.'); return; }
      if (dialog.open) return;
      const ready = rows.filter(row => row.state === 'ready' && row.token);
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
          row.state = row.reason || row.note ? 'skipped' : 'current';
          selected.delete(row.id);
        } catch (error) {
          if (statusOf(error) === 401 || options.accountChanged(error) || statusOf(error) === 429) throw error;
          failures.push(row.name + ' — ' + message(error));
        }
      }
      show((signal.aborted ? 'Atualização interrompida. ' : '') + updatedText(updated)
        + (notice ? ' ' + notice : '')
        + (failures.length ? ' ' + failures.length + ' com erro. ' + failures[0] : ''));
    } catch (error) {
      if (signal.aborted) {
        const progressNote = checkpoint ? ' · ' + checkpoint.next + ' de ' + checkpoint.files.length + ' examinados. Use Revisar nomes e metadados para continuar.' : '.';
        show('Revisão interrompida' + progressNote);
      }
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
    reset() { checkpoint = null; active?.abort(); },
    dispose() { disposed = true; checkpoint = null; active?.abort(); },
  };
}
