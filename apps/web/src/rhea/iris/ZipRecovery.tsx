import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Lines, StageView, type Stage } from './Feedback';

interface RecoveryView {
  status: string;
  progress: string;
  diagnosis: string | undefined;
  hasJob: boolean;
  running: boolean;
  showResume: boolean;
  resumeLabel: string;
  resumeDisabled: boolean;
  showPause: boolean;
  diagnosisDisabled: boolean;
  discardLabel: string;
  discardDisabled: boolean;
  tone: 'saved' | 'running' | 'paused' | 'attention';
  note: string;
  stats: { value: string; label: string; tone?: 'drive' | 'warn' }[];
  stage: Stage | null;
}

interface RecoveryActions {
  resume: () => void;
  pause: () => void;
  diagnose: () => void;
  discard: () => void;
}

export function mountZipRecovery(section: HTMLElement, actions: RecoveryActions) {
  const root = createRoot(section);
  let resumeButton: HTMLButtonElement | null = null;
  const bindResumeButton = (button: HTMLButtonElement | null) => { resumeButton = button; };

  return {
    render(view: RecoveryView) {
      section.hidden = !view.hasJob && !view.status;
      section.dataset.running = String(view.running);
      section.dataset.tone = view.tone;
      flushSync(() => root.render(
        <>
          {view.hasJob && <p className="iris-recovery-title" aria-hidden="true">
            {{ saved: 'Lote guardado', running: 'Retomando o lote', paused: 'Lote pausado',
              attention: 'Precisa de atenção' }[view.tone]}
          </p>}
          {view.hasJob && !view.stage && view.note && <p className="iris-note" aria-hidden="true">
            <Lines text={view.note} />
          </p>}
          {view.hasJob && !view.stage && <ul className="iris-stats" aria-hidden="true">
            {view.stats.map(stat => <li key={stat.label} data-tone={stat.tone}>
              <strong>{stat.value}</strong><span>{stat.label}</span>
            </li>)}
          </ul>}
          <StageView stage={view.stage} />
          <p id="iris-resume-status" className={view.hasJob ? 'iris-sr-only' : 'meta'} role="status">{view.status}</p>
          <p id="iris-resume-live" className={view.stage ? 'iris-sr-only' : 'meta'} aria-live="off">{view.progress}</p>
          <p id="iris-diagnosis" className="meta iris-lines" role="status" hidden={view.diagnosis === undefined}>
            <Lines text={view.diagnosis ?? ''} />
          </p>
          <div className="iris-actions iris-recovery-actions">
            <button ref={bindResumeButton} type="button" id="iris-resume-zip" className="editorial-action iris-resume-cta" data-tone="drive" data-icon="resume"
              hidden={!view.showResume} disabled={view.resumeDisabled} onClick={actions.resume}>
              {view.resumeLabel}
            </button>
            <button type="button" id="iris-resume-pause" className="editorial-action" data-tone="warn" data-icon="pause" hidden={!view.showPause}
              onClick={actions.pause}>Pausar retomada</button>
            <button type="button" id="iris-diagnose" className="editorial-action iris-diagnose-cta" data-icon="check"
              aria-controls="iris-diagnosis" hidden={!view.hasJob} disabled={view.diagnosisDisabled}
              onClick={actions.diagnose}>Verificar lote guardado</button>
          </div>
          <button type="button" id="iris-discard-zip" className="editorial-action iris-discard"
            data-tone="danger" data-icon="trash" hidden={!view.hasJob}
            disabled={view.discardDisabled} onClick={actions.discard}>{view.discardLabel}</button>
        </>
      ));
    },
    focusResume() {
      resumeButton?.focus();
    },
  };
}
