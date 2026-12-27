import { useEffect, useMemo, useRef, useState } from 'react';
import { mountReact } from '../foundation/mount';
import { cloud, CloudError, cloudMessages } from './api.mjs';
import type { CatalogTopic, SeriesFile } from './api.mjs';
import { cloudFormatSize } from './contract.mjs';
import { apiPath } from '../host.mjs';
import { byFansub, entryIssues, entryLabel, groupWorks, letterOf, searchWorks } from './series-catalog.mjs';
import type { Match, SeriesEntry, Work } from './series-catalog.mjs';
import { recordStore } from './series-records.mjs';
import type { RecordStore } from './series-records.mjs';

const pageSize = 24;
const formats: Record<string, string> = { TV: 'TV', TV_SHORT: 'Série curta', MOVIE: 'Filme', SPECIAL: 'Especial',
  OVA: 'OVA', ONA: 'ONA', MUSIC: 'Clipe' };
// Without these the next letter would fail the same way, so the reading stops.
const fatal = new Set(['unconfigured', 'disconnected', 'access_required', 'not_allowed', 'cloud_disabled',
  'cloud_unavailable', 'account_mismatch']);

interface Letter {
  folder: number;
  letter: string;
  link: string;
  series: SeriesEntry[];
}

interface FileList {
  items: SeriesFile[];
  next: number | null;
  loading: boolean;
  synopsis?: string;
  error?: string;
}

const plural = (count: number, one: string, many: string) => count + ' ' + (count === 1 ? one : many);

const pause = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

const message = (error: unknown) => (error instanceof Error && error.message) || cloudMessages.unavailable;

/** Reads every organized letter, one at a time, so each one shows as soon as it arrives. */
function useLibrary() {
  const [letters, setLetters] = useState<ReadonlyMap<number, Letter>>(new Map());
  const [status, setStatus] = useState('Carregando o acervo…');
  const [reading, setReading] = useState(true);
  const [run, setRun] = useState({ count: 0, fresh: false });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      setReading(true);
      setStatus('Carregando o acervo…');
      try {
        const result = await cloud.organizedTopics(signal);
        const source = result.sources.find(row => row.key === 'archive');
        if (!source || source.status === 'unavailable' || source.status === 'blocked') {
          setStatus('O acervo organizado está indisponível. Use Atualizar para tentar novamente.');
          return;
        }
        const topics: CatalogTopic[] = source.topics.filter(topic => topic.role === 'organized')
          .sort((a, b) => letterOf(a.title).localeCompare(letterOf(b.title), 'pt-BR'));
        const present = new Set(topics.map(topic => Number(topic.id)));
        setLetters(known => new Map([...known].filter(([folder]) => present.has(folder))));
        if (!topics.length) {
          setStatus('Nenhum tópico organizado está disponível.');
          return;
        }
        let missed = 0;
        for (const [position, topic] of topics.entries()) {
          if (signal.aborted) return;
          setStatus('Lendo o acervo… letra ' + (position + 1) + ' de ' + topics.length);
          const folder = Number(topic.id);
          try {
            const page = await cloud.series({ folder, fresh: run.fresh ? 1 : undefined }, signal)
              .catch(async error => {
                if (!(error instanceof CloudError) || error.state !== 'rate_limited' || (error.retryAfter ?? 0) > 60) throw error;
                setStatus('O Telegram pediu uma pausa de ' + error.retryAfter + ' s…');
                await pause((error.retryAfter ?? 5) * 1000, signal);
                return cloud.series({ folder }, signal);
              });
            if (page.status === 'unavailable') { missed++; continue; }
            const series = page.series.map(item => ({ ...item, topic: folder }));
            setLetters(known => new Map(known).set(folder,
              { folder, letter: letterOf(topic.title), link: topic.link, series }));
          } catch (error) {
            if (signal.aborted) return;
            if (error instanceof CloudError && fatal.has(error.state)) throw error;
            missed++;
          }
        }
        if (!signal.aborted) {
          setStatus(missed ? plural(missed, 'letra não pôde ser lida', 'letras não puderam ser lidas') + ' agora. Use ↻ Atualizar.' :
            source.status === 'partial' ? 'A lista de tópicos está parcial.' : '');
        }
      } catch (error) {
        if (!signal.aborted) setStatus(message(error));
      } finally {
        if (!signal.aborted) setReading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [run]);

  return { letters, status, reading, refresh: () => setRun(last => ({ count: last.count + 1, fresh: true })) };
}

