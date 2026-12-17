import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { createDialogs } from './dialogs';
import type { Entry } from './listing';

interface DuplicateFile extends Entry {
  path: string;
  mimeType: string;
}

interface Group {
  keeper: DuplicateFile;
  copies: DuplicateFile[];
  exact: boolean;
  reason: string;
}

interface Plan {
  rootId?: string;
  missingRoot?: boolean;
  total: number;
  skipped: number;
  missing?: string[];
  rows: Group[];
}

interface Scope {
  account: string;
  rootId: string;
  epoch: number;
}

interface Progress {
  signal: AbortSignal;
  onStep(message: string): void;
}

interface Receipt {
  file: Entry;
  error?: Error & { status?: number };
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
  release(controller: AbortController): void;
  syncButtons(): void;
  scan(progress: Progress): Promise<Plan>;
  trash(rootId: string, rows: Group[], progress: Progress & {
    verifyScope(): void;
    onResult(receipt: Receipt): Promise<void>;
  }): Promise<void>;
  restore(file: Entry): Promise<unknown>;
  journal(scope: Scope): (receipt: Receipt, path?: string) => Promise<void>;
  status(message: string): void;
  toast(message: string, options: { tone: 'yellow'; undo?: () => Promise<void> }): void;
  failure(error: unknown): void;
  reload(): Promise<void>;
}

function fileLine(file: DuplicateFile) {
  const size = file.width && file.height ? ' · ' + file.width + ' × ' + file.height : '';
  return h('li', { key: file.id },
    h('a', { href: 'https://drive.google.com/open?id=' + encodeURIComponent(file.id), target: '_blank',
      rel: 'noopener noreferrer' }, file.name),
    h('div', { className: 'meta muted' }, file.path + size + ' · ' + file.mimeType));
}

function eligible(row: Group) {
  return row.copies.filter(file => file.can?.trash === true && file.version && row.keeper.version);
}

function groupView(row: Group, selected: Set<string>) {
  const copies = eligible(row);
  return h('li', { key: row.keeper.id },
    h('label', { className: 'gd-row' }, h('input', {
      type: 'checkbox',
      'aria-label': 'Selecionar cópias do grupo de ' + row.keeper.name,
      disabled: !copies.length,
      defaultChecked: selected.has(row.keeper.id),
      onChange(event: { currentTarget: HTMLInputElement }) {
        if (event.currentTarget.checked && copies.length) selected.add(row.keeper.id);
        else selected.delete(row.keeper.id);
      },
    }), (row.exact ? 'Cópia exata' : 'Possível cópia visual') + ' · ' + row.reason),
    h('p', { className: 'meta' }, 'Manter'),
    h('ul', null, fileLine(row.keeper)),
    h('p', { className: 'meta' }, 'Cópias para revisar'),
    h('ul', null, row.copies.map(fileLine)),
    copies.length !== row.copies.length &&
      h('p', { className: 'meta' }, 'Alguns arquivos não podem ser movidos com a autorização atual.'));
}

const scopeMessage = 'A conta ou o acervo mudou desde a prévia. Faça uma nova revisão.';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'A revisão não foi concluída.';
const unauthorized = (error: unknown) => error instanceof Error && 'status' in error && error.status === 401;

