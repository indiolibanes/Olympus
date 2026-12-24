import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { Lines, StageView, type Stage } from './Feedback';

interface ExportControls {
  visible: boolean;
  disabled: boolean;
  resumable: boolean;
  running: boolean;
}

type ExportState = 'working' | 'success' | 'partial' | 'paused' | 'error';

export function mountFollowedTransfer(container: HTMLElement, pauseSlot: HTMLElement, actions: {
  send: () => void;
  pause: () => void;
}) {
  const root = createRoot(container);
  let sendButton: HTMLButtonElement | null = null;
  const bindSend = (element: HTMLButtonElement | null) => { sendButton = element; };
  let controls: ExportControls = { visible: false, disabled: true, resumable: false, running: false };
  let status: { message: string; state: ExportState | null } = { message: '', state: null };

  let stage: Stage | null = null;

  function render() {
    flushSync(() => root.render(
      <>
        {createPortal(
          <button type="button" id="iris-following-cancel" className="editorial-action" data-tone="warn"
            data-icon="pause" hidden={!controls.running}
            onClick={actions.pause}>Pausar envio</button>,
          pauseSlot
        )}
        <button ref={bindSend} type="button" id="iris-following-export" className="editorial-action"
          data-tone="drive" data-icon="drive"
          hidden={!controls.visible} disabled={controls.disabled} onClick={actions.send}>
          {controls.resumable ? 'Retomar envio das novidades' : 'Baixar todas no Drive'}
        </button>
        <StageView stage={stage} />
        <p id="iris-following-export-status"
          className={'meta iris-transfer-status' + (stage ? ' iris-sr-only' : '')} role="status"
          aria-atomic="true" data-state={status.state}><Lines text={status.message} /></p>
      </>
    ));
  }

  return {
    show(next: ExportControls) {
      controls = next;
      render();
    },
    stage(next: Stage | null) {
      if (next === stage) return;
      stage = next;
      render();
    },
    report(message: string, state: ExportState) {
      status = { message, state };
      render();
    },
    focus() {
      sendButton?.focus();
    },
  };
}
