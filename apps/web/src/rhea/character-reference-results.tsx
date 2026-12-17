import { flushSync } from 'react-dom';
import { mountReact } from './foundation/mount';
import type { Candidate } from './character-reference-panel';

export function mountCharacterResults(container: HTMLElement) {
  const root = mountReact(container, null);
  return {
    clear() { flushSync(() => root.render(null)); },
    render(matches: Candidate[], imdbUrl: string | null | undefined, useReference: (candidate: Candidate) => void) {
      flushSync(() => root.render(<>
        {matches.map((candidate, index) => {
          const source = candidate.provider === 'mal' ? 'MyAnimeList' : 'Fandom';
          const info = [source, candidate.context, ...candidate.aliases,
            candidate.evidence?.length ? 'Traços no trecho da fonte: ' + candidate.evidence.join(', ') : '',
            candidate.compared ? 'Comparada visualmente' : ''].filter(Boolean).join(' · ');
          return <li key={index}>
            <a href={candidate.url} target="_blank" rel="noopener noreferrer">{candidate.title}</a>
            <p className="meta">{info}</p>
            {candidate.reference && <button type="button" className="editorial-action" onClick={() => useReference(candidate)}>
              Usar como referência
            </button>}
          </li>;
        })}
        {imdbUrl && <li key="imdb"><a href={imdbUrl} target="_blank" rel="noopener noreferrer">Conferir no IMDb</a></li>}
      </>));
    },
    unmount: root.unmount,
  };
}