export function createDuplicateReview(options: Options) {
  const { progress, stop, trigger, status, toast } = options;
  let active: AbortController | null = null;
  let disposed = false;

  function running(value: boolean) {
    if (value) progress.removeAttribute('value');
    progress.hidden = !value;
    stop.hidden = !value;
  }

  async function run() {
    if (disposed || active || options.dialog.open) return;
    const scope = options.scope();
    if (!scope) return;
    const job = options.acquire();
    if (!job) return;
    active = job;
    const { signal } = job;
    const hadFocus = trigger.ownerDocument.activeElement === trigger;
    const isCurrent = () => {
      const current = options.scope();
      return current?.account === scope.account && current.rootId === scope.rootId && current.epoch === scope.epoch;
    };
    const verifyScope = () => { if (!isCurrent()) throw new Error(scopeMessage); };
    const onStep = (text: string) => { if (!disposed && !signal.aborted && isCurrent()) status(text); };
    const trashed: Entry[] = [];
    const errors: NonNullable<Receipt['error']>[] = [];
    let logFailed = false;

    try {
      options.syncButtons();
      running(true);
      const plan = await options.scan({ signal, onStep });
      signal.throwIfAborted();
      verifyScope();
      if (plan.missingRoot) {
        status('Coloque as coleções Shaft, Danbooru e Portfolio dentro de uma pasta Illusts.');
        return;
      }
      if (plan.rootId !== scope.rootId) throw new Error(scopeMessage);
      const missing = plan.missing ?? [];
      const coverage = plan.total + ' imagens encontradas em Illusts.'
        + (missing.length ? ' Sem ilustrações em ' + missing.join(', ') + '.' : '')
        + (plan.skipped ? ' ' + plan.skipped + ' sem comparação visual, verificadas por checksum quando disponível.' : '');
      if (!plan.rows.length) {
        status(coverage + ' Nenhuma duplicata encontrada entre as coleções.');
        return;
      }
      if (options.dialog.open) return;

      const selected = new Set(plan.rows.filter(row => row.exact && eligible(row).length).map(row => row.keeper.id));
      const body = trigger.ownerDocument.createElement('div');
      const view = options.mount(body, null);
      let confirmed;
      running(false);
      try {
        flushSync(() => view.render([
          h('p', { key: 'coverage', className: 'meta' }, coverage),
          h('ol', { key: 'groups', className: 'gd-duplicate-plan' }, plan.rows.map(row => groupView(row, selected))),
        ]));
        status(plan.rows.length + ' grupos encontrados.');
        confirmed = await options.ask({
          title: 'Duplicatas em Illusts', body, confirm: 'Enviar cópias selecionadas à lixeira', danger: true, signal,
          note: 'Os links de origem ficam na descrição da cópia mantida. Confira os pares visuais antes de selecionar. O Drive permite restaurar as cópias enviadas à lixeira.',
        });
      } finally {
        view.unmount();
      }
      if (confirmed !== true || signal.aborted) return;
      verifyScope();
      const chosen = plan.rows.filter(row => selected.has(row.keeper.id))
        .map(row => ({ ...row, copies: eligible(row) })).filter(row => row.copies.length);
      if (!chosen.length) { status('Nenhuma cópia selecionada.'); return; }

      running(true);
      const record = options.journal(scope);
      const paths = new Map(chosen.flatMap(row => row.copies.map(file => [file.id, file.path])));
      const apply = async () => {
        signal.throwIfAborted();
        verifyScope();
        await options.trash(scope.rootId, chosen, {
          signal, onStep, verifyScope,
          onResult: async receipt => {
            if (receipt.error) errors.push(receipt.error);
            else trashed.push(receipt.file);
            try { await record(receipt, paths.get(receipt.file.id)); } catch { logFailed = true; }
          },
        });
      };
      if (navigator.locks) await navigator.locks.request('rhea-illusts-' + scope.rootId, { signal }, apply);
      else await apply();
      if (disposed || !isCurrent()) return;
      status((signal.aborted ? 'Comparação interrompida. ' : '') + trashed.length + ' cópias enviadas à lixeira.'
        + (errors.length ? ' ' + errors.length + ' falhas: ' + errors[0]?.message : ''));
      const expired = errors.find(unauthorized);
      if (expired) options.failure(expired);
    } catch (error) {
      if (!disposed) {
        if (signal.aborted) {
          if (isCurrent()) status('Comparação interrompida. ' + trashed.length + ' cópias enviadas à lixeira.'
            + (errors.length ? ' ' + errors.length + ' falhas: ' + errors[0]?.message : ''));
        } else {
          status(errorMessage(error));
          if (unauthorized(error) && isCurrent()) options.failure(error);
        }
      }
    } finally {
      try {
        if (!disposed && isCurrent()) {
          running(false);
          if (logFailed) toast('O navegador não conseguiu guardar parte do histórico.', { tone: 'yellow' });
          if (trashed.length) {
            toast(trashed.length + ' cópias enviadas à lixeira.', { tone: 'yellow', undo: async () => {
              let problem: unknown;
              for (const file of trashed) {
                verifyScope();
                try { await options.restore(file); } catch (error) { problem ??= error; }
              }
              verifyScope();
              await options.reload();
              if (problem) throw problem;
            } });
            await options.reload();
          }
        }
      } finally {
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
  }

  return {
    run,
    cancel() { if (!active) return false; active.abort(); return true; },
    dispose() { disposed = true; active?.abort(); },
  };
}
