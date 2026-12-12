import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { shaftStatus, updateShaft, type ShaftProgress, type ShaftStatus } from './shaft-index.mjs';

const recentCheck = 15 * 60_000;
const duplicateUrl = '/rhea/gdrive?acao=duplicatas#gd-illustration-duplicates';
const numbers = new Intl.NumberFormat('pt-BR');
const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function describeIndex(status: ShaftStatus | null) {
  if (!status) return 'Consultando o índice neste aparelho…';
  if (status.resume) {
    return 'Leitura pausada. Faltam ' + numbers.format(status.resume) +
      (status.resume === 1 ? ' imagem.' : ' imagens.');
  }
  if (!status.total) return status.checkedAt ? 'Nenhuma imagem disponível no índice.' : 'A pasta Shaft ainda não foi lida.';
  const count = numbers.format(status.total) + (status.total === 1 ? ' imagem indexada.' : ' imagens indexadas.');
  const searchable = numbers.format(status.labelled) + ' com nomes de personagens.';
  const waiting = status.pending
    ? numbers.format(status.pending) + (status.pending === 1 ? ' aguarda etiquetas do Pixiv.' : ' aguardam etiquetas do Pixiv.')
    : '';
  return [count, searchable, waiting, status.checkedAt ? 'Última leitura em ' + dates.format(status.checkedAt) + '.' : '']
    .filter(Boolean).join(' ');
}

function describeProgress(step: ShaftProgress | null) {
  if (step?.phase === 'list') return 'Procurando novidades em ' + step.folder + '…';
  if (step?.phase === 'index') {
    const text = step.mode === 'resume' ? 'Retomando a leitura. Imagem ' : 'Lendo imagem ';
    return text + numbers.format(step.done + 1) + ' de ' + numbers.format(step.total) + '…';
  }
  if (step?.phase === 'done') return 'Salvando o índice…';
  return 'Conectando ao Drive…';
}

function ShaftActions() {
  const operation = React.useRef<AbortController | null>(null);
  const [status, setStatus] = React.useState<ShaftStatus | null>(null);
  const [progress, setProgress] = React.useState<ShaftProgress | null>(null);
  const [running, setRunning] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [needsDrive, setNeedsDrive] = React.useState(false);

  const refresh = React.useCallback(async () => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setRunning(true);
    setMessage('');
    setNeedsDrive(false);
    setProgress(null);
    try {
      const result = await updateShaft({ signal: controller.signal, onProgress: setProgress });
      setStatus(result);
      const resultText = result.read ? numbers.format(result.read) +
        (result.read === 1 ? ' imagem lida agora.' : ' imagens lidas agora.') : 'Nenhuma ilustração nova.';
      setMessage(resultText + (result.pixivPaused ? ' O Pixiv pediu uma pausa. A leitura continua na próxima atualização.' : ''));
    } catch (error) {
      if (controller.signal.aborted) {
        setStatus(await shaftStatus());
        setMessage('Leitura pausada. O progresso foi guardado neste aparelho.');
      } else {
        setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar o acervo.');
        setNeedsDrive(error instanceof Error && 'code' in error && error.code === 'connect');
      }
    } finally {
      operation.current = null;
      setRunning(false);
    }
  }, []);

  React.useEffect(() => {
    let mounted = true;
    const pause = () => operation.current?.abort();
    window.addEventListener('pagehide', pause);
    void shaftStatus().then(saved => {
      if (!mounted) return;
      setStatus(saved);
      if (saved.resume || !saved.checkedAt || Date.now() - saved.checkedAt > recentCheck) void refresh();
    });
    return () => {
      mounted = false;
      window.removeEventListener('pagehide', pause);
      pause();
    };
  }, [refresh]);

  const label = running ? 'Pausar leitura' : status?.resume ? 'Retomar atualização' : 'Atualizar acervo';
  const phase = running ? 'running' : status?.resume ? 'paused' : 'ready';
  return (
    <section className="iris-shaft iris-shaft-tools" aria-labelledby="iris-shaft-title" data-state={phase}>
      <h2 id="iris-shaft-title">Acervo Shaft</h2>
      <p className="meta muted" id="iris-shaft-scope">
        Atualize o índice das imagens que já estão no Drive ou compare as coleções de Illusts no Meu Drive.
      </p>
      <div className="iris-actions iris-shaft-actions">
        <button type="button" className="iris-primary" aria-describedby="iris-shaft-scope"
          disabled={!status && !running}
          onClick={() => running ? operation.current?.abort() : void refresh()}>
          {label}
        </button>
        <a className="editorial-action" href={duplicateUrl}>Verificar imagens duplicadas</a>
      </div>
      {running && (
        <progress aria-label="Leitura da Shaft" max={progress?.phase === 'index' ? progress.total : 1}
          value={progress?.phase === 'index' ? progress.done : undefined} />
      )}
      <p className="meta" role="status" aria-live="polite" aria-atomic="true" id="iris-shaft-status">
        {running ? describeProgress(progress) : [message, describeIndex(status)].filter(Boolean).join(' ')}
      </p>
      {needsDrive && <a className="editorial-action" href="/rhea/gdrive">Conectar o Drive</a>}
    </section>
  );
}

const container = document.getElementById('iris-shaft-actions');
if (container) createRoot(container).render(<ShaftActions />);