/** Asks MyAnimeList about one entry at a time, the ones on screen first. */
function useRecords(wanted: SeriesEntry[]) {
  const store = useRef<RecordStore | null>(null);
  store.current ??= recordStore();
  const queue = useRef(wanted);
  queue.current = wanted;
  const [arrived, setArrived] = useState(0);
  const [regroup, setRegroup] = useState(0);
  const [wake, setWake] = useState(0);
  const working = useRef(false);
  const failed = useRef(new Set<number>());
  const stop = useRef(new AbortController());

  useEffect(() => {
    if (stop.current.signal.aborted) stop.current = new AbortController();
    return () => stop.current.abort();
  }, []);

  useEffect(() => {
    const records = store.current;
    if (!records || working.current) return;
    const next = () => queue.current.find(item => !records.knows(item) && !failed.current.has(item.id));
    if (!next()) return;
    working.current = true;
    const { signal } = stop.current;
    void (async () => {
      let failures = 0;
      for (let item = next(); item && !signal.aborted && failures < 4; item = next()) {
        try {
          const result = await records.lookUp(item, signal);
          if (result.retryAfter) {
            await pause(result.retryAfter * 1000, signal);
            continue;
          }
          if (result.failed) {
            failures++;
            failed.current.add(item.id);
          } else {
            failures = 0;
            setArrived(count => count + 1);
          }
        } catch {
          failures++;
          failed.current.add(item.id);
        }
        await pause(350, signal);
      }
      working.current = false;
      if (!signal.aborted && !failures) setWake(count => count + 1);
    })();
  }, [wanted, wake]);

  // New relations and names may join works, so the groups follow the answers a few seconds behind.
  useEffect(() => {
    if (!arrived) return;
    const timer = setTimeout(() => setRegroup(arrived), 4000);
    return () => clearTimeout(timer);
  }, [arrived]);

  return { records: store.current, regroup };
}

