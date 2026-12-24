import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { shaftStatus, updateShaft, type ShaftProgress, type ShaftStatus } from './shaft-index.mjs';

const recentCheck = 15 * 60_000;
const duplicateUrl = '/olympus/iris/acervo?acao=duplicatas#gd-illustration-duplicates';
const numbers = new Intl.NumberFormat('pt-BR');
const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function describeIndex(status: ShaftStatus | null) {
  if (!status) return 'Consultando o índice neste aparelho…';
  if (status.resume) {
    return 'Leitura pausada. Faltam ' + numbers.format(status.resume) +
      (status.resume === 1 ? ' imagem.' : ' imagens.');
  }
  if (!status.total) return status.checkedAt ? 'Nenhuma imagem disponível no índice.' : 'A pasta Illusts ainda não foi lida.';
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
        const paused = await shaftStatus();
        setStatus(paused);
        setMessage(paused.resume ? 'O progresso foi guardado neste aparelho.' : 'Leitura pausada.');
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

  // Leaving this page stops the read, so the pages used to organize the files open in another tab meanwhile.
  React.useEffect(() => {
    if (!running) return;
    const keepReading = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[href^="/olympus/iris/acervo"], a[href^="/olympus/gdrive"]');
      if (!link) return;
      const { target, rel } = link;
      link.target = '_blank';
      link.rel = 'noopener';
      setTimeout(() => { link.target = target; link.rel = rel; });
    };
    document.addEventListener('click', keepReading, true);
    return () => document.removeEventListener('click', keepReading, true);
  }, [running]);

  const label = running ? 'Pausar leitura' : status?.resume ? 'Retomar atualização' : 'Atualizar acervo';
  const phase = running ? 'running' : status?.resume ? 'paused' : 'ready';
  const indexed = progress?.phase === 'index' ? progress : null;
  const resume = !running && status?.resume ? status.resume : 0;
  return (
    <section className="iris-shaft iris-shaft-tools iris-support" aria-labelledby="iris-shaft-title" data-state={phase}>
      <h2 id="iris-shaft-title">Pasta Illusts</h2>
      <p className="iris-support-subtitle">Compare as coleções do acervo</p>
      <p className="meta muted" id="iris-shaft-scope">
        O índice de <strong>Illusts</strong>, com todas as coleções, ajuda a Íris a reconhecer personagens.
        No acervo, compare as coleções de Illusts para revisar duplicatas.
      </p>
      <div className="iris-actions iris-shaft-actions">
        <button type="button" className={running ? "iris-primary iris-shaft-pause" : "iris-primary"} aria-describedby="iris-shaft-scope"
          disabled={!status && !running}
          onClick={() => running ? operation.current?.abort() : void refresh()}>
          {label}
        </button>
        <a className="editorial-action" href={duplicateUrl}>Verificar imagens duplicadas</a>
      </div>
      {(running || (resume > 0 && indexed)) && (
        <div className="iris-shaft-progress">
          <progress aria-label="Leitura do acervo" max={indexed?.total ?? 1} value={indexed?.done} />
          {indexed && <span aria-hidden="true">{numbers.format(indexed.done)} / {numbers.format(indexed.total)}</span>}
        </div>
      )}
      <p className="meta" role="status" aria-live="polite" aria-atomic="true" id="iris-shaft-status">
        {running ? describeProgress(progress) : [message, describeIndex(status)].filter(Boolean).join(' ')}
      </p>
      {running && <p className="meta muted">Para organizar as pastas agora, abra o acervo: ele abre em outra aba e a leitura continua nesta.</p>}
      {needsDrive && <a className="editorial-action" href="/olympus/gdrive">Conectar o Drive</a>}
    </section>
  );
}

const container = document.getElementById('iris-shaft-actions');
if (container) createRoot(container).render(<ShaftActions />);
