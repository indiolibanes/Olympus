type DriveActionProps = {
  available: boolean;
  disabled: boolean;
  saving: boolean;
  onSave: () => void;
};

export function DriveAction({ available, disabled, saving, onSave }: DriveActionProps) {
  return available ? (
    <button id="iris-save-drive" type="button" className="editorial-action iris-drive-cta" data-tone="drive" data-icon="drive" disabled={disabled} aria-describedby="iris-pack-status" onClick={onSave}>
      {saving ? 'Salvando no Drive…' : 'Salvar na pasta do artista'}
    </button>
  ) : null;
}
