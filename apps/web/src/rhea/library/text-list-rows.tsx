import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export function mountTextListRows(list: HTMLElement) {
  const react = mountReact(list, null);
  return {
    render(rows: readonly string[]) {
      flushSync(() => react.render(rows.map((text, index) => <li key={index}>{text}</li>)));
    },
    unmount: react.unmount,
  };
}
