import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export interface OperationFigure {
  figure: string;
  words: string;
}

export function mountOperationFigures(list: HTMLElement) {
  const root = mountReact(list, null);
  return {
    render(rows: readonly OperationFigure[]) {
      flushSync(() => root.render(rows.map(({ figure, words }, index) => (
        <li key={index}><b>{figure}</b>{figure ? ' ' : ''}<span>{words}</span></li>
      ))));
    },
    unmount: root.unmount,
  };
}
