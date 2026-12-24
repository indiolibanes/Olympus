import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface Note { id: string; text: string | null }
interface Props {
  notes: Note[];
  // Stores the text as a new item and retires the one it replaces.
  save: (text: string, replaces: string | null) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** One field that saves itself when the focus leaves it, or with Ctrl+Enter. */
function Editor({ initial, label, onSave }: { initial: string; label: string; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState(initial);
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState(false);
  const running = useRef(false);

  async function commit() {
    if (running.current || !text.trim() || text === initial) return;
    running.current = true;
    setSaving(true);
    setFailed('');
    try {
      await onSave(text);
      // The new-note field is emptied; an edited card is replaced by the saved one.
      if (!initial) setText('');
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'A nota não foi salva.');
    } finally {
      running.current = false;
      setSaving(false);
    }
  }
  const keys = (event: KeyboardEvent) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void commit(); };

  return (
    <>
      <textarea aria-label={label} placeholder={initial ? '' : 'Escreva uma nota…'} rows={initial ? 5 : 2} value={text} readOnly={saving}
        onChange={event => setText(event.target.value)} onBlur={() => void commit()} onKeyDown={keys}
        autoComplete="off" spellCheck={false} />
      {saving && <small role="status">Salvando…</small>}
      {failed && <small role="alert">{failed} O texto continua aqui.</small>}
    </>
  );
}

export default function Notes({ notes, save, remove }: Props) {
  const [confirming, setConfirming] = useState('');
  useEffect(() => { setConfirming(''); }, [notes]);
  return (
    <section className="arca-notes" aria-label="Notas rápidas">
      <h2>Notas rápidas</h2>
      <Editor initial="" label="Nova nota" onSave={text => save(text, null)} />
      <ul>
        {notes.map((note, index) => (
          <li key={note.id}>
            {note.text === null ? <p>Nota que não pôde ser aberta.</p>
              : <Editor initial={note.text} label={'Nota ' + (index + 1)} onSave={text => save(text, note.id)} />}
            <button type="button" className="arca-button arca-danger"
              aria-label={(confirming === note.id ? 'Confirmar exclusão da nota ' : 'Apagar nota ') + (index + 1)}
              onClick={() => confirming === note.id ? void remove(note.id) : setConfirming(note.id)}>
              {confirming === note.id ? 'Confirmar' : 'Apagar'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