function Cover({ item, records }: { item: SeriesEntry; records: RecordStore }) {
  const cover = records.get(item)?.cover;
  const [broken, setBroken] = useState<string>();
  return cover && cover !== broken ?
    <img className="tc-cover" src={cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={() => setBroken(cover)} /> :
    <span className="tc-cover tc-cover-empty" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false"><path d="M3 6h6l2 2h10v11H3z" /></svg>
    </span>;
}

function Card({ match, records, onOpen }: { match: Match; records: RecordStore; onOpen: (match: Match) => void }) {
  const { work, hits } = match;
  const item = work.entries.find(entry => hits.includes(entry.id)) ?? work.entries[0]!;
  const summary = work.entries.length > 1 ? work.entries.length + ' temporadas e edições' :
    [item.year, plural(item.files, 'arquivo', 'arquivos')].filter(Boolean).join(' · ');
  return (
    <li>
      <button type="button" className="tc-series-card" data-work={work.key} onClick={() => onOpen(match)}>
        <Cover item={item} records={records} />
        <strong className="tc-series-title">{work.title}</strong>
        <span className="tc-series-note">{summary}</span>
      </button>
    </li>
  );
}

function FileRow({ file, grouped }: { file: SeriesFile; grouped: boolean }) {
  const episode = file.episode === undefined ? '' :
    'Episódio ' + file.episode + (file.part === undefined ? '' : ' · parte ' + file.part);
  return (
    <li>
      <a className="tc-series-file" href={file.link} target="_blank" rel="noopener noreferrer">
        {episode && <strong>{episode}</strong>}
        <span className="tc-series-name">{file.name}</span>
        <span className="tc-series-note">{[cloudFormatSize(file.size), !grouped && file.fansub].filter(Boolean).join(' · ')}</span>
      </a>
    </li>
  );
}

// Each release group has its own list; an entry of a single group needs no heading.
function Files({ files }: { files: SeriesFile[] }) {
  const groups = byFansub(files);
  if (groups.length < 2) return <ul className="tc-series-files">{files.map(file =>
    <FileRow key={file.id} file={file} grouped={false} />)}</ul>;
  return groups.map(([fansub, list]) => (
    <section key={fansub} className="tc-series-group">
      <h4>{(fansub || 'Sem fansub identificado') + ' · ' + plural(list.length, 'arquivo', 'arquivos')}</h4>
      <ul className="tc-series-files">{list.map(file => <FileRow key={file.id} file={file} grouped />)}</ul>
    </section>
  ));
}

type Found = { id: number; titles: string[]; year?: number; cover?: string };

// For a cover published with the wrong work: the name, the sheet and the picture come from the MyAnimeList entry chosen.
function CoverFix({ item, onFixed }: { item: SeriesEntry; onFixed: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(item.title);
  const [found, setFound] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function ask(route: string, body: object) {
    const response = await fetch(route, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return response.json().catch(() => ({}));
  }

  async function search() {
    setBusy(true);
    setStatus('');
    const id = /(?:myanimelist\.net\/anime\/|^\s*)(\d{1,9})/u.exec(query)?.[1];
    try {
      const answer = await ask(apiPath('anime-metadata'),
        id ? { malId: Number(id) } : { title: query.trim().slice(0, 120), provider: 'mal' });
      const list: Found[] = answer.state === 'candidates' ? answer.candidates : [];
      setFound(list);
      if (!list.length) setStatus('Nada encontrado no MyAnimeList. Tente outro nome ou cole o link.');
    } catch {
      setStatus('O MyAnimeList não respondeu. Tente de novo.');
    }
    setBusy(false);
  }

  async function use(choice: Found) {
    const title = choice.titles[0];
    if (!window.confirm('Trocar a capa de "' + item.title + '" por "' + title + '"? Nome, ficha e imagem serão substituídos no Telegram.')) return;
    setBusy(true);
    setStatus('');
    try {
      const sheet = (await ask(apiPath('anime-metadata'), { malId: choice.id, caption: title })).sheet;
      const answer = sheet && choice.cover ? await ask(apiPath('telegram-mtproto') + '?op=coverfix',
        { topicId: item.topic, id: item.id, title, details: sheet, image: choice.cover, confirm: true }) : {};
      if (answer.state === 'cover_fixed') {
        setOpen(false);
        onFixed();
      } else setStatus('A capa não foi trocada. Atualize e tente de novo.');
    } catch {
      setStatus('A capa não foi trocada. Atualize e tente de novo.');
    }
    setBusy(false);
  }

  if (!open) return <button type="button" className="tc-btn" onClick={() => setOpen(true)}>Corrigir capa…</button>;
  return (
    <form className="tc-series-repeated" aria-label={'Corrigir capa · ' + item.title}
      onSubmit={event => { event.preventDefault(); void search(); }}>
      <label>Nome, número ou link no MyAnimeList
        <input type="text" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} />
      </label>
      <button type="submit" className="tc-btn" disabled={busy || !query.trim()}>Buscar</button>
      <button type="button" className="tc-btn" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
      {status && <p role="alert">{status}</p>}
      {found.map(choice => (
        <button key={choice.id} type="button" className="tc-btn" disabled={busy || !choice.cover}
          onClick={() => void use(choice)}>{choice.titles[0] + (choice.year ? ' (' + choice.year + ')' : '')}</button>
      ))}
    </form>
  );
}

function Entry({ item, work, records, open, list, onToggle, onMore, onFixed }: {
  item: SeriesEntry;
  work: Work;
  records: RecordStore;
  open: boolean;
  list?: FileList;
  onToggle: () => void;
  onMore: (after: number) => void;
  onFixed: () => void;
}) {
  const facts = [item.year, item.format && formats[item.format],
    item.episodes && plural(item.episodes, 'episódio', 'episódios'),
    item.score && '★ ' + item.score.toFixed(2).replace('.', ','), item.status].filter(Boolean).join(' · ');
  const issues = entryIssues(item);
  const synopsis = list?.synopsis || records.get(item)?.synopsis;
  return (
    <li className="tc-series-entry">
      <div className="tc-series-head">
        <Cover item={item} records={records} />
        <div className="tc-series-facts">
          <span className="tc-series-label">{entryLabel(item, work.entries)}</span>
          <h3>{item.title}</h3>
          {facts && <p className="tc-series-note">{facts}</p>}
          {item.studios.length > 0 && <p className="tc-series-note">{item.studios.join(', ')}</p>}
          <p>{[plural(item.files, 'arquivo', 'arquivos'), item.size > 0 && cloudFormatSize(item.size),
            item.fansubs.join(', ')].filter(Boolean).join(' · ')}</p>
          {/* The button covers the cover and the facts, so tapping them opens the entry as on the phone. */}
          <button type="button" className="tc-series-toggle" aria-expanded={open} onClick={onToggle}>
            {open ? 'Fechar ▴' : 'Ver arquivos ▾'}
          </button>
        </div>
      </div>
      {open && (
        <div className="tc-series-more">
          {synopsis && <p>{synopsis}</p>}
          {item.genres.length > 0 && <p className="tc-series-note">{item.genres.join(' · ')}</p>}
          {issues.length > 0 && <p className="tc-series-label">{'A organizar: ' + issues.join(', ')}</p>}
          <a className="tc-btn tc-primary tc-open-telegram" href={item.link} target="_blank" rel="noopener noreferrer"
            aria-label={'Abrir no Telegram · ' + item.title}>Abrir no Telegram</a>
          <CoverFix item={item} onFixed={onFixed} />
          {list && list.items.length > 0 && <Files files={list.items} />}
          {list?.loading && <p className="tc-series-note">Lendo os arquivos…</p>}
          {list?.error && <p role="alert">{list.error}</p>}
          {list && !list.loading && list.error &&
            <button type="button" className="tc-btn" onClick={() => onMore(list.next ?? 0)}>Ler os arquivos de novo</button>}
          {list && !list.loading && !list.error && list.next !== null &&
            <button type="button" className="tc-btn" onClick={() => onMore(list.next ?? 0)}>Carregar mais arquivos</button>}
        </div>
      )}
    </li>
  );
}

// Covers published twice for the same work. The reader checks the topic again before it deletes any of them.
function RepeatedCovers({ series, onRemoved }: { series: SeriesEntry[]; onRemoved: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const repeated = series.filter(item => item.duplicates?.length);
  const total = repeated.reduce((sum, item) => sum + item.duplicates!.length, 0);

  async function remove() {
    setBusy(true);
    let removed = 0;
    let failed = false;
    for (const topic of new Set(repeated.map(item => item.topic))) {
      const ids = repeated.filter(item => item.topic === topic).flatMap(item => item.duplicates!).slice(0, 20);
      try {
        const response = await fetch(apiPath('telegram-mtproto') + '?op=covercleanup', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topicId: topic, ids, confirm: true }),
        });
        const answer = await response.json().catch(() => ({}));
        if (answer.state === 'covers_removed') removed += answer.removed;
        else failed = true;
      } catch {
        failed = true;
      }
    }
    setBusy(false);
    setAsking(false);
    setResult(plural(removed, 'capa apagada', 'capas apagadas') + '.' +
      (failed ? ' Parte não pôde ser apagada agora; atualize e tente de novo.' : ''));
    onRemoved();
  }

  if (!total) return result ? <p className="tc-hint" role="status">{result}</p> : null;
  return (
    <section className="tc-series-repeated" aria-label="Capas repetidas">
      {result && <p className="tc-hint" role="status">{result}</p>}
      {!asking ? (
        <button type="button" className="tc-btn" onClick={() => setAsking(true)}>
          {'Apagar ' + plural(total, 'capa repetida', 'capas repetidas') + '…'}
        </button>
      ) : (
        <>
          <p>Estas capas repetidas serão apagadas do grupo principal, sem desfazer. A capa mantida e os arquivos ficam.</p>
          <ul>{repeated.map(item =>
            <li key={item.id}>{item.title + ' · ' + plural(item.duplicates!.length, 'capa', 'capas')}</li>)}</ul>
          <button type="button" className="tc-btn tc-primary" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Apagando…' : 'Apagar'}
          </button>
          <button type="button" className="tc-btn" disabled={busy} onClick={() => setAsking(false)}>Cancelar</button>
        </>
      )}
    </section>
  );
}

