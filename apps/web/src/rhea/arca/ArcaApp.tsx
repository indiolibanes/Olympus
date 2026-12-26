import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { apiPath, headerName } from '../host.mjs';
import {
  changePassword, createVault, maxItemBytes, minPassword, openBody, openMeta, passwordProblem, renewRecovery, sealItem, unlockVault,
  type VaultHeader, type ItemMeta,
} from './crypto.mjs';
import Padlock3D from './Padlock3D';
import { serviceIcon } from './service-icons.mjs';
import Notes, { type Note } from './Notes';
import Transfer from './Transfer';
import { droppedFiles, folderMap, folderOf, folderPath, isFolder, trail, type Dropped } from './folders.mjs';

// One colour per block, all dark enough for white text.
const tones = ['#2f5bc0', '#8a4a12', '#27753c', '#66409a', '#a81f3a', '#0b6b63', '#74601c', '#12698f', '#41607a'];
const idleLimit = 10 * 60_000;
// Length of the unlock animation in arca.css.
const unlockTime = 1_800;
// Small text files (keys, notes) can be copied as well as downloaded.
const textName = /\.(txt|md|key|pem|pub|asc|json|env|ini|conf|yaml|yml|csv|log)$/i;
const copyLimit = 200_000;
// Files sent to the Drive at the same time.
const uploadsAtOnce = 3;

interface StoredItem { id: string; key: string; meta: string; modified: string }
interface Listing { connected: boolean; account?: string; name?: string; vault?: VaultHeader | null; items?: StoredItem[] }
interface Entry { id: string; key: string; meta: ItemMeta | null; modified: string }
type Category = 'all' | 'text' | 'file' | 'note' | 'transfer';
const categories: [Category, string][] = [['all', 'Itens'], ['text', 'Blocos'], ['file', 'Arquivos'], ['note', 'Notas'], ['transfer', 'Transferir']];
type Stage = 'loading' | 'offline' | 'disconnected' | 'create' | 'recovery' | 'locked' | 'open';

const expired = 'A sessão do Olympus expirou. Toque em Reconectar ao Drive e tente de novo.';
// Messages that signing in again solves.
const reconnectable = /expirou|Reconecte|Conecte a sua conta/;

async function request(query: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(apiPath('arca') + query, { credentials: 'same-origin', redirect: 'manual', ...init });
  // An expired Access session answers with a redirect or an HTML sign-in page.
  if (response.type === 'opaqueredirect' || response.redirected || (response.headers.get('Content-Type') ?? '').startsWith('text/html'))
    throw new Error(expired);
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error ?? 'A operação não foi concluída.');
  }
  return response;
}

const size = (bytes: number) => bytes < 1024 ? bytes + ' B' : bytes < 1024 ** 2 ? Math.round(bytes / 1024) + ' KB'
  : (bytes / 1024 ** 2).toFixed(1).replace('.', ',') + ' MB';
const message = (error: unknown) => error instanceof Error ? error.message : 'A operação não foi concluída.';

