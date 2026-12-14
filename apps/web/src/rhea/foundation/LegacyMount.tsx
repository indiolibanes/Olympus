import { useLayoutEffect, useRef } from 'react';

export type LegacyInitializer = (container: HTMLDivElement) => () => void;

// React owns the shell. The initializer owns its children and releases listeners
// and other external resources before replacement or unmount.
export function LegacyMount({ mount }: { mount: LegacyInitializer }) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = container.current!;
    const dispose = mount(element);
    return () => {
      try {
        dispose();
      } finally {
        element.replaceChildren();
      }
    };
  }, [mount]);
  return <div ref={container} />;
}
