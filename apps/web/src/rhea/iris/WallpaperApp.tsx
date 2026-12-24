import { useEffect, useRef, useState, type FormEvent } from 'react';
import { clampCount, parseRequest, workTag } from './wallpaper-request.mjs';
import { safeName } from './archive.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { apiPath } from '../host.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { findIllustrationLibrary } from '../gdrive/illustration-library.mjs';
import { shaftLabelled, walk } from './shaft-index.mjs';
import { candidates, characterOrder, classification, danbooruId, fits, pixivWallpaperId, type WallpaperRating } from './wallpapers.mjs';
import './wallpapers.css';

type Device = 'phone' | 'tablet';
type Source = 'drive' | 'local' | 'both';
type OwnedImage = { id: string; name: string; folder: string; width: number; height: number } &
  ({ source: 'drive'; account: string } | { source: 'local'; file: File });
type Image = OwnedImage & { favorite: boolean; pixiv: string | null; rating: WallpaperRating };
type Character = { tag: string; name: string; favorite: boolean; total: number };
type Choice = { device: Device; character: string; image: Image; others: Image[]; preview: string };
const folders: Record<Device, string> = { phone: 'Celular', tablet: 'Tablet' };
const ratings: Record<WallpaperRating, string> = { adult: '+18 / restrita', sensitive: 'Sensível', general: 'Livre (metadados)', unknown: 'Sem classificação' };
const sourceName = (image: OwnedImage) => image.source === 'drive' ? 'Drive' : 'Dispositivo';
const lookupLimit = 60;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function api(body: object, signal: AbortSignal) {
  const response = await fetch(apiPath('iris'), { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => null))?.error ?? 'A Íris não respondeu.'), { status: response.status });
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
  const [source, setSource] = useState<Source>('drive');
  const [local, setLocal] = useState<File[]>([]);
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
  const previews = useRef(new Set<string>());
  const pixivMetadata = useRef(new Map<string, any>());
  const metadataPaused = useRef(false);
  const release = (preview: string) => {
    URL.revokeObjectURL(preview);
    previews.current.delete(preview);
  };
  const clearChoices = () => {
    for (const preview of previews.current) URL.revokeObjectURL(preview);
    previews.current.clear();
    setChoices([]);
  };
  useEffect(() => () => {
    run.current?.abort();
    for (const preview of previews.current) URL.revokeObjectURL(preview);
    previews.current.clear();
  }, []);

  async function describePixiv(id: string, signal: AbortSignal) {
    if (pixivMetadata.current.has(id) || metadataPaused.current) return pixivMetadata.current.get(id);
    try {
      const result = await (await api({ mode: 'wallpaper-pixiv', id }, signal)).json();
      pixivMetadata.current.set(id, result);
    } catch (error) {
      signal.throwIfAborted();
      // A private/deleted work is unknown; a provider outage or throttling pauses further lookups.
      if ((error as { status?: number })?.status === 404) pixivMetadata.current.set(id, null);
      else metadataPaused.current = true;
    }
    await pause(1100);
    signal.throwIfAborted();
    return pixivMetadata.current.get(id);
  }

  // The preview is always from the selected owned file, never a provider CDN.
  async function firstAvailable(list: Image[], signal: AbortSignal) {
    for (const [index, item] of list.entries()) {
      let image = item;
      if (item.pixiv && item.rating === 'unknown') {
        const pixiv = await describePixiv(item.pixiv, signal);
        const rating = classification(item, { pixiv });
        image = { ...item, rating };
      }
      try {
        const blob: Blob = image.source === 'local' ? image.file :
          await drive.current.image(image.id, false, signal, image.account);
        signal.throwIfAborted();
        const preview = URL.createObjectURL(blob);
        previews.current.add(preview);
        return { image, others: list.slice(index + 1), preview };
      } catch (error) {
        signal.throwIfAborted();
        if ((error as { status?: number })?.status === 409 || (error as { status?: number })?.status === 401) throw error;
      }
    }
    return null;
  }

  const choose = (event: FormEvent) => {
    event.preventDefault();
    const request = sentence.trim() ? { ...wanted, ...parseRequest(sentence) } : wanted;
    setWanted(request);
    void work(async signal => {
      clearChoices();
      pixivMetadata.current.clear();
      metadataPaused.current = false;
      const client = drive.current;
      const files: OwnedImage[] = [];
      let driveEntries = new Map<string, unknown>();
      let unreadable = 0;
      if (source !== 'local') {
        setStatus('Abrindo o Drive…');
        const session = await client.session(signal);
        if (!session.connected || !session.account) throw new Error('Conecte o Drive completo em Meu Drive e tente de novo.');
        const account: string = session.account;
        const ownedClient = {
          account,
          async list(query: object, signal: AbortSignal) {
            const result = await client.list(query, signal);
            if (result.account !== account) throw new Error('A conta do Drive mudou. Abra uma nova seleção.');
            return result;
          },
        };
        const library = await findIllustrationLibrary(ownedClient, signal);
        if (!library) throw new Error('A pasta Illusts não foi encontrada no Drive.');
        const driveFiles: OwnedImage[] = await walk(ownedClient, [{ id: library.root.id, name: library.root.name }], new Map(), signal,
          (folder: string, found: number) => setStatus(`Lendo ${folder}… ${found} imagens`),
          (file: OwnedImage, folder: string, path: string) => ({
            id: file.id, name: file.name, width: file.width, height: file.height, folder: path || folder, source: 'drive', account,
          }));
        for (const file of driveFiles) files.push(file);
        driveEntries = await shaftLabelled();
      }
      if (source !== 'drive') {
        if (!local.length) throw new Error('Selecione as imagens do dispositivo.');
        for (const [index, file] of local.entries()) {
          signal.throwIfAborted();
          setStatus(`Lendo imagens do dispositivo… ${index + 1} de ${local.length}`);
          try {
            const bitmap = await createImageBitmap(file);
            try {
              signal.throwIfAborted();
              const folder = file.webkitRelativePath?.split('/').slice(0, -1).join('/') || '';
              files.push({ id: 'local:' + index, name: file.name, folder, width: bitmap.width, height: bitmap.height, source: 'local', file });
            } finally { bitmap.close(); }
          } catch { signal.throwIfAborted(); unreadable++; }
        }
      }
      if (!files.length) throw new Error('Não foram encontradas imagens nas fontes selecionadas.');
      setStatus('Conferindo seus favoritos e os metadados…');
      const named = request.characters.split(',').map(name => name.trim()).filter(Boolean);
      let data: { characters: Character[]; liked: string[] } = { characters: [], liked: [] };
      let incomplete = false;
      try { data = await (await api({ mode: 'wallpaper-characters', work: request.work }, signal)).json(); }
      catch { signal.throwIfAborted(); incomplete = true; }
      // An explicitly requested name is useful even when the metadata service is unavailable.
      const known: Character[] = named.length
        ? named.flatMap(name => {
            const matches = data.characters.filter(item => plain(item.name).includes(plain(name)));
            return matches.length ? matches : [{ tag: plain(name).replace(/\s+/g, '_'), name, favorite: false, total: 0 }];
          })
        : data.characters;
      const unique = [...new Map(known.map(item => [item.name, item])).values()];
      if (!unique.length) throw new Error('Não há personagens reconhecidas. Informe os nomes manualmente e tente novamente.');
      const eligible = files.filter(file => fits.phone(file) || fits.tablet(file));
      const ids = [...new Set(eligible.map(file => danbooruId(file.name)).filter(Boolean))] as string[];
      const posts = new Map<string, object>();
      for (let start = 0; start < ids.length; start += 100) {
        setStatus(`Lendo as etiquetas do Danbooru… ${start} de ${ids.length}`);
        try {
          const page = await (await api({ mode: 'wallpaper-posts', ids: ids.slice(start, start + 100) }, signal)).json();
          for (const post of page.posts) posts.set(String(post.id), post);
        } catch { signal.throwIfAborted(); incomplete = true; break; }
        await pause(1000);
      }
      const metadata = { entries: driveEntries, posts, liked: new Set(data.liked ?? []), pixivMetadata: pixivMetadata.current };
      let result = candidates(files, unique, metadata);
      // Use indexed/name matches first. For missing characters, try a bounded set of unrecognized Pixiv works.
      // This avoids thousands of network lookups for a large Drive library.
      const matched = new Set([...result.groups.phone.values(), ...result.groups.tablet.values()].flat().map(image => image.id));
      const unknownWorks = [...new Set(eligible.filter(file => !matched.has(file.id) && !danbooruId(file.name))
        .map(file => pixivWallpaperId(file.name)).filter(Boolean))] as string[];
      const needsMetadata = () => result.groups.phone.size < request.phone || result.groups.tablet.size < request.tablet;
      for (const [index, id] of unknownWorks.slice(0, lookupLimit).entries()) {
        if (!needsMetadata() || metadataPaused.current) break;
        setStatus(`Reconhecendo metadados do Pixiv… ${index + 1} de ${Math.min(unknownWorks.length, lookupLimit)}`);
        await describePixiv(id, signal);
        if ((index + 1) % 5 === 0 || index + 1 === Math.min(unknownWorks.length, lookupLimit) || metadataPaused.current) {
          result = candidates(files, unique, metadata);
        }
      }
      const limited = needsMetadata() && unknownWorks.length > lookupLimit;
      const { groups, unnamed } = result;
      const found: Choice[] = [];
      const need = { phone: request.phone, tablet: request.tablet };
      for (const character of characterOrder(unique, groups) as Character[]) {
        for (const device of ['phone', 'tablet'] as Device[]) {
          const list: Image[] | undefined = groups[device].get(character.name);
          if (!need[device] || !list) continue;
          setStatus(`Escolhendo ${character.name}…`);
          const chosen = await firstAvailable(list, signal);
          if (!chosen) continue;
          need[device] -= 1;
          found.push({ device, character: character.name, ...chosen });
          setChoices([...found]);
        }
      }
      const missing = [need.phone && `${need.phone} de celular`, need.tablet && `${need.tablet} de tablet`].filter(Boolean).join(' e ');
      setStatus(`${found.length} imagens escolhidas entre ${files.length} arquivos próprios.` +
        (missing ? ` Faltaram ${missing}.` : '') +
        (unnamed ? ` ${unnamed} imagens no formato certo ficaram de fora por não ter uma única personagem reconhecível.` : '') +
        (unreadable ? ` ${unreadable} arquivos locais não puderam ser lidos.` : '') +
        (limited ? ` Reconhecimento adicional limitado a ${lookupLimit} obras por seleção.` : '') +
        (incomplete || metadataPaused.current ? ' Alguns metadados estão indisponíveis; classificações ausentes permanecem desconhecidas.' : ''));
    });
  };

  const swap = (choice: Choice) => void work(async signal => {
    const next = await firstAvailable([...choice.others, choice.image], signal);
    if (next) {
      release(choice.preview);
      setChoices(all => all.map(item => item === choice ? { ...choice, ...next } : item));
    }
  });

  const download = () => void work(async signal => {
    const files: { name: string; blob: Blob; crc: number }[] = [];
    const sources: string[] = [];
    const failed: string[] = [];
    for (const [index, { device, character, image }] of choices.entries()) {
      setStatus(`Baixando ${index + 1} de ${choices.length}: ${character}…`);
      try {
        const blob: Blob = image.source === 'local' ? image.file :
          await drive.current.download(image, signal, image.account);
        signal.throwIfAborted();
        const name = `${folders[device]}/${safeName(character, 40)} - ${safeName(image.name, 100)}`;
        files.push({ name, blob, crc: await blobCrc(blob, signal) });
        const post = danbooruId(image.name);
        sources.push(`${name}\n  ${sourceName(image)}: ${[image.folder, image.name].filter(Boolean).join('/')}\n  Classificação: ${ratings[image.rating]}` +
          (post ? `\n  https://danbooru.donmai.us/posts/${post}` : image.pixiv ? `\n  https://www.pixiv.net/artworks/${image.pixiv}` : ''));
      } catch (error) {
        signal.throwIfAborted();
        if ([401, 409].includes((error as { status?: number })?.status ?? 0)) throw error;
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
        <label>Origem das imagens
          <select value={source} disabled={busy} onChange={event => { clearChoices(); setSource(event.target.value as Source); }}>
            <option value="drive">Google Drive (Illusts)</option>
            <option value="local">Dispositivo</option>
            <option value="both">Drive e dispositivo</option>
          </select>
        </label>
        {source !== 'drive' && <label>Imagens do dispositivo
          <input type="file" accept="image/*" multiple disabled={busy}
            onChange={event => { clearChoices(); setLocal(Array.from(event.target.files ?? [])); }} />
          {local.length > 0 && <span>{local.length} arquivo(s) selecionado(s)</span>}
        </label>}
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
              <li key={sourceName(choice.image) + ':' + choice.image.id} data-device={device}>
                <img src={choice.preview} alt={choice.character} loading="lazy" />
                <span>{choice.character}{choice.image.favorite ? ' ★' : ''}</span>
                <small>{sourceName(choice.image)} · {ratings[choice.image.rating]}</small>
                <div className="wall-actions">
                  {choice.others.length > 0 && <button type="button" disabled={busy} onClick={() => swap(choice)}>Trocar</button>}
                  <button type="button" disabled={busy} onClick={() => { release(choice.preview); setChoices(all => all.filter(item => item !== choice)); }}>Tirar</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="wall-note">Somente arquivos do seu Drive ou dispositivo. Pixiv e Danbooru fornecem metadados, não imagens. A classificação é informativa; revise, troque ou tire os itens antes de baixar o ZIP. ★ marca um favorito do Danbooru.</p>
    </div>
  );
}
