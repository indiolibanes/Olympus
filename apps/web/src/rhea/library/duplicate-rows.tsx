import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';
import type { DuplicateRow } from './duplicate-preview';

export function mountDuplicateRows(list: HTMLElement) {
  const react = mountReact(list, null);
  return {
    render(rows: readonly DuplicateRow[]) {
      flushSync(() => react.render(rows.map(row => <li key={row.key}>{row.text}</li>)));
    },
    unmount: react.unmount,
  };
}
