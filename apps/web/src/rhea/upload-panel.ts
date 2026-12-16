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

export interface Actions {
  queue: Queue;
  openOnDrive(file: { id: string }): HTMLAnchorElement;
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
      let module: typeof import('./UploadBatches');
      try {
        module = await import('./UploadBatches');
      } catch {
        if (revision === generation) summary.textContent = 'Não foi possível exibir a fila. Mantenha esta aba aberta durante o envio.';
        return;
      }
      if (revision !== generation) return;
      view = module.mountBatches(batches, { queue, openOnDrive: deps.openOnDrive });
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
