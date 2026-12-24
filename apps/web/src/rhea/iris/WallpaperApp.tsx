import { useRef, useState, type FormEvent } from 'react';
import { clampCount, parseRequest, workTag } from './wallpaper-request.mjs';
import { safeName } from './archive.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { apiPath } from '../host.mjs';
import './wallpapers.css';

type Device = 'phone' | 'tablet';
type Image = { token: string; page: string; name: string; artist: string; preview: string | null; width: number; height: number; favorite: boolean };
type Character = { tag: string; name: string; favorite: boolean };
type Choice = { device: Device; character: string; image: Image };
const folders: Record<Device, string> = { phone: 'Celular', tablet: 'Tablet' };

async function api(body: object, signal: AbortSignal) {
  const response = await fetch(apiPath('iris'), { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'A Íris não respondeu.');
  return response;
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const initial = () => {
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  return { work: workTag(query.get('obra')), phone: clampCount(query.get('celular'), 15), tablet: clampCount(query.get('tablet'), 15),
    characters: query.get('personagens') ?? '' };
};

export default function WallpaperApp() {
  const [wanted, setWanted] = useState(initial);
  const [sentence, setSentence] = useState('');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const run = useRef<AbortController | null>(null);

  async function work(task: (signal: AbortSignal) => Promise<void>) {
    run.current?.abort();
    const controller = new AbortController();
    run.current = controller;
    setBusy(true);
    try { await task(controller.signal); }
    catch (error) { if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : 'Não foi possível concluir.'); }
    finally { if (run.current === controller) setBusy(false); }
  }

  const choose = (event: FormEvent) => {
    event.preventDefault();
    const request = sentence.trim() ? { ...wanted, ...parseRequest(sentence) } : wanted;
    setWanted(request);
    void work(async signal => {
      setChoices([]);
      setStatus('Lendo seus favoritos…');
      const data = await (await api({ mode: 'wallpaper-characters', work: request.work }, signal)).json();
      const named = request.characters.split(',').map(plain).filter(Boolean);
      const list: Character[] = named.length
        ? named.map(name => data.characters.find((item: Character) => plain(item.name).includes(name))).filter(Boolean)
        : data.characters;
      const found: Choice[] = [];
      const need = { phone: request.phone, tablet: request.tablet };
      for (const character of list) {
        if (!need.phone && !need.tablet) break;
        setStatus(`Escolhendo ${character.name}…`);
        const images = await (await api({ mode: 'wallpaper-images', tag: character.tag }, signal)).json();
        for (const device of ['phone', 'tablet'] as Device[]) {
          if (need[device] && images[device]) {
            need[device] -= 1;
            found.push({ device, character: character.name, image: images[device] });
          }
        }
        setChoices([...found]);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      const missing = (need.phone ? `${need.phone} de celular ` : '') + (need.tablet ? `${need.tablet} de tablet` : '');
      setStatus(`${found.length} imagens escolhidas.` + (missing ? ` Faltaram ${missing.trim()}: não há mais personagens com imagem nesse formato.` : '') +
        (data.personal ? '' : ' Sem conta do Danbooru conectada: a ordem é por popularidade.'));
    });
  };

  const download = () => void work(async signal => {
    const files: { name: string; blob: Blob; crc: number }[] = [];
    const sources: string[] = [];
    const failed: string[] = [];
    for (const [index, { device, character, image }] of choices.entries()) {
      setStatus(`Baixando ${index + 1} de ${choices.length}: ${character}…`);
      try {
        const blob = await (await api({ mode: 'file', token: image.token }, signal)).blob();
        const name = `${folders[device]}/${safeName(character, 40)} - ${safeName(image.name, 100)}`;
        files.push({ name, blob, crc: await blobCrc(blob, signal) });
        sources.push(`${name}\n  ${image.page}${image.artist ? `\n  Artista: ${image.artist}` : ''}`);
      } catch (error) {
        signal.throwIfAborted();
        failed.push(`${character} (${error instanceof Error ? error.message : 'falhou'})`);
      }
    }
    if (!files.length) throw new Error(`Nenhuma imagem foi baixada. ${failed[0] ?? ''}`);
    const list = new Blob([sources.join('\n\n') + '\n'], { type: 'text/plain' });
    files.push({ name: 'origens.txt', blob: list, crc: await blobCrc(list, signal) });
    const url = URL.createObjectURL(storedZip(files, Date.now()));
    const link = document.createElement('a');
    link.href = url;
    link.download = `Wallpapers ${wanted.work.replace(/[^a-z0-9]+/g, ' ').trim()}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus(`ZIP pronto com ${files.length - 1} imagens.` + (failed.length ? ` Não baixaram: ${failed.join('; ')}` : ''));
  });

  return (
    <div className="wall">
      <form className="wall-form prism-surface" onSubmit={choose}>
        <label>Peça como quiser
          <textarea rows={3} value={sentence} onChange={event => setSentence(event.target.value)}
            placeholder="Escolha 15 wallpapers das minhas favoritas de Wuthering Waves para o celular e 15 para o tablet" />
        </label>
        <div className="wall-counts">
          <label>Celular<input type="number" min={0} max={30} value={wanted.phone} onChange={event => setWanted({ ...wanted, phone: clampCount(event.target.value) })} /></label>
          <label>Tablet<input type="number" min={0} max={30} value={wanted.tablet} onChange={event => setWanted({ ...wanted, tablet: clampCount(event.target.value) })} /></label>
        </div>
        <label>Só estas personagens (opcional, separadas por vírgula)
          <input value={wanted.characters} onChange={event => setWanted({ ...wanted, characters: event.target.value })} />
        </label>
        <div className="wall-actions">
          <button type="submit" disabled={busy}>Escolher</button>
          {choices.length > 0 && <button type="button" onClick={download} disabled={busy}>Baixar ZIP</button>}
          {busy && <button type="button" onClick={() => { run.current?.abort(); setBusy(false); setStatus('Cancelado.'); }}>Cancelar</button>}
        </div>
      </form>
      <p role="status">{status}</p>
      {(['phone', 'tablet'] as Device[]).map(device => choices.some(item => item.device === device) && (
        <section key={device}>
          <h2>{folders[device]}</h2>
          <ul className="wall-grid">
            {choices.filter(item => item.device === device).map(({ character, image }) => (
              <li key={image.page} data-device={device}>
                <a href={image.page} target="_blank" rel="noreferrer">
                  {image.preview && <img src={image.preview} alt={character} loading="lazy" referrerPolicy="no-referrer" />}
                </a>
                <span>{character}{image.favorite ? ' ★' : ''}</span>
                <button type="button" disabled={busy} onClick={() => setChoices(all => all.filter(item => item.image !== image || item.device !== device))}>Tirar</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="wall-note">Só imagens de classificação livre. ★ marca uma imagem que já está nos seus favoritos.</p>
    </div>
  );
}
