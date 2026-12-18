import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';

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

  function render() {
    flushSync(() => root.render(
      <>
        {createPortal(
          <button type="button" id="iris-following-cancel" className="editorial-action" hidden={!controls.running}
            onClick={actions.pause}>Pausar envio</button>,
          pauseSlot
        )}
        <button ref={bindSend} type="button" id="iris-following-export" className="editorial-action"
          hidden={!controls.visible} disabled={controls.disabled} onClick={actions.send}>
          {controls.resumable ? 'Retomar envio das novidades' : 'Baixar todas no Drive'}
        </button>
        <p id="iris-following-export-status" className="meta iris-transfer-status" role="status"
          aria-atomic="true" data-state={status.state}>{status.message}</p>
      </>
    ));
  }

  return {
    show(next: ExportControls) {
      controls = next;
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
