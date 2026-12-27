// What MyAnimeList adds to an entry: its cover, its other names and how it relates to other entries. Only records
// found by MyAnimeList id are kept in the browser; nothing that names what is in the library is stored.
import { apiPath } from '../host.mjs';
import { validMalCover } from '../library/catalog-caption-contract.mjs';
import { exactCandidate, infoKey, searchTitle } from './series-catalog.mjs';

const storageKey = 'olympus-nuvem-mal';
const stored = () => {
  try { return JSON.parse(localStorage.getItem(storageKey)) ?? {}; } catch { return {}; }
};

const record = candidate => ({
  ...(validMalCover(candidate.cover) && { cover: candidate.cover }),
  titles: candidate.titles ?? [],
  ...(candidate.synopsis && { synopsis: candidate.synopsis }),
  ...(candidate.relations && { relations: candidate.relations }),
});

export function recordStore() {
  const known = new Map(Object.entries(stored()));
  return {
    get: item => known.get(infoKey(item)) || undefined,
    // An entry already asked about, with or without an answer.
    knows: item => known.has(infoKey(item)),
    async lookUp(item, signal) {
      // Try the caption title first, then bounded alternate names already present in the index.
      const names = [...new Set([item.title, item.sheetTitle, ...(item.aliases ?? [])]
        .filter(Boolean).map(title => searchTitle(title).name.slice(0, 120)))].slice(0, 3);
      const requests = item.malId ? [{ malId: item.malId }] : names.map(title => ({ title, provider: 'mal' }));
      let chosen;
      for (const request of requests) {
        if (signal?.aborted) return { failed: true };
        const response = await fetch(apiPath('anime-metadata'), {
          method: 'POST', signal, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
        });
        const answer = await response.json().catch(() => ({}));
        if (response.status === 429) return { retryAfter: Math.min(Math.max(Number(answer.retryAfter) || 30, 3), 600) };
        if (!response.ok || answer.state !== 'candidates' || !Array.isArray(answer.candidates)) return { failed: true };
        chosen = item.malId ? answer.candidates.find(candidate => candidate.id === item.malId) :
          exactCandidate(item.title, answer.candidates, [item.sheetTitle, ...(item.aliases ?? [])].filter(Boolean));
        if (chosen) break;
      }
      known.set(infoKey(item), chosen ? record(chosen) : null);
      if (chosen && item.malId) {
        try {
          localStorage.setItem(storageKey, JSON.stringify({ ...stored(), [infoKey(item)]: known.get(infoKey(item)) }));
        } catch { /* A full or blocked storage only means asking again next time. */ }
      }
      return {};
    },
  };
}
