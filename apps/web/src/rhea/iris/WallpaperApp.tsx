import { useRef, useState, type FormEvent } from 'react';
import { clampCount, parseRequest, workTag } from './wallpaper-request.mjs';
import { safeName } from './archive.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { apiPath } from '../host.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { findIllustrationLibrary } from '../gdrive/illustration-library.mjs';
import { shaftLabelled, walk } from './shaft-index.mjs';
import { candidates, characterOrder, danbooruId, fits, isAdult } from './wallpapers.mjs';
import './wallpapers.css';

type Device = 'phone' | 'tablet';
type Image = { id: string; name: string; folder: string; width: number; height: number; favorite: boolean; pixiv: string | null };
type Character = { tag: string; name: string; favorite: boolean; total: number };
type Choice = { device: Device; character: string; image: Image; others: Image[]; preview: string };
const folders: Record<Device, string> = { phone: 'Celular', tablet: 'Tablet' };

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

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

  const drive = useRef(driveClient());
  const previews = useRef<string[]>([]);

  // The first candidate Pixiv does not mark as adult; the rest stay as alternatives.
  async function firstSafe(list: Image[], signal: AbortSignal) {
    for (const [index, image] of list.entries()) {
      if (image.pixiv) {
        const result = await drive.current.pixiv(image.pixiv, [], signal).catch(() => null);
        await pause(1100);
        signal.throwIfAborted();
        if (isAdult(result?.tags)) continue;
      }
      const preview = URL.createObjectURL(await drive.current.image(image.id, false, signal));
      previews.current.push(preview);
      return { image, others: list.slice(index + 1), preview };
    }
    return null;
  }

  const choose = (event: FormEvent) => {
    event.preventDefault();
    const request = sentence.trim() ? { ...wanted, ...parseRequest(sentence) } : wanted;
    setWanted(request);
    void work(async signal => {
      setChoices([]);
      previews.current.splice(0).forEach(URL.revokeObjectURL);
      const client = drive.current;
      setStatus('Abrindo o Drive…');
      const session = await client.session(signal);
      if (!session.connected) throw new Error('Conecte o Drive completo em Meu Drive e tente de novo.');
      const library = await findIllustrationLibrary(client, signal);
      if (!library) throw new Error('A pasta Illusts não foi encontrada no Drive.');
      const files: Image[] = await walk(client, [{ id: library.root.id, name: library.root.name }], new Map(), signal,
        (folder: string, found: number) => setStatus(`Lendo ${folder}… ${found} imagens`),
        (file: Image, folder: string) => ({ id: file.id, name: file.name, width: file.width, height: file.height, folder }));
      setStatus('Conferindo seus favoritos…');
      const data = await (await api({ mode: 'wallpaper-characters', work: request.work }, signal)).json();
      const named = request.characters.split(',').map(plain).filter(Boolean);
      const known: Character[] = named.length
        ? data.characters.filter((item: Character) => named.some(name => plain(item.name).includes(name)))
        : data.characters;
      const ids = [...new Set(files.filter(file => file.width && (fits.phone(file) || fits.tablet(file)))
        .map(file => danbooruId(file.name)).filter(Boolean))] as string[];
      const posts = new Map<string, object>();
      for (let start = 0; start < ids.length; start += 100) {
        setStatus(`Lendo as etiquetas do Danbooru… ${start} de ${ids.length}`);
        const page = await (await api({ mode: 'wallpaper-posts', ids: ids.slice(start, start + 100) }, signal)).json();
        for (const post of page.posts) posts.set(String(post.id), post);
        await pause(1000);
      }
      const { groups, unnamed } = candidates(files, known, { entries: await shaftLabelled(), posts, liked: new Set(data.liked) });
      const found: Choice[] = [];
      const need = { phone: request.phone, tablet: request.tablet };
      for (const character of characterOrder(known, groups) as Character[]) {
        for (const device of ['phone', 'tablet'] as Device[]) {
          const list: Image[] | undefined = groups[device].get(character.name);
          if (!need[device] || !list) continue;
          setStatus(`Escolhendo ${character.name}…`);
          const chosen = await firstSafe(list, signal);
          if (!chosen) continue;
          need[device] -= 1;
          found.push({ device, character: character.name, ...chosen });
          setChoices([...found]);
        }
      }
      const missing = [need.phone && `${need.phone} de celular`, need.tablet && `${need.tablet} de tablet`].filter(Boolean).join(' e ');
      setStatus(`${found.length} imagens escolhidas entre ${files.length} do Drive.` +
        (missing ? ` Faltaram ${missing}.` : '') +
        (unnamed ? ` ${unnamed} imagens no formato certo ficaram de fora por não ter uma única personagem reconhecível ou não ser livre.` : ''));
    });
  };

  const swap = (choice: Choice) => void work(async signal => {
    const next = await firstSafe([...choice.others, choice.image], signal);
    if (next) setChoices(all => all.map(item => item === choice ? { ...choice, ...next } : item));
  });

  const download = () => void work(async signal => {
    const files: { name: string; blob: Blob; crc: number }[] = [];
    const sources: string[] = [];
    const failed: string[] = [];
    for (const [index, { device, character, image }] of choices.entries()) {
      setStatus(`Baixando ${index + 1} de ${choices.length}: ${character}…`);
      try {
        const blob: Blob = await drive.current.download(image);
        signal.throwIfAborted();
        const name = `${folders[device]}/${safeName(character, 40)} - ${safeName(image.name, 100)}`;
        files.push({ name, blob, crc: await blobCrc(blob, signal) });
        const post = danbooruId(image.name);
        sources.push(`${name}\n  Drive: ${image.folder}/${image.name}` +
          (post ? `\n  https://danbooru.donmai.us/posts/${post}` : image.pixiv ? `\n  https://www.pixiv.net/artworks/${image.pixiv}` : ''));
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
            {choices.filter(item => item.device === device).map(choice => (
              <li key={choice.image.id} data-device={device}>
                <img src={choice.preview} alt={choice.character} loading="lazy" />
                <span>{choice.character}{choice.image.favorite ? ' ★' : ''}</span>
                <div className="wall-actions">
                  {choice.others.length > 0 && <button type="button" disabled={busy} onClick={() => swap(choice)}>Trocar</button>}
                  <button type="button" disabled={busy} onClick={() => setChoices(all => all.filter(item => item !== choice))}>Tirar</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="wall-note">As imagens saem da pasta Illusts do seu Drive; o que o Danbooru ou o Pixiv marcam como adulto fica de fora. ★ marca um favorito do Danbooru.</p>
    </div>
  );
}
