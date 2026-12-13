import { createRoot } from 'react-dom/client';

type DriveActionProps = {
  available: boolean;
  disabled: boolean;
  onSave: () => void;
};

export function mountDriveAction(container: HTMLElement) {
  const root = createRoot(container);
  return ({ available, disabled, onSave }: DriveActionProps) => {
    root.render(available ? (
      <button id="iris-save-drive" type="button" className="editorial-action" disabled={disabled} onClick={onSave}>
        Salvar na pasta do artista
      </button>
    ) : null);
  };
}
