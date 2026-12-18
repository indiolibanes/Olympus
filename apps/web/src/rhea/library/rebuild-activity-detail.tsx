import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export interface ActivityDetail {
  kind: 'text' | 'estimate';
  text: string;
}

export function mountActivityDetail(element: HTMLElement) {
  const root = mountReact(element, null);
  return {
    render([detail]: readonly ActivityDetail[]) {
      const content = detail?.kind === 'estimate'
        ? <><span>Tempo estimado</span>{' '}<strong>{detail.text}</strong></>
        : (detail?.text ?? null);
      flushSync(() => root.render(content));
    },
    unmount: root.unmount,
  };
}