function initialView() {
  const url = new URL(location.href);
  const asked = url.searchParams.get('letra')?.toUpperCase();
  return {
    query: (new URLSearchParams(url.hash.slice(1)).get('consulta') ?? url.searchParams.get('consulta') ?? '').slice(0, 80),
    letter: asked === '#' ? '0–9' : asked ?? null,
    topic: Number(url.searchParams.get('topico')) || null,
  };
}

function SeriesLibrary() {
  const [start] = useState(initialView);
  const { letters, status, reading, refresh } = useLibrary();
  const [query, setQuery] = useState(start.query);
  const [chosen, setChosen] = useState<string | null>(start.letter);
  const [topic, setTopic] = useState(start.topic);
  const [shown, setShown] = useState(pageSize);
  const [open, setOpen] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [files, setFiles] = useState<ReadonlyMap<number, FileList>>(new Map());
  const [onScreen, setOnScreen] = useState<SeriesEntry[]>([]);
  const series = useMemo(() => [...letters.values()].flatMap(row => row.series), [letters]);
  // Records are asked for what is on screen first, then for the rest, which may relate works to each other.
  const wanted = useMemo(() => [...onScreen, ...series], [onScreen, series]);
  const { records, regroup } = useRecords(wanted);
  const back = useRef<HTMLButtonElement>(null);
  const opened = useRef<{ key: string; scroll: number } | null>(null);

  // A link to a topic chooses its letter.
  const present = useMemo(() => [...new Set([...letters.values()].filter(row => row.series.length).map(row => row.letter))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR')), [letters]);
  const letter = topic ? letters.get(topic)?.letter ?? chosen : chosen;

  const works = useMemo(() => groupWorks(series, item => records.get(item)), [series, records, regroup]);
  const matches = useMemo(() => {
    const found = searchWorks(works, query, item => records.get(item));
    return letter === null ? found :
      found.filter(match => match.work.entries.some(item => letters.get(item.topic)?.letter === letter));
  }, [works, query, letter, letters, records]);
  const work = open === null ? undefined : works.find(found => found.entries.some(item => item.id === open));
  const visible = matches.slice(0, shown);

  useEffect(() => {
    setOnScreen(work ? work.entries : matches.slice(0, shown).map(match => match.work.entries[0]!));
  }, [work, matches, shown]);

  useEffect(() => {
    const closed = () => { setOpen(null); };
    addEventListener('popstate', closed);
    return () => removeEventListener('popstate', closed);
  }, []);

  useEffect(() => {
    if (open !== null) {
      back.current?.focus();
      back.current?.scrollIntoView({ block: 'start' });
    } else if (opened.current) {
      const { key, scroll } = opened.current;
      opened.current = null;
      scrollTo({ top: scroll });
      document.querySelector<HTMLButtonElement>('[data-work="' + key + '"]')?.focus({ preventScroll: true });
    }
  }, [open]);

  function choose(value: string | null) {
    setChosen(value);
    setTopic(null);
    setShown(pageSize);
    const url = new URL(location.href);
    url.searchParams.delete('topico');
    if (value) url.searchParams.set('letra', value);
    else url.searchParams.delete('letra');
    history.replaceState(null, '', url);
  }

  async function load(item: SeriesEntry, after: number) {
    setFiles(known => {
      const last = known.get(item.id);
      return new Map(known).set(item.id,
        { items: after ? last?.items ?? [] : [], next: after || null, loading: true, synopsis: last?.synopsis });
    });
    try {
      const page = await cloud.series({ folder: item.topic, id: item.id, after: after || undefined });
      if (page.status === 'unavailable') throw new Error('Esta capa mudou no Telegram. Use ↻ Atualizar na lista.');
      setFiles(known => {
        const items = known.get(item.id)?.items ?? [];
        return new Map(known).set(item.id, { loading: false, next: page.next, synopsis: page.series[0]?.synopsis,
          items: [...items, ...page.files.filter(file => !items.some(other => other.id === file.id))] });
      });
    } catch (error) {
      setFiles(known => new Map(known).set(item.id,
        { ...known.get(item.id)!, loading: false, next: after || null, error: message(error) }));
    }
  }

  function toggle(item: SeriesEntry) {
    const next = new Set(expanded);
    if (!next.delete(item.id)) {
      next.add(item.id);
      if (!files.has(item.id)) void load(item, 0);
    }
    setExpanded(next);
  }

  function enter(match: Match) {
    opened.current = { key: match.work.key, scroll: scrollY };
    const only = match.work.entries.length === 1 ? match.work.entries[0] :
      match.hits.length === 1 ? match.work.entries.find(item => item.id === match.hits[0]) : undefined;
    setExpanded(new Set(only ? [only.id] : []));
    if (only && !files.has(only.id)) void load(only, 0);
    history.pushState({ series: match.work.entries[0]!.id }, '');
    setOpen(match.work.entries[0]!.id);
  }

  function update() {
    setFiles(new Map());
    setExpanded(new Set());
    refresh();
  }

  const link = letter === null ? undefined : [...letters.values()].find(row => row.letter === letter)?.link;
  const entries = matches.reduce((total, match) => total + match.work.entries.length, 0);

  if (work) {
    return (
      <>
        <button type="button" className="tc-btn" ref={back} onClick={() => history.back()}>‹ Todas as séries</button>
        <h2 className="tc-series-heading">{work.title}</h2>
        <ul className="tc-series-entries">
          {work.entries.map(item => (
            <Entry onFixed={update} key={item.id} item={item} work={work} records={records} open={expanded.has(item.id)}
              list={files.get(item.id)} onToggle={() => toggle(item)} onMore={after => void load(item, after)} />
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      <form className="tc-toolbar" role="search" onSubmit={event => event.preventDefault()}>
        <label className="tc-series-search">
          <span>Buscar</span>
          <input type="search" maxLength={80} value={query} placeholder="Buscar série, temporada, estúdio…" autoComplete="off"
            enterKeyHint="search" onChange={event => { setQuery(event.target.value); setShown(pageSize); }} />
        </label>
      </form>
      <div className="tc-chips">
        <button type="button" className="tc-chip" onClick={update} disabled={reading}>↻ Atualizar</button>
        <a className="tc-chip tc-chip-link" href="/olympus/library">Biblioteca</a>
      </div>
      {present.length > 1 && (
        <nav className="tc-chips" aria-label="Filtrar por letra">
          {[null, ...present].map(value => (
            <button type="button" className="tc-chip" key={value ?? 'todas'} aria-pressed={letter === value}
              onClick={() => choose(value)}>{value ?? 'Todas'}</button>
          ))}
        </nav>
      )}
      <p className="tc-hint" role="status">{status}</p>
      {works.length > 0 && (
        <p className="tc-series-count">
          {[plural(matches.length, 'série', 'séries'), plural(entries, 'temporada ou edição', 'temporadas e edições'),
            letter && 'letra ' + letter].filter(Boolean).join(' · ')}
        </p>
      )}
      <RepeatedCovers onRemoved={update}
        series={letter === null ? series : series.filter(item => letters.get(item.topic)?.letter === letter)} />
      {link && <a className="tc-topic-link" href={link} target="_blank" rel="noopener noreferrer">Ver tópico no Telegram</a>}
      <ul className="tc-series-grid" aria-label="Séries do acervo">
        {visible.map(match => <Card key={match.work.key} match={match} records={records} onOpen={enter} />)}
      </ul>
      {!reading && !matches.length && (
        <p className="tc-empty">{works.length ? 'Nada encontrado. Tente outro nome, ou “nome 2 temporada”.' :
          'Nenhuma série lida ainda. Use ↻ Atualizar.'}</p>
      )}
      {matches.length > shown &&
        <button type="button" className="tc-btn tc-more" onClick={() => setShown(shown + pageSize)}>Mostrar mais</button>}
    </>
  );
}

export function mountSeriesLibrary(container: Element) {
  return mountReact(container, <SeriesLibrary />);
}
