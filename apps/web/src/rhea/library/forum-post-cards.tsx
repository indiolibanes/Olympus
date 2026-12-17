import { Fragment, useState } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

interface ForumPost {
  id: number;
  title: string;
  caption?: string;
  canonical?: string;
  allowCopy: boolean;
  details: readonly { tag: 'p' | 'small'; text: string }[];
  link: string;
  edit?: () => void;
}

export interface ForumCard {
  key: string;
  heading?: string;
  posts: readonly ForumPost[];
}

function Post({ value }: { value: ForumPost }) {
  const [copyText, setCopyText] = useState('Copiar nome corrigido');
  const canonical = value.canonical;
  async function copy() {
    if (!canonical) return;
    try {
      await navigator.clipboard.writeText(canonical);
      setCopyText('Nome copiado');
    } catch {
      setCopyText('Selecione o nome acima para copiar');
    }
  }
  return <div>
    <strong>{value.title}</strong>
    {value.caption && <p>{value.caption}</p>}
    {canonical && <p>{canonical}</p>}
    {canonical && value.allowCopy && <button type="button" className="editorial-action" onClick={copy}>{copyText}</button>}
    {value.details.map(({ tag: Tag, text }, index) => <Tag key={index}>{text}</Tag>)}
    <a href={value.link} target="_blank" rel="noopener noreferrer">Abrir no Telegram</a>
    {value.edit && <>{' '}<button type="button" className="editorial-action"
      aria-label={'Editar no catálogo · Post #' + value.id} onClick={value.edit}>Editar no catálogo</button></>}
  </div>;
}

export function mountForumCards(target: HTMLElement) {
  const root = mountReact(target, null);
  let revision = 0;
  return {
    render(cards: readonly ForumCard[]) {
      flushSync(() => root.render(<Fragment key={++revision}>{cards.map(card => {
        const posts = card.posts.map(post => <Post key={post.id} value={post} />);
        return card.heading ? <details key={card.key}><summary>{card.heading}</summary>{posts}</details> :
          <Fragment key={card.key}>{posts}</Fragment>;
      })}</Fragment>));
    },
    unmount: root.unmount,
  };
}
