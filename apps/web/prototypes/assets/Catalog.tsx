import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { category, groups, type Group, type Selection } from './catalog';
import { driveStatus, openCatalog, type Job, type Session } from './drive';

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const size = (bytes: number) => bytes > 1024 ** 2 ? number.format(bytes / 1024 ** 2) + ' MiB' :
  number.format(bytes / 1024) + ' KiB';
const states: Record<string, string> = {
  waiting: 'Na fila', uploading: 'Enviando', confirming: 'Conferindo', synced: 'Enviado',
  paused: 'Pausado', failed: 'Falhou', conflict: 'Nome em conflito', login: 'Reconecte o Drive',
  offline: 'Sem rede', cancelled: 'Cancelado',
};

function Catalog({ fetcher, preview }: { fetcher: typeof fetch; preview: boolean }) {
  const [project, setProject] = useState('');
  const [context, setContext] = useState('');
  const [selection, setSelection] = useState<Selection[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [review, setReview] = useState(false);
  const controller = useRef<ReturnType<typeof openCatalog> | null>(null);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const displayedSession = useRef<Session | null>(null);

  useEffect(() => {
    const catalog = openCatalog(fetcher, list => { if (live) setJobs([...list]); }, preview);
    controller.current = catalog;
    let live = true;
    let request = 0;
    refresh.current = async () => {
      const version = ++request;
      let value: Session | null;
      try { value = await driveStatus(fetcher); }
      catch {
        if (live && version === request) {
          setSession(null);
          await catalog.setSession(null);
          setNotice('Não foi possível verificar a conexão com o Drive.');
        }
        return;
      }
      if (!live || version !== request) return;
      const previous = displayedSession.current;
      if (previous && (previous.owner !== value?.owner || previous.account !== value?.account)) {
        setSelection([]);
        setProject('');
        setContext('');
        setReview(false);
      }
      displayedSession.current = value;
      setSession(value);
      await catalog.setSession(value);
    };
    const sync = () => { if (!document.hidden) void refresh.current(); };
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener('online', sync);
    window.addEventListener('rhea-drive-changed', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      live = false;
      window.removeEventListener('focus', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('rhea-drive-changed', sync);
      document.removeEventListener('visibilitychange', sync);
      void catalog.dispose();
    };
  }, [fetcher, preview]);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.currentTarget.files ?? []).map(file => ({
      file, id: crypto.randomUUID(), group: category(file.name), note: '',
    }));
    setSelection(current => [...current, ...chosen]);
    event.currentTarget.value = '';
  }
  function update(id: string, patch: Partial<Pick<Selection, 'group' | 'note'>>) {
    setSelection(current => current.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!review) { setReview(true); return; }
    if (!session || !controller.current || sending) return;
    setSending(true);
    setNotice('');
    try {
      await controller.current.send(project.trim(), context, selection);
      setSelection([]);
      setReview(false);
      setNotice(preview ? 'Lote encaminhado para a fila simulada.' : 'Lote encaminhado para a fila de envios.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'O envio não foi iniciado.');
    } finally {
      setSending(false);
    }
  }
  return (
    <main>
      <header>
        <p className="eyebrow">RHEA</p>
        <h1>Acervo de assets</h1>
        <p>Identifique seus arquivos por projeto e envie cada lote com um índice para o Drive.</p>
        {preview && <p className="preview">Prévia local · Os envios são simulados.</p>}
        {!preview && !session && <button onClick={() => void refresh.current()}>Verificar conexão com o Drive</button>}
      </header>
      {(session || preview) && <form onSubmit={event => void send(event)}>
        <fieldset disabled={review || sending}>
          <label>Projeto <input required maxLength={160} value={project} onChange={event => setProject(event.target.value)} placeholder="Ex. Sophia" /></label>
          <label>Contexto do lote <textarea rows={2} maxLength={1200} value={context} onChange={event => setContext(event.target.value)} placeholder="Ex. Voo do Studio · modelos, referências e versões" /></label>
          <label className="picker">Selecionar arquivos <input type="file" multiple onChange={pick} /></label>
        </fieldset>
        {selection.length > 0 && <section aria-labelledby="selected">
          <h2 id="selected">{selection.length} arquivo(s) · {size(selection.reduce((total, row) => total + row.file.size, 0))}</h2>
          {selection.map(({ id, file, group, note }) => (
            <fieldset key={id} className="asset" disabled={review || sending}>
              <legend>{file.name}</legend>
              <label>Categoria
                <select value={group} onChange={event => update(id, { group: event.target.value as Group })}>
                  {groups.map(option => <option key={option}>{option}</option>)}
                </select>
              </label>
              <label>Nota <input maxLength={500} value={note} onChange={event => update(id, { note: event.target.value })} placeholder="Para que serve este arquivo?" /></label>
              <button type="button" onClick={() => setSelection(current => current.filter(row => row.id !== id))}>Remover</button>
            </fieldset>
          ))}
        </section>}
        {review && <div className="review">
          <p>Destino no Drive · Horologiarius RHEA / Acervo de assets / {project.trim()} / lote datado</p>
          <p>O lote leva os nomes originais, as categorias e um índice JSON com as suas notas.</p>
          {!preview && <p>Para lotes grandes, mantenha a página aberta durante o envio. O navegador só preserva até 48 MiB por arquivo e 128 MiB no total.</p>}
          <button type="button" onClick={() => setReview(false)} disabled={sending}>Voltar à seleção</button>
        </div>}
        <button className="primary" disabled={!selection.length || !project.trim() || sending || (review && !session)}>
          {sending ? 'Preparando lote…' : review ? 'Confirmar envio' : 'Revisar lote'}
        </button>
      </form>}
      <p role="status">{notice}</p>
      {jobs.length > 0 && <section aria-labelledby="queue">
        <h2 id="queue">Fila de envios</h2>
        <ul className="jobs">
          {jobs.map(job => <li key={job.id}>
            <strong>{job.path || job.name}</strong>
            <span>{states[job.state] ?? job.state}{job.error ? ' · ' + job.error : ''}</span>
            {job.size > 0 && job.state === 'uploading' && <progress value={job.offset} max={job.size} aria-label={'Progresso de ' + job.name} />}
            {['failed', 'conflict', 'login', 'offline'].includes(job.state) && (job.data || job.folder) &&
              <button type="button" onClick={() => void refresh.current().then(() => controller.current?.retry(job))}>Tentar novamente</button>}
            {!['uploading', 'confirming', 'synced', 'cancelled'].includes(job.state) &&
              <button type="button" onClick={() => void controller.current?.cancel(job)}>Cancelar</button>}
            {!preview && job.remote?.id && job.state === 'synced' &&
              <a href={'https://drive.google.com/open?id=' + encodeURIComponent(job.remote.id)}>Abrir no Drive</a>}
          </li>)}
        </ul>
      </section>}
    </main>
  );
}

// The production host can supply same-origin fetch after the Drive stage.
export function mountCatalog(target: HTMLElement, options: { fetcher: typeof fetch; preview: boolean }) {
  const root = createRoot(target);
  root.render(<Catalog {...options} />);
  return () => root.unmount();
}
