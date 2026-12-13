import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { fromGpt, type Receipt } from './automatic';
import { receiveClaude } from './provider-api';
import { openAssetSink } from './drive';

type Receiver = Awaited<ReturnType<typeof openAssetSink>>;
type Subscribe = (receive: Receiver, error: (error: unknown) => void) => () => void;

function Catalog({ fetcher, preview, subscribe }: { fetcher: typeof fetch; preview: boolean; subscribe?: Subscribe }) {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [message, setMessage] = useState('');
  const [ready, setReady] = useState(false);
  const receiver = useRef<Receiver | null>(null);
  const example = new File(['Conteúdo sintético'], 'referencia-de-cena.md', { type: 'text/markdown' });

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const error = (problem: unknown) => {
      if (active) setMessage(problem instanceof Error ? problem.message : 'O envio ficou pendente.');
    };
    void openAssetSink(fetcher, preview, receipt => {
      if (active) setReceipts(values => [receipt, ...values.filter(value => value.id !== receipt.id)]);
    }).then(next => {
      if (!active) return;
      receiver.current = next;
      setReady(true);
      unsubscribe = subscribe?.(next, error);
    }).catch(error);
    return () => { active = false; unsubscribe?.(); receiver.current = null; };
  }, [fetcher, preview, subscribe]);

  async function simulate(provider: 'gpt' | 'claude') {
    setMessage('');
    try {
      const receive = receiver.current;
      if (!receive) return;
      let result;
      if (provider === 'gpt') {
        const event = fromGpt({ library_file_id: 'example-gpt', name: example.name, size_bytes: example.size, model_generated: true, kind: 'file', surface: 'library' });
        result = await receive(event, async () => example, 'Projeto Órbita');
      } else {
        const outcomes = await receiveClaude({ role: 'assistant', content: [{
          type: 'bash_code_execution_tool_result', content: {
            type: 'bash_code_execution_result', return_code: 0,
            content: [{ type: 'bash_code_execution_output', file_id: 'example-claude' }],
          },
        }] }, {
          async metadata(id) { return { id, filename: example.name, size_bytes: example.size, downloadable: true }; },
          async read() { return example; },
        }, receive, 'Projeto Atlas');
        const outcome = outcomes[0]?.result;
        if (outcome?.status === 'rejected') throw outcome.reason;
        result = outcome?.value;
      }
      if (result?.state === 'sent') setMessage('Arquivo registrado em Assets. Repetir o evento mantém o mesmo recibo.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'O envio ficou pendente.');
    }
  }

  return <main>
    <header>
      <p className="eyebrow">RHEA</p>
      <h1>Assets</h1>
      <p>Arquivos gerados por assistentes entram direto em uma pasta do Drive.</p>
      <p>Destino · Horologiarius RHEA / Assets / projeto</p>
      {preview && <p className="preview">Prévia local · Os eventos e envios são simulados.</p>}
    </header>
    {preview && <div className="actions">
      <button type="button" disabled={!ready} onClick={() => void simulate('gpt')}>Simular arquivo do GPT</button>
      <button type="button" disabled={!ready} onClick={() => void simulate('claude')}>Simular arquivo do Claude</button>
    </div>}
    <p role="status">{message}</p>
    {receipts.length > 0 && <section aria-labelledby="activity">
      <h2 id="activity">Arquivos recebidos</h2>
      <ul className="jobs">{receipts.map(row => <li key={row.id}>
        <strong>{row.name}</strong>
        <span>{row.provider === 'gpt' ? 'GPT' : 'Claude'} · {row.project ?? 'Sem projeto'} · {row.category} · {row.state === 'sent' ? 'Enviado' : 'Pendente'}</span>
        {!preview && row.remoteId && <a href={'https://drive.google.com/open?id=' + encodeURIComponent(row.remoteId)}>Abrir no Drive</a>}
      </li>)}</ul>
    </section>}
  </main>;
}

export function mountCatalog(target: HTMLElement, options: { fetcher: typeof fetch; preview: boolean; subscribe?: Subscribe }) {
  const root = createRoot(target);
  root.render(<Catalog {...options} />);
  return () => root.unmount();
}
