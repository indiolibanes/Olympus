import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { apiPath, headerName } from '../host.mjs';
import {
  changePassword, createVault, maxItemBytes, minPassword, openBody, openMeta, passwordProblem, renewRecovery, sealItem, unlockVault,
  type VaultHeader, type ItemMeta,
} from './crypto.mjs';
import Padlock3D from './Padlock3D';
import Notes, { type Note } from './Notes';

const idleLimit = 10 * 60_000;
// Length of the unlock animation in arca.css.
const unlockTime = 1_800;
// Small text files (keys, notes) can be copied as well as downloaded.
const textName = /\.(txt|md|key|pem|pub|asc|json|env|ini|conf|yaml|yml|csv|log)$/i;
const copyLimit = 200_000;

interface StoredItem { id: string; key: string; meta: string; modified: string }
interface Listing { connected: boolean; account?: string; name?: string; vault?: VaultHeader | null; items?: StoredItem[] }
interface Entry { id: string; key: string; meta: ItemMeta | null; modified: string }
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
  const [picked, setPicked] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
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
    noteTexts.current.clear();
    setRecovery('');
    setFilter('');
    setPicked(null);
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
    if (!key.current) return;
    const list = await readEntries(data, key.current);
    if (current === generation.current) setEntries(list);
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

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = field(form, 'title').trim();
    const file = adding === 'file' ? (form.elements.namedItem('file') as HTMLInputElement).files?.[0] : undefined;
    const text = adding === 'text' ? field(form, 'text') : '';
    if (adding === 'file' && !file) return setStatus('Escolha um arquivo.');
    if (adding === 'text' && !title) return setStatus('Dê um nome ao bloco.');
    if (adding === 'text' && !text) return setStatus('Escreva o conteúdo.');
    const length = file ? file.size : new TextEncoder().encode(text).length;
    if (length < 1) return setStatus('O arquivo está vazio.');
    if (length > maxItemBytes) return setStatus('Cada item pode ter até 10 MB.');
    void run('Cifrando e guardando…', async current => {
      const vault = key.current;
      if (!vault) return;
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : new TextEncoder().encode(text);
      const meta: ItemMeta = file
        ? { kind: 'file', title: (title || file.name).slice(0, 120), name: file.name.slice(-160), type: file.type.slice(0, 100), size: length }
        : { kind: 'text', title: title.slice(0, 120), size: length };
      if (current !== generation.current) return;
      await store(vault, meta, bytes, null);
      if (current === generation.current) { form.reset(); setPicked(null); }
      await refresh();
      return 'Guardado.';
    });
  }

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
    if (!title) return setStatus('Dê um nome ao item.');
    if (text === '') return setStatus('Escreva o conteúdo.');
    if (text !== null && new TextEncoder().encode(text).length > maxItemBytes) return setStatus('Cada item pode ter até 10 MB.');
    void run('Cifrando e guardando…', async current => {
      const vault = key.current;
      if (!vault || !entry.meta) return;
      const bytes = text === null ? await content(entry) : new TextEncoder().encode(text);
      if (current !== generation.current) return;
      await store(vault, { ...entry.meta, title, size: bytes.length }, bytes, entry.id);
      setEditing(null);
      await refresh();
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
  function remove(entry: Entry) {
    if (confirming !== entry.id) return setConfirming(entry.id);
    setConfirming('');
    void run('Apagando…', async () => {
      await request('?item=' + encodeURIComponent(entry.id), { method: 'DELETE', headers: account() });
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
  const shown = entries.filter(entry => !entry.meta?.note && (entry.meta?.title ?? '').toLocaleLowerCase('pt-BR').includes(filter.toLocaleLowerCase('pt-BR')));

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
            <label className="arca-search">Procurar<input type="search" value={filter} onChange={event => setFilter(event.target.value)} {...secretProps} /></label>
            {copied && <button type="button" className="arca-button" onClick={clearClipboard}>Limpar área de transferência</button>}
            <button type="button" className="arca-button" onClick={() => {
              if (copied) { void navigator.clipboard.writeText('').catch(() => {}); setCopied(false); }
              lock('Arca trancada.');
            }}>Trancar</button>
          </div>

          <Notes notes={notes.filter(note => (note.text ?? '').toLocaleLowerCase('pt-BR').includes(filter.toLocaleLowerCase('pt-BR')))}
            save={saveNote} remove={removeNote} />

          <ul className="arca-list">
            {shown.map(entry => {
              const meta = entry.meta;
              const copyable = meta && meta.size <= copyLimit && (meta.kind === 'text' || textName.test(meta.name ?? ''));
              if (meta && editing?.id === entry.id) return (
                <li key={entry.id}>
                  <form className="arca-edit" onSubmit={event => saveEdit(event, entry)} aria-label={'Editar ' + meta.title}>
                    <label>Nome<input type="text" name="title" defaultValue={meta.title} maxLength={120} {...secretProps} /></label>
                    {editing.text !== null && <label>Conteúdo<textarea name="text" rows={6} defaultValue={editing.text} {...secretProps} /></label>}
                    <div className="arca-actions">
                      <button type="submit" className="arca-button arca-primary" disabled={busy}>Salvar</button>
                      <button type="button" className="arca-button" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
                    </div>
                  </form>
                </li>
              );
              return (
                <li key={entry.id}>
                  <div className="arca-item">
                    <strong>{meta?.title ?? 'Item que não pôde ser decifrado'}</strong>
                    {meta && <small>{meta.kind === 'file' ? 'Arquivo · ' + meta.name : 'Bloco'} · {size(meta.size)}</small>}
                  </div>
                  <div className="arca-actions">
                    {copyable && <button type="button" className="arca-button arca-primary" disabled={busy} onClick={() => copy(entry)} aria-label={'Copiar ' + meta.title}>Copiar</button>}
                    {meta && <button type="button" className="arca-button" disabled={busy} onClick={() => download(entry)} aria-label={'Baixar ' + meta.title}>Baixar</button>}
                    {meta && <button type="button" className="arca-button" disabled={busy} onClick={() => edit(entry)} aria-label={'Editar ' + meta.title}>Editar</button>}
                    <button type="button" className="arca-button arca-danger" disabled={busy} onClick={() => remove(entry)}
                      aria-label={(confirming === entry.id ? 'Confirmar exclusão de ' : 'Apagar ') + (meta?.title ?? 'item')}>
                      {confirming === entry.id ? 'Confirmar' : 'Apagar'}
                    </button>
                  </div>
                </li>
              );
            })}
            {!shown.length && <li className="arca-empty">{entries.some(entry => !entry.meta?.note) ? 'Nada com esse nome.' : 'Nenhum bloco ou arquivo guardado.'}</li>}
          </ul>

          <form className="arca-card" onSubmit={add}>
            <h2>Guardar</h2>
            <div className="arca-tabs" role="group" aria-label="Tipo de item">
              <button type="button" className="arca-button" aria-pressed={adding === 'text'} onClick={() => { setAdding('text'); setPicked(null); }}>Bloco de texto</button>
              <button type="button" className="arca-button" aria-pressed={adding === 'file'} onClick={() => setAdding('file')}>Arquivo</button>
            </div>
            <label>{adding === 'file' ? 'Nome (opcional)' : 'Nome'}<input type="text" name="title" maxLength={120} {...secretProps} /></label>
            {adding === 'text'
              ? <label key="text">Conteúdo<textarea name="text" rows={4} {...secretProps} /></label>
              : <label key="file" className="arca-drop" data-over={dragging}
                  onDragOver={event => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={event => {
                    event.preventDefault();
                    setDragging(false);
                    const input = event.currentTarget.querySelector('input');
                    if (!input || !event.dataTransfer.files.length) return;
                    input.files = event.dataTransfer.files;
                    setPicked(input.files[0] ?? null);
                  }}>
                  Arraste um arquivo para cá ou escolha (até 10 MB)
                  <input type="file" name="file" onChange={event => setPicked(event.target.files?.[0] ?? null)} />
                  {picked && <small role="status" data-large={picked.size > maxItemBytes}>
                    {picked.name} · {size(picked.size)}{picked.size > maxItemBytes && ' · passa do limite de 10 MB'}
                  </small>}
                </label>}
            <button type="submit" className="arca-button arca-primary" disabled={busy}>Guardar na Arca</button>
          </form>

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

      <p className="arca-note">Em computador emprestado, use uma janela anônima e, ao terminar, <a href="/cdn-cgi/access/logout">saia do Olympus</a>. Um programa espião ou uma extensão nesse computador ainda poderia ver o que você digita ou copia.</p>
    </>
  );
}
