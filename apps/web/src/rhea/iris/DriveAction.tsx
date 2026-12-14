import { createRoot } from 'react-dom/client';

type DriveActionProps = {
  available: boolean;
  disabled: boolean;
  saving: boolean;
  onSave: () => void;
};

export function mountDriveAction(container: HTMLElement) {
  const root = createRoot(container);
  return ({ available, disabled, saving, onSave }: DriveActionProps) => {
    root.render(available ? (
      <button id="iris-save-drive" type="button" className="editorial-action iris-drive-cta" disabled={disabled} aria-describedby="iris-pack-status" onClick={onSave}>
        {saving ? 'Salvando no Drive…' : 'Salvar na pasta do artista'}
      </button>
    ) : null);
  };
}
