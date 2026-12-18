import type { ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { DriveAction } from './DriveAction';

interface TransferView {
  packDisabled: boolean;
  drive: Omit<ComponentProps<typeof DriveAction>, 'onSave'>;
  pause: { visible: boolean; label: string };
  progress: { hidden: boolean; label: string; value?: number; max?: number };
  status: { message: string; state: 'working' | 'success' | 'partial' | 'paused' | 'error' | null };
}

interface TransferActions {
  prepare: () => void;
  save: () => void;
  pause: () => void;
}

export function mountActiveTransfer(container: HTMLElement, actions: TransferActions) {
  const root = createRoot(container);
  return ({ packDisabled, drive, pause, progress, status }: TransferView) => {
    flushSync(() => root.render(
      <>
        <div className="iris-actions iris-footer">
          <button type="button" className="iris-primary" id="iris-pack" disabled={packDisabled}
            onClick={actions.prepare}>Preparar ZIP</button>
          <div className="iris-actions" id="iris-drive-action">
            <DriveAction {...drive} onSave={actions.save} />
          </div>
          <button type="button" className="editorial-action" id="iris-pack-cancel" hidden={!pause.visible}
            onClick={actions.pause}>{pause.label}</button>
        </div>
        <progress id="iris-progress" aria-label={progress.label} hidden={progress.hidden}
          value={progress.value} max={progress.max} />
        <p id="iris-pack-status" className="meta iris-transfer-status" role="status" aria-atomic="true"
          data-state={status.state}>{status.message}</p>
      </>
    ));
  };
}