export default function ArcaApp() {
  const [stage, setStage] = useState<Stage>('loading');
  const [listing, setListing] = useState<Listing | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [recovery, setRecovery] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState<'text' | 'file'>('text');
  const [confirming, setConfirming] = useState('');
  const [copied, setCopied] = useState(false);
  const [picked, setPicked] = useState<File[]>([]);
  // The folder being looked at; empty is the root.
  const [folder, setFolder] = useState('');
  // Text pasted outside any field, waiting for the new block form.
  const [draft, setDraft] = useState('');
  const textField = useRef<HTMLTextAreaElement>(null);
  const [dragging, setDragging] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [category, setCategory] = useState<Category>('all');
  // What the right-hand pane shows: nothing, an item id, the new-item form or the settings.
  const [pane, setPane] = useState('');
  // Content the person asked to see; it is dropped as soon as the pane changes.
  const [revealed, setRevealed] = useState<{ id: string; text: string } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  // The pane sits above the cards, so bring it into view when something opens.
  useEffect(() => { if (pane) paneRef.current?.scrollIntoView({ block: 'nearest' }); }, [pane]);
  const key = useRef<CryptoKey | null>(null);
  // Locking bumps the generation, so work started before it cannot show anything afterwards.
  const generation = useRef(0);
  const lastUse = useRef(Date.now());
  const [editing, setEditing] = useState<{ id: string; text: string | null } | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  // Decrypted note texts by item id; an item never changes, so each is downloaded once.
  const noteTexts = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    const data = await (await request('')).json() as Listing;
    setListing(data);
    return data;
  }, []);

  const start = useCallback(async () => {
    setStage('loading');
    setStatus('');
    try {
      const data = await load();
      setStage(!data.connected ? 'disconnected' : data.vault ? 'locked' : 'create');
    } catch (error) {
      setStatus(message(error));
      setStage('offline');
    }
  }, [load]);
  useEffect(() => { void start(); }, [start]);

  const forget = useCallback(() => {
    generation.current += 1;
    key.current = null;
    setEntries([]);
    setNotes([]);
    setEditing(null);
    setRevealed(null);
    setPane('');
    setCategory('all');
    noteTexts.current.clear();
    setRecovery('');
    setFilter('');
    setPicked([]);
    setFolder('');
    setDraft('');
    setConfirming('');
    setUnlocking(false);
    setBusy(false);
  }, []);
  const lock = useCallback((reason: string) => {
    forget();
    setStage(current => current === 'open' || current === 'recovery' ? 'locked' : current);
    setStatus(reason);
  }, [forget]);

  useEffect(() => {
    if (stage !== 'open' && stage !== 'recovery') return;
    lastUse.current = Date.now();
    const used = () => { lastUse.current = Date.now(); };
    // Timestamps, not one long timer: background tabs and sleeping laptops delay timers.
    const check = () => { if (Date.now() - lastUse.current >= idleLimit) lock('A Arca foi trancada depois de 10 minutos sem uso.'); };
    const leave = () => lock('');
    const events = ['pointerdown', 'keydown'] as const;
    for (const name of events) addEventListener(name, used, true);
    document.addEventListener('visibilitychange', check);
    addEventListener('pagehide', leave);
    const timer = setInterval(check, 5_000);
    return () => {
      clearInterval(timer);
      for (const name of events) removeEventListener(name, used, true);
      document.removeEventListener('visibilitychange', check);
      removeEventListener('pagehide', leave);
    };
  }, [stage, lock]);

  function open(next: string) {
    setPane(next);
    setRevealed(null);
    setEditing(null);
    setConfirming('');
  }

  // "/" goes to the search and Escape closes the pane, unless something is being typed.
  useEffect(() => {
    if (stage !== 'open') return;
    const shortcut = (event: KeyboardEvent) => {
      const typing = event.target instanceof Element && event.target.closest('input, textarea, select');
      if (typing) return;
      if (event.key === '/') { event.preventDefault(); search.current?.focus(); }
      if (event.key === 'Escape') open('');
    };
    addEventListener('keydown', shortcut);
    return () => removeEventListener('keydown', shortcut);
  }, [stage]);

  const account = () => ({ [headerName('Account')]: listing?.account ?? '' });

  async function readEntries(data: Listing, vault: CryptoKey): Promise<Entry[]> {
    const list = await Promise.all((data.items ?? []).map(async item => ({
      id: item.id, key: item.key, modified: item.modified,
      meta: await openMeta(vault, item.key, item.meta).catch(() => null),
    })));
    return list.sort((a, b) => (a.meta?.title ?? '').localeCompare(b.meta?.title ?? '', 'pt-BR'));
  }
  async function refresh() {
    const current = generation.current;
    const data = await load();
    if (!key.current) return data;
    const list = await readEntries(data, key.current);
    if (current === generation.current) setEntries(list);
    return data;
  }

  // Notes are text items flagged as such; their contents are shown, newest first.
  useEffect(() => {
    const current = generation.current;
    let stale = false;
    const list = entries.filter(entry => entry.meta?.note).sort((a, b) => b.modified.localeCompare(a.modified));
    void Promise.all(list.map(async entry => {
      let text = noteTexts.current.get(entry.id) ?? null;
      if (text === null) {
        text = await content(entry).then(bytes => new TextDecoder().decode(bytes)).catch(() => null);
        if (text !== null && current === generation.current) noteTexts.current.set(entry.id, text);
      }
      return { id: entry.id, text };
    })).then(result => { if (!stale && current === generation.current) setNotes(result); });
    return () => { stale = true; };
  }, [entries]);

  // Another device may have written a note meanwhile.
  useEffect(() => {
    if (stage !== 'open') return;
    const back = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => {});
      // Leaving the app does not move the focus; this does, so the note being written is saved.
      else if (document.activeElement instanceof HTMLTextAreaElement && document.activeElement.closest('.arca-notes')) document.activeElement.blur();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [stage, listing?.account]);

  async function trash(id: string) {
    // Already gone (deleted or replaced on another device) counts as done.
    await request('?item=' + encodeURIComponent(id), { method: 'DELETE', headers: account() })
      .catch(error => { if (message(error) !== 'Item não encontrado na Arca.') throw error; });
  }

  /** Seals and uploads a new item, then retires the one it replaces. */
  async function store(vault: CryptoKey, meta: ItemMeta, bytes: Uint8Array, replaces: string | null) {
    const id = crypto.randomUUID();
    const sealed = await sealItem(vault, id, meta, bytes);
    await request('?key=' + id, { method: 'POST', body: sealed.body as BodyInit,
      headers: { ...account(), 'Content-Type': 'application/octet-stream', 'X-Arca-Meta': sealed.meta } });
    // The old version goes to the Drive trash only after the new one is stored.
    if (replaces) await trash(replaces);
    return id;
  }

  async function saveNote(text: string, replaces: string | null) {
    const vault = key.current;
    if (!vault) throw new Error('A Arca está trancada.');
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > copyLimit) throw new Error('A nota está longa demais. Guarde como arquivo.');
    const title = (text.trim().split('\n')[0] ?? '').slice(0, 60);
    await store(vault, { kind: 'text', title, size: bytes.length, note: true }, bytes, replaces)
      .catch(error => { setStatus(message(error)); throw error; });
    await refresh();
  }

  async function removeNote(id: string) {
    try {
      await trash(id);
      await refresh();
    } catch (error) {
      setStatus(message(error));
    }
  }

  async function run(working: string, action: (current: number) => Promise<string | void>) {
    const current = generation.current;
    setBusy(true);
    setStatus(working);
    try {
      const done = await action(current);
      if (current === generation.current) setStatus(done ?? '');
    } catch (error) {
      if (current === generation.current) setStatus(message(error));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  const field = (form: HTMLFormElement, name: string) =>
    (form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement).value;

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = field(form, 'password');
    const problem = passwordProblem(password, field(form, 'repeat'));
    if (problem) return setStatus(problem);
    form.reset();
    void run('Criando a Arca…', async current => {
      const vault = await createVault(password);
      await request('?vault', { method: 'POST', headers: account(), body: JSON.stringify(vault.header) });
      await load();
      if (current !== generation.current) return;
      key.current = vault.key;
      setRecovery(vault.recovery);
      setStage('recovery');
    });
  }

  function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const secret = field(form, 'password');
    form.reset();
    if (!secret) return setStatus('Digite a senha ou o código de recuperação.');
    void run('Abrindo…', async current => {
      const data = await load();
      if (!data.vault) { setStage(data.connected ? 'create' : 'disconnected'); return; }
      const vault = await unlockVault(data.vault, secret);
      const list = await readEntries(data, vault);
      if (current !== generation.current) return;
      // The key and the items are kept only after the animation, if nothing locked the Arca meanwhile.
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setUnlocking(true);
        setStatus('Destrancando…');
        await new Promise(done => setTimeout(done, unlockTime));
        if (current !== generation.current) return;
        setUnlocking(false);
      }
      key.current = vault;
      setEntries(list);
      setStage('open');
    });
  }

  async function storeFolder(vault: CryptoKey, title: string, parent: string, uid = crypto.randomUUID() as string, replaces: string | null = null) {
    const bytes = new TextEncoder().encode(title);
    await store(vault, { kind: 'folder', title, size: bytes.length, uid, folder: parent || undefined }, bytes, replaces);
    return uid;
  }

  /** Stores many files at once into the open folder, recreating any folders that were dropped. */
  function addFiles(list: Dropped[], title = '') {
    if (!list.length) return;
    if (busy) return setStatus('Aguarde o envio em andamento terminar.');
    const fits = list.filter(({ file }) => file.size > 0 && file.size <= maxItemBytes);
    if (!fits.length) return setStatus(list.length === 1 && !list[0]!.file.size ? 'O arquivo está vazio.' : 'Cada item pode ter até 10 MB.');
    const into = folder;
    void run('Cifrando e guardando…', async current => {
      const vault = key.current;
      if (!vault) return;
      const known = new Map<string, string>();
      for (const entry of folders.values()) known.set(folderOf(entry, folders) + '\n' + entry.meta!.title, entry.meta!.uid!);
      const jobs: { file: File; folder: string }[] = [];
      // Folders first and one at a time, so two files never create the same one twice.
      for (const { file, path } of fits) {
        let parent = into;
        for (const name of path) {
          if (current !== generation.current) return;
          let uid = known.get(parent + '\n' + name);
          if (!uid) known.set(parent + '\n' + name, uid = await storeFolder(vault, name, parent));
          parent = uid;
        }
        jobs.push({ file, folder: parent });
      }
      const queue = jobs.values();
      const failed: string[] = [];
      let done = 0;
      let last = '';
      let stopped = false;
      await Promise.all(Array.from({ length: uploadsAtOnce }, async () => {
        for (const job of queue) {
          if (stopped || current !== generation.current) return;
          try {
            const bytes = new Uint8Array(await job.file.arrayBuffer());
            const name = job.file.name;
            last = await store(vault, { kind: 'file', title: ((jobs.length === 1 && title) || name).slice(0, 120), name: name.slice(-160),
              type: job.file.type.slice(0, 100), size: bytes.length, folder: job.folder || undefined }, bytes, null);
            done += 1;
          } catch (error) {
            failed.push(job.file.name + ': ' + message(error));
            // Signing in again is needed; the remaining files would fail the same way.
            if (reconnectable.test(message(error))) stopped = true;
          }
          lastUse.current = Date.now();
          if (current === generation.current && jobs.length > 1) setStatus('Guardando ' + done + ' de ' + jobs.length + '…');
        }
      }));
      if (current !== generation.current) return;
      setPicked([]);
      const data = await refresh();
      // One file opens its details, as before.
      const saved = list.length === 1 ? data.items?.find(item => item.key === last) : undefined;
      if (current === generation.current) open(saved?.id ?? '');
      const left = list.length - fits.length;
      return [done === 1 ? 'Guardado.' : done + ' arquivos guardados.',
        left > 0 && (left === 1 ? '1 ficou de fora (vazio ou acima de 10 MB).' : left + ' ficaram de fora (vazios ou acima de 10 MB).'),
        failed.length > 0 && failed.length + ' não foram enviados. ' + failed[0]].filter(Boolean).join(' ');
    });
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = field(form, 'title').trim();
    if (adding === 'file') {
      if (!picked.length) return setStatus('Escolha um arquivo.');
      addFiles(picked.map(file => ({ file, path: [] })), title);
      form.reset();
      return;
    }
    const text = field(form, 'text');
    if (!title) return setStatus('Dê um nome ao bloco.');
    if (!text) return setStatus('Escreva o conteúdo.');
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > maxItemBytes) return setStatus('Cada item pode ter até 10 MB.');
    const into = folder;
    void run('Cifrando e guardando…', async current => {
      const vault = key.current;
      if (!vault) return;
      const sent = await store(vault, { kind: 'text', title: title.slice(0, 120), size: bytes.length, folder: into || undefined }, bytes, null);
      if (current === generation.current) form.reset();
      // The server gives the stored file its own id; the key is how it is found again.
      const saved = (await refresh()).items?.find(item => item.key === sent);
      if (current === generation.current && saved) open(saved.id);
      return 'Guardado.';
    });
  }

  function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = field(form, 'folder').trim().slice(0, 120);
    if (!title) return setStatus('Dê um nome à pasta.');
    const parent = folder;
    void run('Criando a pasta…', async current => {
      const vault = key.current;
      if (!vault) return;
      await storeFolder(vault, title, parent);
      await refresh();
      if (current === generation.current) { form.reset(); open(''); }
      return 'Pasta criada.';
    });
  }

  function renameFolder(event: FormEvent<HTMLFormElement>, entry: Entry) {
    event.preventDefault();
    const title = field(event.currentTarget, 'folder').trim().slice(0, 120);
    if (!title) return setStatus('Dê um nome à pasta.');
    void run('Renomeando…', async current => {
      const vault = key.current;
      if (!vault || !entry.meta) return;
      await storeFolder(vault, title, entry.meta.folder ?? '', entry.meta.uid, entry.id);
      await refresh();
      if (current === generation.current) open('');
      return 'Pasta renomeada.';
    });
  }

  function removeFolder(entry: Entry) {
    if (entries.some(item => item.id !== entry.id && item.meta?.folder === entry.meta?.uid)) return setStatus('Esvazie a pasta antes de apagar.');
    if (confirming !== entry.id) return setConfirming(entry.id);
    setConfirming('');
    void run('Apagando…', async current => {
      await trash(entry.id);
      await refresh();
      if (current === generation.current) { setFolder(entry.meta?.folder ?? ''); open(''); }
      return 'Pasta movida para a lixeira do Google Drive.';
    });
  }

  // Dropping or pasting anywhere on the open Arca stores the files in the current folder.
  const incoming = useRef(addFiles);
  incoming.current = addFiles;
  const inVault = useRef(true);
  inVault.current = category !== 'note' && category !== 'transfer';
  useEffect(() => {
    if (stage !== 'open') return;
    const files = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    // The transfer tab has its own drop field.
    const elsewhere = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('.arca-transfer'));
    const over = (event: DragEvent) => {
      if (!files(event) || elsewhere(event.target)) return;
      // Without this a drop would leave the page and lose the unlocked Arca.
      event.preventDefault();
      setDragging(inVault.current);
    };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setDragging(false); };
    const drop = (event: DragEvent) => {
      if (!files(event) || elsewhere(event.target) || !event.dataTransfer) return;
      event.preventDefault();
      setDragging(false);
      lastUse.current = Date.now();
      if (!inVault.current) return setStatus('Abra Itens, Blocos ou Arquivos para soltar arquivos.');
      void droppedFiles(event.dataTransfer).then(list => incoming.current(list)).catch(() => setStatus('Não foi possível ler o que foi solto.'));
    };
    const paste = (event: ClipboardEvent) => {
      if (!inVault.current || elsewhere(event.target)) return;
      const pasted = Array.from(event.clipboardData?.files ?? []);
      if (pasted.length) {
        event.preventDefault();
        const stamp = new Date().toLocaleString('pt-BR').replace(/[/:]/g, '-').replace(',', '');
        // Screenshots arrive as "image.png"; a time keeps them apart.
        incoming.current(pasted.map(file => ({ path: [], file: file.name === 'image.png' ? new File([file], 'Colado ' + stamp + '.png', { type: file.type }) : file })));
        return;
      }
      const typing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]');
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (typing || !text) return;
      event.preventDefault();
      setAdding('text');
      open('new');
      setDraft(text);
    };
    addEventListener('dragenter', over);
    addEventListener('dragover', over);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    addEventListener('paste', paste);
    return () => {
      removeEventListener('dragenter', over);
      removeEventListener('dragover', over);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
      removeEventListener('paste', paste);
      setDragging(false);
    };
  }, [stage]);
  useEffect(() => {
    const area = textField.current;
    if (!draft || !area) return;
    area.value = area.value ? area.value + '\n' + draft : draft;
    area.focus();
    setDraft('');
  }, [draft, adding, pane]);

  async function content(entry: Entry): Promise<Uint8Array> {
    const vault = key.current;
    if (!vault) throw new Error('A Arca está trancada.');
    const body = new Uint8Array(await (await request('?item=' + encodeURIComponent(entry.id), { headers: account() })).arrayBuffer());
    if (vault !== key.current) throw new Error('A Arca está trancada.');
    return openBody(vault, entry.key, body);
  }

  // Only text short enough to show is edited; anything else is just renamed.
  const editableText = (meta: ItemMeta) => meta.kind === 'text' && meta.size <= copyLimit;

  function edit(entry: Entry) {
    void run('Decifrando…', async current => {
      const text = entry.meta && editableText(entry.meta) ? new TextDecoder().decode(await content(entry)) : null;
      if (current !== generation.current) return;
      setEditing({ id: entry.id, text });
      return '';
    });
  }

  function saveEdit(event: FormEvent<HTMLFormElement>, entry: Entry) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = field(form, 'title').trim().slice(0, 120);
    const text = editing?.text == null ? null : field(form, 'text');
    const into = field(form, 'into') || undefined;
    if (!title) return setStatus('Dê um nome ao item.');
    if (text === '') return setStatus('Escreva o conteúdo.');
    if (text !== null && new TextEncoder().encode(text).length > maxItemBytes) return setStatus('Cada item pode ter até 10 MB.');
    void run('Cifrando e guardando…', async current => {
      const vault = key.current;
      if (!vault || !entry.meta) return;
      const bytes = text === null ? await content(entry) : new TextEncoder().encode(text);
      if (current !== generation.current) return;
      const sent = await store(vault, { ...entry.meta, title, size: bytes.length, folder: into }, bytes, entry.id);
      const saved = (await refresh()).items?.find(item => item.key === sent);
      if (current === generation.current) open(saved?.id ?? '');
      return 'Alterações salvas.';
    });
  }

  function copy(entry: Entry) {
    void run('Copiando…', async () => {
      const text = content(entry).then(bytes => new TextDecoder().decode(bytes));
      // Passing the pending text keeps the click's clipboard permission while the item downloads.
      if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })]);
      } else await navigator.clipboard.writeText(await text);
      setCopied(true);
      return 'Copiado. Depois de colar, limpe a área de transferência.';
    });
  }
  function clearClipboard() {
    void run('', async () => {
      await navigator.clipboard.writeText('');
      setCopied(false);
      return 'Área de transferência limpa. O histórico do sistema, se houver, guarda uma cópia à parte.';
    });
  }
  function download(entry: Entry) {
    void run('Decifrando…', async current => {
      const bytes = await content(entry);
      if (current !== generation.current) return;
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = entry.meta?.name || (entry.meta?.title ?? 'arca') + '.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      return 'Baixado. O arquivo ficou neste computador: apague-o quando terminar.';
    });
  }
  function reveal(entry: Entry) {
    if (revealed?.id === entry.id) return setRevealed(null);
    void run('Decifrando…', async current => {
      const text = new TextDecoder().decode(await content(entry));
      if (current !== generation.current) return;
      setRevealed({ id: entry.id, text });
      return '';
    });
  }
  function remove(entry: Entry) {
    if (confirming !== entry.id) return setConfirming(entry.id);
    setConfirming('');
    void run('Apagando…', async () => {
      await request('?item=' + encodeURIComponent(entry.id), { method: 'DELETE', headers: account() });
      open('');
      await refresh();
      return 'Movido para a lixeira do Google Drive.';
    });
  }
  function rekey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const current = field(form, 'current');
    const password = field(form, 'password');
    const problem = passwordProblem(password, field(form, 'repeat'));
    if (problem) return setStatus(problem);
    void run('Trocando a senha…', async () => {
      const data = await load();
      if (!data.vault) throw new Error('Cofre não encontrado.');
      const next = await changePassword(data.vault, current, password);
      await request('?vault', { method: 'PUT', headers: account(), body: JSON.stringify(next) });
      await load();
      form.reset();
      return 'Senha trocada. O código de recuperação continua o mesmo.';
    });
  }

  function renew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const secret = field(form, 'current');
    void run('Gerando um novo código…', async generationAtStart => {
      const data = await load();
      if (!data.vault) throw new Error('Cofre não encontrado.');
      const next = await renewRecovery(data.vault, secret);
      await request('?vault', { method: 'PUT', headers: account(), body: JSON.stringify(next.header) });
      await load();
      if (generationAtStart !== generation.current) return;
      setRecovery(next.recovery);
      setStage('recovery');
    });
  }

  const secretProps = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' };
  const matches = (value: string) => value.toLocaleLowerCase('pt-BR').includes(filter.toLocaleLowerCase('pt-BR'));
  const folders = folderMap(entries);
  const items = entries.filter(entry => !entry.meta?.note && !isFolder(entry));
  // Searching looks through every folder; otherwise only the open one is listed.
  const here = (entry: Entry) => filter ? matches(entry.meta?.title ?? '') : folderOf(entry, folders) === folder;
  const shown = items.filter(entry => (category === 'all' || entry.meta?.kind === category) && here(entry));
  const shownFolders = [...folders.values()].filter(here);
  const openFolder = folders.get(folder);
  const selected = items.find(entry => entry.id === pane);
  const inside = (uid: string) => entries.filter(entry => !entry.meta?.note && entry.meta?.folder === uid).length;
  const meta = selected?.meta;
  const copyable = Boolean(meta && meta.size <= copyLimit && (meta.kind === 'text' || textName.test(meta.name ?? '')));
  // By position among all items, so neighbours differ and filtering does not repaint them.
  const tone = (id: string) => tones[items.findIndex(entry => entry.id === id) % tones.length];
  const vaultView = category !== 'note' && category !== 'transfer';
  const paneOpen = vaultView && (['new', 'settings', 'folder', 'rename'].includes(pane) || Boolean(selected));
  const kind = (item: ItemMeta | null) => !item ? 'Ilegível' : item.kind === 'file' ? 'Arquivo' : 'Bloco';
  const icon = (item: ItemMeta | null) => !item ? '?' : item.kind === 'file' ? '📎' : '🔑';
  // The logo of the service the item is named after, when there is one.
  const logo = (item: ItemMeta | null) => {
    const found = item && serviceIcon(item.title);
    return found ? <span className="arca-logo" aria-hidden="true"><svg viewBox="0 0 24 24"><path fill={found.color} d={found.path} /></svg></span> : null;
  };

  return (
    <>
      <p className="arca-status" data-busy={busy} role="status" aria-live="polite">
        {status}
        {/* A new tab keeps this one, and whatever is typed in it, as it is. */}
        {reconnectable.test(status) && <a className="arca-button arca-primary arca-reconnect" href={apiPath('connect')} target="_blank" rel="noopener">Reconectar ao Drive</a>}
      </p>

      {stage === 'loading' && <p>Abrindo a Arca…</p>}
      {stage === 'offline' && <button type="button" className="arca-button" onClick={() => void start()}>Tentar novamente</button>}
      {stage === 'disconnected' && (
        <section className="arca-card">
          <h2>Conecte o Drive</h2>
          <p>A Arca usa a mesma conexão com o Google Drive do Olympus. Conecte a conta na área de trabalho e volte aqui.</p>
          <p><a className="arca-button arca-primary" href="/olympus/">Abrir o Olympus</a></p>
        </section>
      )}

      {stage === 'create' && (
        <form className="arca-card" onSubmit={create}>
          <h2>Criar a Arca</h2>
          <p>Escolha uma senha só da Arca, com pelo menos {minPassword} caracteres. Ela nunca sai deste navegador e não pode ser consultada depois.</p>
          <label>Senha da Arca<input type="password" name="password" required {...secretProps} autoComplete="new-password" /></label>
          <label>Repita a senha<input type="password" name="repeat" required {...secretProps} autoComplete="new-password" /></label>
          <button type="submit" className="arca-button arca-primary" disabled={busy}>Criar</button>
        </form>
      )}

      {stage === 'recovery' && (
        <section className="arca-card">
          <h2>Anote o código de recuperação</h2>
          <p>Ele abre a Arca se você esquecer a senha e aparece <strong>somente agora</strong>. Guarde em papel ou num pendrive, fora da Arca e fora deste computador.</p>
          <code className="arca-recovery">{recovery}</code>
          <button type="button" className="arca-button arca-primary" onClick={() => { setRecovery(''); setStage('open'); void run('', async () => { await refresh(); }); }}>Já anotei, abrir a Arca</button>
        </section>
      )}

      {stage === 'locked' && (
        <form className="arca-card" onSubmit={unlock}>
          <h2>Arca trancada</h2>
          <Padlock3D open={unlocking} />
          <label>Senha ou código de recuperação<input type="password" name="password" required {...secretProps} /></label>
          <button type="submit" className="arca-button arca-primary" disabled={busy}>Destrancar</button>
          <p className="arca-note">Se o navegador oferecer salvar a senha, recuse.</p>
        </form>
      )}

      {stage === 'open' && (
        <>
          <div className="arca-bar">
            <label className="arca-search">Procurar<input ref={search} type="search" value={filter} placeholder="Nome do item ( / )" onChange={event => setFilter(event.target.value)} {...secretProps} /></label>
            {vaultView && <button type="button" className="arca-button arca-primary" aria-pressed={pane === 'new'} onClick={() => open('new')}>+ Novo</button>}
            {vaultView && <button type="button" className="arca-button" aria-pressed={pane === 'folder'} onClick={() => open('folder')}>+ Pasta</button>}
            {vaultView && <button type="button" className="arca-button" aria-pressed={pane === 'settings'} onClick={() => open('settings')}>Ajustes</button>}
            {copied && <button type="button" className="arca-button" onClick={clearClipboard}>Limpar área de transferência</button>}
            <button type="button" className="arca-button" onClick={() => {
              if (copied) { void navigator.clipboard.writeText('').catch(() => {}); setCopied(false); }
              lock('Arca trancada.');
            }}>Trancar</button>
          </div>

          <div className="arca-tabs arca-categories" role="group" aria-label="Categorias">
            {categories.map(([value, label]) => <button key={value} type="button" className="arca-button" aria-pressed={category === value}
              onClick={() => { setCategory(value); if (selected) open(''); }}>{label}</button>)}
          </div>

          {/* Hidden rather than removed, so a note being written is never thrown away. */}
          <div hidden={category !== 'note'}>
            <Notes notes={notes.filter(note => matches(note.text ?? ''))} save={saveNote} remove={removeNote} />
          </div>

          {/* Stays mounted so that changing tabs does not stop an upload. */}
          <div hidden={category !== 'transfer'}>
            <Transfer account={listing?.account ?? ''} filter={filter} active={category === 'transfer'} size={size}
              keepAwake={() => { lastUse.current = Date.now(); }} />
          </div>

          {vaultView && !filter && openFolder && (
            <nav className="arca-trail" aria-label="Pasta atual">
              <button type="button" className="arca-button" onClick={() => { setFolder(''); open(''); }}>Arca</button>
              {trail(folder, folders).map(entry => (
                <button key={entry.id} type="button" className="arca-button" aria-current={entry.meta!.uid === folder}
                  onClick={() => { setFolder(entry.meta!.uid!); open(''); }}>{entry.meta!.title}</button>
              ))}
              <span className="arca-actions">
                <button type="button" className="arca-button" aria-pressed={pane === 'rename'} onClick={() => open('rename')}>Renomear pasta</button>
                <button type="button" className="arca-button arca-danger" disabled={busy} onClick={() => removeFolder(openFolder)}>
                  {confirming === openFolder.id ? 'Confirmar exclusão' : 'Apagar pasta'}
                </button>
              </span>
            </nav>
          )}

          {dragging && <div className="arca-overlay" aria-hidden="true"><p>Solte para guardar em <strong>{openFolder?.meta?.title ?? 'Arca'}</strong></p></div>}

          <div className="arca-split" hidden={!vaultView} data-pane={paneOpen}>
            <ul className="arca-list">
              {shownFolders.map(entry => (
                <li key={entry.id}>
                  <button type="button" className="arca-row arca-folder" onClick={() => { setFolder(entry.meta!.uid!); setFilter(''); open(''); }}>
                    <span aria-hidden="true">📁</span>
                    <span className="arca-item">
                      <strong>{entry.meta!.title}</strong>
                      <small>Pasta · {inside(entry.meta!.uid!)} {inside(entry.meta!.uid!) === 1 ? 'item' : 'itens'}</small>
                    </span>
                  </button>
                </li>
              ))}
              {shown.map(entry => (
                <li key={entry.id}>
                  <button type="button" className="arca-row" style={{ background: tone(entry.id) }} aria-current={pane === entry.id} onClick={() => open(entry.id)}>
                    {logo(entry.meta) ?? <span aria-hidden="true">{icon(entry.meta)}</span>}
                    <span className="arca-item">
                      <strong>{entry.meta?.title ?? 'Item que não pôde ser decifrado'}</strong>
                      {entry.meta && <small>{kind(entry.meta)} · {size(entry.meta.size)}{filter && folderOf(entry, folders) && ' · ' + folderPath(folderOf(entry, folders), folders)}</small>}
                    </span>
                  </button>
                </li>
              ))}
              {!shown.length && !shownFolders.length && <li className="arca-empty">{filter ? 'Nada com esse nome.' : 'Nada guardado aqui ainda. Toque em + Novo, arraste arquivos ou cole com Ctrl+V.'}</li>}
            </ul>

            <div className="arca-pane" ref={paneRef}>
              {paneOpen && <button type="button" className="arca-button arca-back" onClick={() => open('')}>× Fechar</button>}

              {selected && (editing?.id === selected.id && meta ? (
                <form key={selected.id} className="arca-card arca-edit" onSubmit={event => saveEdit(event, selected)} aria-label={'Editar ' + meta.title}>
                  <label>Nome<input type="text" name="title" defaultValue={meta.title} maxLength={120} {...secretProps} /></label>
                  {editing.text !== null && <label>Conteúdo<textarea name="text" rows={8} defaultValue={editing.text} {...secretProps} /></label>}
                  <label>Pasta<select name="into" defaultValue={folderOf(selected, folders)}>
                    <option value="">Arca (raiz)</option>
                    {[...folders.keys()].map(uid => <option key={uid} value={uid}>{folderPath(uid, folders)}</option>)}
                  </select></label>
                  <div className="arca-actions">
                    <button type="submit" className="arca-button arca-primary" disabled={busy}>Salvar</button>
                    <button type="button" className="arca-button" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
                  </div>
                </form>
              ) : (
                <section key={selected.id} className="arca-card arca-detail" style={{ borderTopColor: tone(selected.id) }} aria-label="Detalhes do item">
                  {logo(selected.meta)}
                  <h2>{meta?.title ?? 'Item que não pôde ser decifrado'}</h2>
                  <p className="arca-note">{kind(selected.meta)}{meta && ' · ' + size(meta.size)}{meta?.name && ' · ' + meta.name}</p>
                  {copyable && <pre className="arca-secret" aria-label="Conteúdo">{revealed?.id === selected.id ? revealed.text : '••••••••••••'}</pre>}
                  <div className="arca-actions">
                    {copyable && <button type="button" className="arca-button arca-primary" disabled={busy} onClick={() => copy(selected)}>Copiar</button>}
                    {copyable && <button type="button" className="arca-button" disabled={busy} aria-pressed={revealed?.id === selected.id} onClick={() => reveal(selected)}>{revealed?.id === selected.id ? 'Ocultar' : 'Mostrar'}</button>}
                    {meta && <button type="button" className="arca-button" disabled={busy} onClick={() => edit(selected)}>Editar</button>}
                    {meta && <button type="button" className="arca-button" disabled={busy} onClick={() => download(selected)}>Baixar</button>}
                  </div>
                  <details className="arca-more">
                    <summary>Mais opções</summary>
                    <button type="button" className="arca-button arca-danger" disabled={busy} onClick={() => remove(selected)}>
                      {confirming === selected.id ? 'Confirmar exclusão' : 'Apagar'}
                    </button>
                  </details>
                </section>
              ))}

              {pane === 'folder' && (
                <form className="arca-card" onSubmit={createFolder}>
                  <h2>Nova pasta</h2>
                  <label>Nome da pasta<input type="text" name="folder" maxLength={120} autoFocus {...secretProps} /></label>
                  <button type="submit" className="arca-button arca-primary" disabled={busy}>Criar pasta</button>
                </form>
              )}

              {pane === 'rename' && openFolder && (
                <form key={openFolder.id} className="arca-card" onSubmit={event => renameFolder(event, openFolder)}>
                  <h2>Renomear pasta</h2>
                  <label>Nome da pasta<input type="text" name="folder" maxLength={120} defaultValue={openFolder.meta!.title} {...secretProps} /></label>
                  <button type="submit" className="arca-button arca-primary" disabled={busy}>Salvar</button>
                </form>
              )}

              {/* Kept mounted so that looking at another item does not lose what was typed. */}
              <form className="arca-card" onSubmit={add} hidden={pane !== 'new'}>
                <h2>Novo item</h2>
                <div className="arca-tabs" role="group" aria-label="Tipo de item">
                  <button type="button" className="arca-button" aria-pressed={adding === 'text'} onClick={() => { setAdding('text'); setPicked([]); }}>Bloco de texto</button>
                  <button type="button" className="arca-button" aria-pressed={adding === 'file'} onClick={() => setAdding('file')}>Arquivos</button>
                </div>
                <label>{adding === 'file' ? 'Nome (opcional, para um arquivo só)' : 'Nome'}<input type="text" name="title" maxLength={120} disabled={adding === 'file' && picked.length > 1} {...secretProps} /></label>
                {adding === 'text'
                  ? <label key="text">Conteúdo<textarea ref={textField} name="text" rows={4} {...secretProps} /></label>
                  : <label key="file" className="arca-drop" data-over={dragging}>
                      Escolha vários arquivos, arraste arquivos ou pastas para a página, ou cole com Ctrl+V (até 10 MB cada)
                      <input type="file" name="file" multiple onChange={event => setPicked(Array.from(event.target.files ?? []))} />
                      {picked.length > 0 && <small role="status" data-large={picked.some(file => file.size > maxItemBytes)}>
                        {picked.length === 1 ? picked[0]!.name + ' · ' + size(picked[0]!.size) : picked.length + ' arquivos · ' + size(picked.reduce((sum, file) => sum + file.size, 0))}
                        {picked.some(file => file.size > maxItemBytes) && ' · o que passa de 10 MB fica de fora'}
                      </small>}
                    </label>}
                <button type="submit" className="arca-button arca-primary" disabled={busy}>Guardar na Arca</button>
              </form>

              {pane === 'settings' && (
                <>
                  <details className="arca-card">
                    <summary>Trocar a senha</summary>
                    <form onSubmit={rekey}>
                      <label>Senha atual ou código de recuperação<input type="password" name="current" required {...secretProps} /></label>
                      <label>Nova senha<input type="password" name="password" required {...secretProps} autoComplete="new-password" /></label>
                      <label>Repita a nova senha<input type="password" name="repeat" required {...secretProps} autoComplete="new-password" /></label>
                      <button type="submit" className="arca-button" disabled={busy}>Trocar</button>
                    </form>
                  </details>

                  <details className="arca-card">
                    <summary>Gerar novo código de recuperação</summary>
                    <p>Use se não anotou o código ou acha que alguém o viu. O anterior deixa de valer.</p>
                    <form onSubmit={renew}>
                      <label>Senha da Arca<input type="password" name="current" required {...secretProps} /></label>
                      <button type="submit" className="arca-button" disabled={busy}>Gerar código</button>
                    </form>
                  </details>
                </>
              )}
            </div>
          </div>
        </>
      )}

      <p className="arca-note">Em computador emprestado, use uma janela anônima e, ao terminar, <a href="/cdn-cgi/access/logout">saia do Olympus</a>. Um programa espião ou uma extensão nesse computador ainda poderia ver o que você digita ou copia.</p>
    </>
  );
}
