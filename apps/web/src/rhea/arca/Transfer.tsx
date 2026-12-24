import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPath, headerName } from '../host.mjs';

// Quick hand-off between devices: plain Drive files in the workspace, not part of the vault.
const folderName = 'Transferências';
export const maxTransfer = 100 * 1024 ** 2;
const attempts = 3;

interface DriveFile { id: string; name: string; mimeType: string; size: number | null }
interface Props {
  account: string;
  filter: string;
  active: boolean;
  size: (bytes: number) => string;
  // Keeps the vault's idle lock away while a file is still going up.
  keepAwake: () => void;
}

export default function Transfer({ account, filter, active, size, keepAwake }: Props) {
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirming, setConfirming] = useState('');
  const folder = useRef('');
  const abort = useRef(new AbortController());
  const sending = useRef(false);

  const call = useCallback(async (action: string, init: RequestInit = {}) => {
    const response = await fetch(apiPath(action), { credentials: 'same-origin', redirect: 'manual', signal: abort.current.signal, ...init,
      headers: { [headerName('Account')]: account, ...init.headers } });
    if (response.type === 'opaqueredirect') throw new Error('A sessão do Olympus expirou. Recarregue a página.');
    const value = await response.json().catch(() => null) as any;
    if (!response.ok || !value) throw new Error(value?.error ?? 'O Drive não concluiu a operação.');
    return value;
  }, [account]);
  const post = useCallback((action: string, body: unknown, headers: Record<string, string> = {}) =>
    call(action, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } }), [call]);

  const find = useCallback(async () => {
    const { folderId } = await post('bootstrap', {});
    const query = new URLSearchParams({ id: folderId, q: folderName, kind: 'folder' });
    const found = (await call('files?' + query)).files.find((file: DriveFile) => file.name === folderName);
    folder.current = found?.id ?? (await post('folder', { parent: folderId, name: folderName })).file.id;
  }, [call, post]);

  const refresh = useCallback(async () => {
    if (!folder.current) await find();
    const query = new URLSearchParams({ id: folder.current, sort: 'createdTime', kind: 'file' });
    setFiles((await call('files?' + query)).files);
  }, [call, find]);

  const fail = (error: unknown) => {
    if (!abort.current.signal.aborted) setMessage(error instanceof Error ? error.message : 'A operação não foi concluída.');
  };

  useEffect(() => {
    abort.current = new AbortController();
    return () => abort.current.abort();
  }, []);
  // Looked at again each time the tab is opened: another device may have sent something.
  useEffect(() => { if (active) void refresh().catch(fail); }, [active, refresh]);

  async function upload(file: File) {
    if (sending.current) return;
    if (!file.size) return setMessage('O arquivo está vazio.');
    if (file.size > maxTransfer) return setMessage('Cada arquivo pode ter até 100 MB.');
    sending.current = true;
    setMessage('Enviando ' + file.name + '…');
    setProgress(0);
    const timer = setInterval(keepAwake, 30_000);
    try {
      if (!folder.current) await find();
      const { reservation } = await post('reserve', { parent: folder.current, name: file.name, size: file.size, mimeType: file.type });
      const opened = await post('start', { keepBoth: true }, { [headerName('Reservation')]: reservation });
      let done = Boolean(opened.file);
      let offset = 0;
      let failures = 0;
      while (!done) {
        const end = Math.min(offset + opened.chunkSize, file.size);
        try {
          const result = await call('chunk', { method: 'PUT', body: file.slice(offset, end),
            headers: { [headerName('Upload')]: opened.ticket, 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + file.size } });
          done = Boolean(result.file);
          offset = done ? file.size : result.offset;
          failures = 0;
        } catch (error) {
          abort.current.signal.throwIfAborted();
          if (++failures >= attempts) throw error;
          // Ask the Drive how much arrived and carry on from there.
          const probe = await call('chunk', { method: 'PUT', headers: { [headerName('Upload')]: opened.ticket, 'Content-Range': 'bytes */' + file.size } });
          done = Boolean(probe.file);
          offset = done ? file.size : probe.offset;
        }
        setProgress(Math.round(offset / file.size * 100));
        keepAwake();
      }
      setMessage(file.name + ' enviado. Abra a Arca no outro aparelho para baixar.');
      await refresh();
    } catch (error) {
      fail(error);
    } finally {
      clearInterval(timer);
      sending.current = false;
      setProgress(null);
    }
  }

  async function remove(file: DriveFile) {
    if (confirming !== file.id) return setConfirming(file.id);
    setConfirming('');
    try {
      await post('trash', { id: file.id, confirmed: true });
      setMessage(file.name + ' foi para a lixeira do Google Drive.');
      await refresh();
    } catch (error) {
      fail(error);
    }
  }

  const shown = files?.filter(file => file.name.toLocaleLowerCase('pt-BR').includes(filter.toLocaleLowerCase('pt-BR')));
  return (
    <section className="arca-transfer" aria-label="Transferir entre aparelhos">
      <p className="arca-note"><strong>Sem criptografia.</strong> Os arquivos vão para a pasta Olympus/{folderName} do seu Drive, como qualquer arquivo. Para senhas e chaves, use os blocos.</p>
      <label className="arca-drop" data-over={dragging}
        onDragOver={event => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) void upload(file);
        }}>
        Arraste um arquivo para cá ou escolha (até 100 MB)
        <input type="file" disabled={progress !== null} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }} />
      </label>
      {progress !== null && <progress max={100} value={progress} aria-label="Progresso do envio" />}
      <p className="arca-note" role="status">{message}</p>
      <ul className="arca-list">
        {shown?.map(file => (
          <li key={file.id}>
            <div className="arca-item"><strong>{file.name}</strong>{file.size !== null && <small>{size(file.size)}</small>}</div>
            <div className="arca-actions">
              <a className="arca-button arca-primary" href={apiPath('download') + '?id=' + encodeURIComponent(file.id)} download={file.name}>Baixar</a>
              <button type="button" className="arca-button arca-danger" onClick={() => void remove(file)}
                aria-label={(confirming === file.id ? 'Confirmar exclusão de ' : 'Apagar ') + file.name}>
                {confirming === file.id ? 'Confirmar' : 'Apagar'}
              </button>
            </div>
          </li>
        ))}
        {shown && !shown.length && <li className="arca-empty">{filter ? 'Nada com esse nome.' : 'Nada para transferir.'}</li>}
      </ul>
    </section>
  );
}
