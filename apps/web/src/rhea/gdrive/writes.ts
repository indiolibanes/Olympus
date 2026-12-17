import type { createDialogs } from './dialogs';
import type { Entry, ListingState } from './listing';

type State = Pick<ListingState, 'folder' | 'trail' | 'items' | 'selected' | 'view' | 'search' | 'kind' | 'loading'> & { detail: string | null };
type Place = Pick<Entry, 'id' | 'name'>;
type Operation = 'move' | 'undo' | 'iris-trash';

interface Scope {
  account: string;
  epoch: number;
}

interface Receipt {
  key: string;
  at: number;
  name: string;
  folder: boolean;
  from: string;
  fromId?: string;
  to: string;
  toId?: string;
  result: 'confirmed' | 'failed';
  note?: string;
}

interface Options {
  state: State;
  collectionMode: boolean;
  session(): Scope | null;
  client: {
    rename(file: Entry, name: string): Promise<Entry>;
    createFolder(parent: string, name: string): Promise<Entry>;
    move(file: Entry, destination: string, parent: string): Promise<Entry>;
    trash(file: Entry, trashed: boolean): Promise<Entry>;
    star(file: Entry, starred: boolean): Promise<Entry>;
    copy(file: Entry): Promise<Entry>;
  };
  ask: ReturnType<typeof createDialogs>['ask'];
  pickFolder: ReturnType<typeof createDialogs>['pickFolder'];
  isFolder(file: Entry): boolean;
  trailName(id: string): string;
  journal(account: string, type: Operation): (receipt: Receipt) => Promise<void>;
  toast(message: string, options: { tone: 'green' | 'yellow'; undo?: () => Promise<void> }): void;
  failure(error: unknown): void;
  paint(): void;
  openDetail(file: Entry): void;
  markFresh(id: string): void;
  reload(): Promise<void>;
}

const changed = 'A conta ou a sessão do Drive mudou.';
const viewChanged = 'A pasta ou a visualização mudou. Abra a ação novamente.';
const expired = (error: unknown) => error instanceof Error && 'status' in error && error.status === 401;
const labelFor = (files: Entry[]) => files.length === 1 ? '“' + files[0]?.name + '”' : files.length + ' itens';

export function isDriveAccountConflict(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 409 && /conta mudou/i.test(error.message);
}

