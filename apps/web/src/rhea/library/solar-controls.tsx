import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export interface SolarCaption {
  trueScale: boolean;
  view: 'system' | 'sun' | 'earth';
  scaleLabel: string;
  sceneAvailable: boolean;
}

const views = [['system', 'Sistema'], ['sun', 'Sol'], ['earth', 'Terra']] as const;

function SolarControls({ trueScale, view, scaleLabel, sceneAvailable }: SolarCaption) {
  return <>
    <div className="library-earth-caption">
      <span>
        <strong>Sol–Terra</strong>
        <small data-solar-scale="">{scaleLabel}</small>
        <small>Fundo inspirado na RCFM</small>
      </span>
      <button type="button" data-solar-toggle="" aria-pressed={trueScale}>Escala real</button>
    </div>
    <div className="library-earth-controls" data-solar-controls="" hidden={!sceneAvailable}>
      <div role="group" aria-label="Enquadramento">
        {views.map(([key, label]) => (
          <button key={key} type="button" data-solar-view={key} aria-pressed={view === key}>{label}</button>
        ))}
      </div>
      <div role="group" aria-label="Zoom">
        <button type="button" data-solar-zoom="in" aria-label="Aproximar">+</button>
        <button type="button" data-solar-zoom="out" aria-label="Afastar">−</button>
      </div>
      <small id="enrich-activity-earth-help">Arraste ou use as setas para girar · role ou pince para aproximar</small>
    </div>
  </>;
}

export function mountSolarControls(caption: HTMLElement) {
  const root = mountReact(caption, null);
  return {
    render([details]: readonly SolarCaption[]) {
      const active = document.activeElement;
      const previous = Array.from(caption.querySelectorAll('button')).findIndex(button => button === active);
      flushSync(() => root.render(details ? <SolarControls {...details} /> : null));
      // The first React render replaces the native caption, including its focused button.
      if (previous !== -1 && !active?.isConnected) {
        caption.querySelectorAll('button')[previous]?.focus({ preventScroll: true });
      }
    },
    unmount: root.unmount,
  };
}
