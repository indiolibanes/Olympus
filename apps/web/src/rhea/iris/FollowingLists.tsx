import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

type FollowedTag = { tag: string; url: string };

type RecentIllustration = {
  postId: number;
  historyKey: string;
  page: string;
  tag: string;
  title: string;
  preview?: string | null;
};

type Actions = {
  open: (url: string) => void;
  unfollow: (tag: FollowedTag) => void;
};

function initialsFor(tag: string) {
  const name = tag.replace(/^user:/, '');
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.length > 1
    ? words.slice(0, 2).map(word => [...word][0]).join('')
    : [...(words[0] ?? name)].slice(0, 2).join('');
  return initials.toLocaleUpperCase('pt-BR');
}

export function mountFollowingLists(tagList: HTMLElement, gallery: HTMLElement, { open, unfollow }: Actions) {
  let tagsRoot: Root | undefined;
  let galleryRoot: Root | undefined;

  return (tags: FollowedTag[], items: RecentIllustration[], syncTags: boolean) => {
    if (tagsRoot || tags.length) {
      const root = tagsRoot ??= createRoot(tagList);
      const rows = tags.map((row, index) => (
        <li key={`${row.url}:${index}`}>
          <div className="iris-follow-identity">
            <span className="iris-follow-initials" aria-hidden="true">{initialsFor(row.tag)}</span>
            <strong>{row.tag}</strong>
          </div>
          <div className="iris-follow-card-actions">
            <button type="button" className="editorial-action" aria-label={`Abrir busca de ${row.tag}`}
              onClick={() => open(row.url)}>Abrir busca</button>
            <button type="button" className="editorial-action" aria-label={`Deixar de acompanhar ${row.tag}`}
              onClick={() => unfollow(row)}>Deixar de acompanhar</button>
          </div>
        </li>
      ));
      if (syncTags) flushSync(() => root.render(rows));
      else root.render(rows);
    }

    if (galleryRoot || items.length) {
      galleryRoot ??= createRoot(gallery);
      galleryRoot.render(items.map(item => (
        <li key={item.historyKey}>
          {typeof item.preview === 'string' && /^https:\/\/cdn\.donmai\.us\//.test(item.preview) && (
            <img src={item.preview} loading="lazy" referrerPolicy="no-referrer" alt="" />
          )}
          <span>{`${item.title} · ${item.tag}`}</span>
          <button type="button" className="editorial-action" aria-label={`Abrir publicação #${item.postId} na Íris`}
            onClick={() => open(item.page)}>Abrir na Íris</button>
        </li>
      )));
    }
  };
}
