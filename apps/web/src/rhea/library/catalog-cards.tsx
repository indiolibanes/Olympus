import { Fragment } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

interface Metadata {
  href: string;
  linkText: string;
  paragraphs: readonly string[];
  synopsis?: string;
  cover?: string;
}

interface CatalogPost {
  id: number;
  anchor?: string;
  title?: string;
  lines: readonly string[];
  attachment?: string;
  link?: string;
  correctable: boolean;
}

interface Folder {
  heading?: string;
  posts: readonly CatalogPost[];
}

export interface CatalogCard {
  key: string;
  title: string;
  count?: string;
  aliases?: string;
  metadata: ReadonlyArray<Metadata | null>;
  coverage: ReadonlyArray<{ heading: string; populate: (section: HTMLElement) => void }>;
  folders: readonly Folder[];
}

function MetadataCard({ value }: { value: Metadata | null }) {
  if (!value) return <div />;
  return <div>
    {value.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
    {value.synopsis && <details><summary>Sinopse</summary><p>{value.synopsis}</p></details>}
    <a href={value.href} target="_blank" rel="noopener noreferrer">{value.linkText}</a>
    {value.cover && <>{' · '}<a href={value.cover} target="_blank" rel="noopener noreferrer">Abrir capa</a></>}
  </div>;
}

function Posts({ posts, correct }: { posts: readonly CatalogPost[]; correct: (id: number) => void }) {
  return <ul>{posts.map(post => <li key={post.id} id={post.anchor}>
    {post.title && <strong>{post.title}</strong>}
    {post.lines.map((line, index) => <span key={index}>{line}</span>)}
    {post.attachment && <small>{post.attachment}</small>}
    {post.link && <a href={post.link} rel="noreferrer">Abrir no Telegram</a>}
    {post.correctable && <button type="button" className="editorial-action catalog-correction"
      aria-label={'Editar no catálogo · Post #' + post.id} onClick={() => correct(post.id)}>Editar no catálogo</button>}
  </li>)}</ul>;
}

export function mountCatalogCards(list: HTMLElement, correct: (id: number) => void) {
  const react = mountReact(list, null);
  let revision = 0;
  return {
    render(cards: readonly CatalogCard[]) {
      // Each query or snapshot replaced the legacy tree and reset disclosure state.
      flushSync(() => react.render(<Fragment key={++revision}>{cards.map(card => <details key={card.key}>
        <summary>{card.count ? <><strong>{card.title}</strong><span>{card.count}</span></> : card.title}</summary>
        {card.aliases && <p>{card.aliases}</p>}
        {card.metadata.map((value, index) => <MetadataCard key={index} value={value} />)}
        {card.coverage.map(({ heading, populate }) => <Fragment key={heading}>
          <h3>{heading}</h3>
          <section ref={section => { if (section) populate(section); }} />
        </Fragment>)}
        {card.folders.map(({ heading, posts }) => <Fragment key={heading ?? ''}>
          {heading && <h3>{heading}</h3>}<Posts posts={posts} correct={correct} />
        </Fragment>)}
      </details>)}</Fragment>));
    },
    unmount: react.unmount,
  };
}
