import { createElement as h, createRef } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';

type Restored = 'missing' | 'unreadable' | 'ready';

interface Options {
  mount: typeof mountReact;
  restore(signal: AbortSignal): Promise<Restored>;
  load(model: File, tags: File, signal: AbortSignal): Promise<boolean>;
  forget(): Promise<boolean>;
  changed(): void;
}

export function mountModelControls(field: HTMLElement, options: Options) {
  const root = options.mount(field, null);
  const model = createRef<HTMLInputElement>();
  const tags = createRef<HTMLInputElement>();
  const forgetButton = createRef<HTMLButtonElement>();
  let note = 'Opcional. Sem o modelo, o Olympus ainda lê IDs do Pixiv, mede resolução e acha duplicatas.';
  let current: AbortController | undefined;
  let started = false;
  let busy = false;
  let canForget = false;
  let disposed = false;

  function render() {
    if (disposed) return;
    flushSync(() => root.render([
      h('legend', { key: 'legend' }, 'Modelo local (WD Tagger)'),
      h('label', { key: 'model-label', htmlFor: 'gd-model' }, 'Modelo ONNX'),
      h('input', { key: 'model', id: 'gd-model', type: 'file', accept: '.onnx', ref: model, disabled: busy, onChange: choose }),
      h('label', { key: 'tags-label', htmlFor: 'gd-tags' }, 'CSV de etiquetas'),
      h('input', { key: 'tags', id: 'gd-tags', type: 'file', accept: '.csv,text/csv', ref: tags, disabled: busy, onChange: choose }),
      h('p', { key: 'note', className: 'meta muted', id: 'gd-model-note', role: 'status' }, note),
      h('button', { key: 'forget', type: 'button', className: 'gd-quiet', id: 'gd-model-forget',
        hidden: !canForget, disabled: busy, ref: forgetButton, onClick: forget }, 'Esquecer modelo salvo'),
    ]));
  }

  function begin() {
    started = true;
    current?.abort();
    return (current = new AbortController()).signal;
  }

  async function choose() {
    if (disposed || busy) return;
    const pickedModel = model.current?.files?.[0];
    const pickedTags = tags.current?.files?.[0];
    if (!pickedModel || !pickedTags) {
      note = 'Escolha o modelo e o CSV da mesma versão.';
      render();
      return;
    }

    const signal = begin();
    busy = true;
    note = 'Carregando o modelo local…';
    render();
    try {
      const saved = await options.load(pickedModel, pickedTags, signal);
      if (signal.aborted) return;
      canForget = true;
      note = saved ? 'Modelo pronto e guardado neste navegador.'
        : 'Modelo pronto nesta aba. Não foi possível salvá-lo neste navegador.';
      options.changed();
    } catch (error) {
      if (!signal.aborted) note = error instanceof Error ? error.message : 'Não foi possível carregar o modelo local.';
    } finally {
      busy = false;
      render();
    }
  }

  async function forget() {
    if (disposed || busy || !canForget) return;
    const returnFocus = field.ownerDocument.activeElement === forgetButton.current;
    const signal = begin();
    busy = true;
    render();
    try {
      if (!await options.forget()) {
        if (!signal.aborted) note = 'Não foi possível esquecer o modelo salvo. Tente novamente.';
        return;
      }
      if (signal.aborted) return;
      if (model.current) model.current.value = '';
      if (tags.current) tags.current.value = '';
      canForget = false;
      note = 'Modelo esquecido neste navegador.';
      options.changed();
    } finally {
      busy = false;
      render();
      if (returnFocus && !disposed) {
        (canForget ? forgetButton.current : model.current)?.focus({ preventScroll: true });
      }
    }
  }

  render();
  return {
    async restore() {
      if (started || disposed) return;
      const signal = begin();
      const status = await options.restore(signal);
      if (signal.aborted || status === 'missing') return;
      canForget = true;
      note = status === 'ready' ? 'Modelo local pronto (guardado neste navegador).'
        : 'Não foi possível carregar o modelo salvo. Escolha os arquivos novamente ou esqueça o modelo.';
      render();
    },
    dispose() {
      disposed = true;
      current?.abort();
      root.unmount();
    },
  };
}
