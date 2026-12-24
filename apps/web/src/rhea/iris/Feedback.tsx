export interface Stage {
  step: 'check' | 'read' | 'send' | 'zip';
  done: number;
  total: number;
  drive: boolean;
  folder?: string;
}

const order = { check: 0, read: 1, send: 2, zip: 2 };
const captions = { check: 'novidades conferidas', read: 'originais baixados', send: 'salvos no Drive', zip: 'originais no ZIP' };

// One sentence per line, so a result can be scanned instead of read as a paragraph.
export function Lines({ text }: { text: string }) {
  return text.split(/(?<=[.!?])\s+/).filter(Boolean).map((line, index) => <span key={index}>{line} </span>);
}

// The visual summary of a running batch. The status sentence next to it is what assistive technology reads.
export function StageView({ stage }: { stage: Stage | null }) {
  if (!stage) return null;
  const labels = ['Conferir', 'Baixar originais', stage.drive ? 'Enviar ao Drive' : 'Montar ZIP'];
  const current = order[stage.step];
  return (
    <div className="iris-stage" data-step={stage.step} aria-hidden="true">
      <ol className="iris-steps">
        {labels.map((label, index) => (
          <li key={label} data-state={index < current ? 'done' : index === current ? 'current' : 'next'}>{label}</li>
        ))}
      </ol>
      <p className="iris-count">
        <strong>{stage.done}</strong><span>de {stage.total}</span><em>{captions[stage.step]}</em>
      </p>
      <progress value={stage.done} max={Math.max(1, stage.total)} />
      {stage.folder && <p className="iris-folder">{stage.folder}</p>}
    </div>
  );
}
