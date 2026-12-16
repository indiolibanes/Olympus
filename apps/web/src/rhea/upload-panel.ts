import type { mountBatches } from './UploadBatches';

type State = 'waiting' | 'uploading' | 'confirming' | 'synced' | 'paused' |
  'offline' | 'failed' | 'login' | 'cancelled' | 'conflict';

export interface Upload {
  id: string;
  batch: string;
  name: string;
  state: State;
  size: number;
  offset: number;
  path?: string;
  folder?: boolean;
  folderId?: string;
  data?: Blob;
  stored?: boolean;
  error?: string;
  remote?: { id: string };
}

interface Queue {
  add(files: File[], parent: string | null): Promise<string>;
  snapshot(): Upload[];
  setContext(owner: string | null, account: string | null): Promise<void>;
  resume(): void;
  canRemove(item: Upload): boolean;
  retry(item: Upload, keepBoth?: boolean): Promise<void>;
  cancel(item: Upload): Promise<void>;
  remove(item: Upload): Promise<void>;
}

const labels = {
  waiting: 'AGUARDANDO', uploading: 'ENVIANDO', confirming: 'CONFIRMANDO', synced: 'SINCRONIZADO',
  paused: 'PAUSADO', offline: 'SEM CONEXÃO', failed: 'FALHOU', login: 'REQUER LOGIN', cancelled: 'CANCELADO',
  conflict: 'CONFLITO DE NOME',
} satisfies Record<Upload['state'], string>;

export interface Actions {
  labels: typeof labels;
  removalError: string;
  buttons(item: Upload, failed: () => void): { label: string; run(): void }[];
  queue: Queue;
  openOnDrive(file: { id: string }): HTMLAnchorElement;
}

function uploadActions(queue: Queue, openOnDrive: Actions['openOnDrive']): Actions {
  return {
    queue, openOnDrive, labels,
    removalError: 'Não foi possível remover o registro. Tente novamente.',
    buttons(item, failed) {
      const buttons = [];
      const cancel = () => void queue.cancel(item);
      if (queue.canRemove(item)) {
        buttons.push({ label: 'Remover do histórico', run: () => void queue.remove(item).catch(failed) });
      }
      if (item.state === 'conflict') {
        buttons.push({ label: 'Manter ambos', run: () => void queue.retry(item, true) },
          { label: 'Ignorar', run: cancel });
      }
      if (item.state === 'failed' && (item.data || item.folder)) {
        buttons.push({ label: 'Tentar novamente', run: () => void queue.retry(item) });
      }
      if (['waiting', 'login', 'offline', 'paused', 'failed'].includes(item.state)) {
        buttons.push({ label: 'Cancelar', run: cancel });
      }
      return buttons;
    },
  };
}

// Keep controls usable even if the browser caches a rejected module import.
// The queue retains item identity across progress updates, but replaces it on owner changes.
function mountBasicQueue(container: HTMLElement, actions: Actions) {
  const section = document.createElement('section');
  const list = document.createElement('ul');
  list.className = 'file-list';
  section.append(list);
  container.replaceChildren(section);

  function createRow(item: Upload) {
    const row = document.createElement('li');
    row.className = 'rhea-upload-row';
    const name = document.createElement('bdi');
    name.textContent = item.path ?? item.name;
    const status = document.createElement('p');
    status.className = 'meta';
    const note = document.createElement('p');
    note.className = 'meta';
    const controls = document.createElement('div');
    controls.className = 'rhea-controls';
    row.append(name, status, note, controls);
    list.append(row);
    let key = '';
    function failed() {
      note.setAttribute('role', 'alert');
      note.textContent = actions.removalError;
    }
    return {
      row,
      update() {
        const percent = item.state === 'synced' ? 100
          : Math.min(99, Math.floor((item.offset || 0) / Math.max(item.size, 1) * 100));
        status.textContent = labels[item.state] + ' · ' + percent + '%';
        if (!note.hasAttribute('role')) note.textContent = item.error ?? '';
        const next = item.state + ':' + Boolean(item.data) + ':' + actions.queue.canRemove(item);
        if (next === key) return;
        key = next;
        controls.replaceChildren();
        if (item.state === 'synced' && item.remote) controls.append(actions.openOnDrive(item.remote));
        for (const { label, run } of actions.buttons(item, failed)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'editorial-action';
          button.textContent = label;
          button.addEventListener('click', run);
          controls.append(button);
        }
      },
    };
  }

  const rows = new Map<Upload, ReturnType<typeof createRow>>();
  return {
    render(items: Upload[]) {
      const current = new Set(items);
      for (const [item, entry] of rows) {
        if (!current.has(item)) {
          entry.row.remove();
          rows.delete(item);
        }
      }
      for (const item of items) {
        const entry = rows.get(item) ?? createRow(item);
        rows.set(item, entry);
        entry.update();
      }
      return items.length ? 'Modo simplificado. Mantenha esta aba aberta durante o envio.'
        : '0 sincronizados · 0 pendentes · 0 falhas';
    },
    unmount() { rows.clear(); section.remove(); },
  };
}

interface Dependencies {
  createQueue(update: (items: Upload[]) => void, complete: (item: Upload) => void): Queue;
  complete(item: Upload): void;
  openOnDrive: Actions['openOnDrive'];
  uploadSceneState(items: Upload[]): {
    phase: string; percent: number; headline: string; detail: string; bytes: number; total: number;
  };
  formatUploadBytes(bytes: number): string;
}

function element(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error('Missing upload element: ' + id);
  return node;
}

function renderScene(items: Upload[], { uploadSceneState, formatUploadBytes }: Dependencies) {
  const visual = document.getElementById('upload-scene');
  if (!visual) return;
  const scene = uploadSceneState(items);
  visual.dataset.phase = scene.phase;
  visual.style.setProperty('--abyss-growth', String(.25 + .75 * scene.percent / 100));
  const percent = element('abyss-percent').firstChild;
  if (percent) percent.nodeValue = String(scene.percent);
  element('abyss-headline').textContent = scene.headline;
  const active = items.find(item => item.state === 'uploading');
  element('abyss-detail').textContent = active ? 'Arquivo atual: ' + active.name : scene.detail;
  element('abyss-bytes').textContent = items.length
    ? formatUploadBytes(scene.bytes) + ' de ' + formatUploadBytes(scene.total) : '';
}

export function connectUploadPanel(deps: Dependencies) {
  const panel = element('upload-panel');
  const batches = element('upload-batches');
  const summary = element('upload-summary');
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let generation = 0;
  let view: ReturnType<typeof mountBatches> | undefined;

  async function render(items: Upload[]) {
    if (signal.aborted) return;
    const revision = ++generation;
    renderScene(items, deps);
    panel.hidden = items.length === 0;
    if (!items.length && !view) {
      summary.textContent = '0 sincronizados · 0 pendentes · 0 falhas';
      return;
    }
    if (!view) {
      const module = await import('./UploadBatches').catch(() => null);
      if (revision !== generation) return;
      const mount = module?.mountBatches ?? mountBasicQueue;
      view = mount(batches, uploadActions(queue, deps.openOnDrive));
    }
    const text = view.render(items);
    if (summary.textContent !== text) summary.textContent = text;
  }

  const queue = deps.createQueue(render, item => {
    if (!signal.aborted) deps.complete(item);
  });
  window.addEventListener('online', queue.resume, { signal });
  window.addEventListener('offline', queue.resume, { signal });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    ++generation;
    lifetime.abort();
    view?.unmount();
  }, { signal });
  return queue;
}