export function createDriveWrites(options: Options) {
  const { state, client, ask, toast, paint, openDetail } = options;
  const view = () => JSON.stringify([state.folder.id, state.view, state.search, state.kind]);
  function capture() {
    const session = options.session();
    return session && { ...session, folder: state.folder.id, view: view(), listing: state.loading };
  }

  type Context = NonNullable<ReturnType<typeof capture>>;
  const current = (context: Context) => {
    const session = options.session();
    return session?.account === context.account && session.epoch === context.epoch;
  };
  const visible = (context: Context) => current(context) && view() === context.view && state.loading === context.listing;

  function confirmCurrent(context: Context) {
    if (visible(context)) return true;
    if (options.session()) toast(current(context) ? viewChanged : changed, { tone: 'yellow' });
    return false;
  }

  function requireSession(context: Context) {
    if (!current(context)) throw new Error(changed);
  }

  function checkReceipt(file: Entry, result: Entry) {
    if (result?.id !== file.id) throw new Error('O Drive não confirmou a alteração solicitada.');
    return result;
  }

  function patch(updated: Entry) {
    const index = state.items.findIndex(file => file.id === updated.id);
    if (index >= 0) state.items[index] = { ...state.items[index], ...updated };
    return state.items[index] ?? updated;
  }

  function drop(files: Entry[]) {
    const ids = new Set(files.map(file => file.id));
    state.items = state.items.filter(file => !ids.has(file.id));
    for (const id of ids) state.selected.delete(id);
  }

  function problem(context: Context, error: unknown) {
    if (error && current(context)) options.failure(error);
  }

  function notify(context: Context, message: string, tone: 'green' | 'yellow', undo: () => Promise<void>) {
    if (!current(context)) return;
    toast(message, { tone, undo: async () => {
      requireSession(context);
      try {
        await undo();
        requireSession(context);
      } finally {
        if (current(context)) await options.reload();
      }
    } });
  }

  async function batch<T extends { file: Entry }>(context: Context, items: T[], write: (item: T) => Promise<Entry>,
    journal?: (item: T, error: unknown) => Promise<void>) {
    const done: Entry[] = [];
    let error: unknown;
    let logFailed = false;
    for (const item of items) {
      if (!current(context)) { error = new Error(changed); break; }
      let failed: unknown;
      try { done.push(checkReceipt(item.file, await write(item))); }
      catch (issue) { error = failed = issue; }
      if (journal) {
        try { await journal(item, failed); } catch { logFailed = true; }
      }
      if (expired(failed) || isDriveAccountConflict(failed)) break;
    }
    if (logFailed && current(context)) toast('O navegador não conseguiu guardar parte do histórico.', { tone: 'yellow' });
    return { done, error };
  }

  function receipt(file: Entry, origin: Place, target: Place, error: unknown): Receipt {
    return {
      key: file.id, at: Date.now(), name: file.name, folder: options.isFolder(file),
      from: origin.name, fromId: origin.id, to: target.name, toId: target.id || undefined,
      result: error ? 'failed' : 'confirmed', note: error instanceof Error ? error.message : undefined,
    };
  }

  async function renameTo(file: Entry, name: string, context: Context) {
    if (!confirmCurrent(context)) return;
    try {
      const updated = checkReceipt(file, await client.rename({ ...file, parent: file.parent ?? context.folder }, name));
      if (visible(context)) {
        const item = patch(updated);
        paint();
        if (state.detail === file.id) openDetail(item);
      }
      notify(context, 'Renomeado para “' + updated.name + '”.', 'green', async () => {
        checkReceipt(file, await client.rename({ ...updated, parent: updated.parent ?? file.parent ?? context.folder }, file.name));
      });
    } catch (error) { problem(context, error); }
  }

  async function rename(file: Entry) {
    const context = capture();
    if (!context) return;
    const name = await ask({ title: 'Renomear', note: 'Novo nome para “' + file.name + '”.', name: file.name, confirm: 'Renomear' });
    if (typeof name === 'string' && name !== file.name) await renameTo(file, name, context);
  }

  async function createFolder() {
    const context = capture();
    if (!context) return;
    const name = await ask({ title: 'Nova pasta', note: 'Em “' + state.folder.name + '”.', name: '', confirm: 'Criar' });
    if (typeof name !== 'string' || !confirmCurrent(context)) return;
    try {
      const created = await client.createFolder(context.folder, name);
      if (visible(context)) {
        state.items = [created, ...state.items];
        paint();
        options.markFresh(created.id);
      }
      notify(context, 'Pasta “' + created.name + '” criada.', 'green', async () => {
        checkReceipt(created, await client.trash(created, true));
      });
    } catch (error) { problem(context, error); }
  }

  interface Move {
    file: Entry;
    origin: Place;
    target: Place;
  }

  function moveGroup(context: Context, moves: Move[], type: 'move' | 'undo') {
    const actionable = moves.filter(({ file, origin, target }) => file.id !== target.id && origin.id !== target.id);
    const journal = options.journal(context.account, type);
    return batch(context, actionable, async ({ file, origin, target }) => {
      const verified = await client.move(file, target.id, origin.id);
      if (verified?.id !== file.id || verified.parent !== target.id) throw new Error('O Drive não confirmou o destino.');
      return verified;
    }, ({ file, origin, target }, error) => journal(receipt(file, origin, target, error)));
  }

  async function move(items: Entry[], destination: Place, context: Context) {
    if (!confirmCurrent(context)) return;
    const target = { id: destination.id, name: destination.name || destination.id };
    const origins = new Map(items.map(file => {
      const id = file.parent ?? context.folder;
      return [file.id, { id, name: options.trailName(id) }] as const;
    }));
    const moves = items.flatMap(file => {
      const origin = origins.get(file.id);
      return origin ? [{ file, origin, target }] : [];
    });
    const { done, error } = await moveGroup(context, moves, 'move');
    if (done.length) {
      if (visible(context)) { drop(done); paint(); }
      notify(context, (done.length === 1 ? labelFor(done) + ' movido' : labelFor(done) + ' movidos') + ' para ' + target.name + '.',
        'green', async () => {
          const undo = await moveGroup(context, done.flatMap(file => {
            const original = origins.get(file.id);
            return original ? [{ file, origin: target, target: original }] : [];
          }), 'undo');
          if (undo.error) throw undo.error;
        });
    }
    problem(context, error);
  }

  async function moveWithPicker(items: Entry[]) {
    const context = capture();
    if (!context || !items.length) return;
    const target = await options.pickFolder('Mover ' + labelFor(items), new Set(items.map(file => file.id)));
    if (target) await move(items, target, context);
  }

  async function trashMany(items: Entry[], trashed: boolean) {
    const context = capture();
    if (!context || !items.length) return;
    if (options.collectionMode && trashed && !await ask({
      title: 'Enviar ' + labelFor(items) + ' à lixeira?', confirm: 'Enviar à lixeira', danger: true,
    })) return;
    if (!confirmCurrent(context)) return;
    const journal = options.collectionMode && trashed ? options.journal(context.account, 'iris-trash') : null;
    const targets = items.map(file => {
      const id = file.parent ?? context.folder;
      return { file, origin: { id, name: options.trailName(id) } };
    });
    const { done, error } = await batch(context, targets, ({ file }) => client.trash(file, trashed),
      journal ? ({ file, origin }, issue) => journal(receipt(file, origin, { id: '', name: 'Lixeira' }, issue)) : undefined);
    if (done.length) {
      if (visible(context)) { drop(done); paint(); }
      notify(context, labelFor(done) + (trashed ? ' enviado à lixeira.' : ' restaurado.'), trashed ? 'yellow' : 'green', async () => {
        for (const file of done) {
          requireSession(context);
          checkReceipt(file, await client.trash(file, !trashed));
        }
      });
    }
    problem(context, error);
  }

  async function star(items: Entry[], starred: boolean) {
    const context = capture();
    if (!context) return;
    const { done, error } = await batch(context, items.map(file => ({ file })), ({ file }) => client.star(file, starred));
    if (done.length) {
      if (visible(context)) {
        done.forEach(patch);
        if (state.view === 'starred' && !starred) drop(done);
        paint();
        const detail = done.some(file => state.detail === file.id) && state.items.find(file => file.id === state.detail);
        if (detail) openDetail(detail);
      }
      notify(context, starred ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.', 'yellow', async () => {
        for (const file of done) {
          requireSession(context);
          checkReceipt(file, await client.star(file, !starred));
        }
      });
    }
    problem(context, error);
  }

  async function copy(file: Entry) {
    const context = capture();
    if (!context) return;
    try {
      const copied = await client.copy({ ...file, parent: file.parent ?? context.folder });
      if (visible(context) && !state.view && !state.search) {
        state.items = [...state.items, copied];
        paint();
      }
      notify(context, 'Cópia criada: “' + copied.name + '”.', 'green', async () => {
        checkReceipt(copied, await client.trash(copied, true));
      });
    } catch (error) { problem(context, error); }
  }

  return {
    rename, createFolder, moveWithPicker, trashMany, star, copy,
    async applySuggestedName(file: Entry, name: string) {
      const context = capture();
      if (context) await renameTo(file, name, context);
    },
    async moveMany(items: Entry[], destination: Place) {
      const context = capture();
      if (context) await move(items, destination, context);
    },
  };
}
