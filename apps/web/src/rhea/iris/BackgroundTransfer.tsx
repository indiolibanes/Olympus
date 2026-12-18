import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

interface BackgroundFeedback {
  active: boolean;
  cancelDisabled: boolean;
  message: string;
  previous: string | null;
}

export function mountBackgroundTransfer(container: HTMLElement, onCancel: () => void) {
  const root = createRoot(container);
  let details: HTMLDetailsElement | null = null;
  const bindDetails = (element: HTMLDetailsElement | null) => { details = element; };

  return ({ active, cancelDisabled, message, previous }: BackgroundFeedback) => {
    flushSync(() => root.render(
      <>
        <details ref={bindDetails} id="iris-last-transfer" hidden={previous === null}>
          <summary>Último lote em segundo plano</summary>
          <p className="meta">{previous}</p>
        </details>
        <p id="iris-background-status" className="meta iris-transfer-status" role="status" aria-atomic="true"
          hidden={!active}>{message}</p>
        <button id="iris-background-cancel" type="button" className="editorial-action"
          hidden={!active} disabled={cancelDisabled} onClick={onCancel}>Interromper envio ao Drive</button>
      </>
    ));
    if (previous === null && details) details.open = false;
  };
}
