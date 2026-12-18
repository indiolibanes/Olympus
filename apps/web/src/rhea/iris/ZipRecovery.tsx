import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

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
      flushSync(() => root.render(
        <>
          <p id="iris-resume-status" className="meta" role="status">{view.status}</p>
          <p id="iris-resume-live" className="meta" aria-live="off">{view.progress}</p>
          <p id="iris-diagnosis" className="meta" role="status" hidden={view.diagnosis === undefined}>{view.diagnosis}</p>
          <div className="iris-actions iris-recovery-actions">
            <button ref={bindResumeButton} type="button" id="iris-resume-zip" className="iris-primary iris-resume-cta"
              hidden={!view.showResume} disabled={view.resumeDisabled} onClick={actions.resume}>
              {view.resumeLabel}
            </button>
            <button type="button" id="iris-resume-pause" className="editorial-action" hidden={!view.showPause}
              onClick={actions.pause}>Pausar retomada</button>
            <button type="button" id="iris-diagnose" className="editorial-action iris-diagnose-cta"
              aria-controls="iris-diagnosis" hidden={!view.hasJob} disabled={view.diagnosisDisabled}
              onClick={actions.diagnose}>Verificar lote guardado</button>
          </div>
          <button type="button" id="iris-discard-zip" className="iris-discard" hidden={!view.hasJob}
            disabled={view.discardDisabled} onClick={actions.discard}>{view.discardLabel}</button>
        </>
      ));
    },
    focusResume() {
      resumeButton?.focus();
    },
  };
}
