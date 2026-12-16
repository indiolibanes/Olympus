import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from './foundation/mount';
import type { Actions, Upload } from './upload-panel';

const size = new Intl.NumberFormat('pt-BR', { style: 'unit', unit: 'byte' });

function progress(confirmed: boolean, bytes: number, total: number) {
  return confirmed ? 100 : Math.min(99, Math.floor(bytes / Math.max(1, total) * 100));
}

function detail(item: Upload, parent?: Upload) {
  if (item.error) return item.error;
  if (item.state === 'paused') return 'Reconecte a conta Google que recebeu este lote.';
  if (item.state === 'waiting' && parent && parent.state !== 'synced') return 'Aguardando a pasta: ' + parent.path;
  if (item.data && !item.stored) return 'Abra esta aba até concluir. Os bytes não foram preservados.';
  return '';
}

function DriveLink({ remote, openOnDrive }: { remote: { id: string }; openOnDrive: Actions['openOnDrive'] }) {
  const link = useMemo(() => openOnDrive(remote), [openOnDrive, remote]);
  return <a className={link.className} href={link.href} target={link.target} rel={link.rel}>{link.textContent}</a>;
}

interface RowProps {
  item: Upload;
  parent?: Upload;
  actions: Actions;
}

function UploadRow({ item, parent, actions }: RowProps) {
  const { queue, openOnDrive, labels, buttons, removalError } = actions;
  const [removeFailed, setRemoveFailed] = useState(false);
  const synced = item.state === 'synced';
  const percent = progress(synced, item.offset || 0, item.size);
  const removable = queue.canRemove(item);
  const stateKey = item.state + ':' + Boolean(item.data) + ':' + removable;
  const controls = buttons(item, () => setRemoveFailed(true));
  return <li className="rhea-upload-row">
    <bdi>{item.path ?? item.name}</bdi>
    <p className="meta">{item.folder ? 'Pasta' : size.format(item.size)} · {labels[item.state]} · {percent}%</p>
    <progress max={100} aria-label={'Progresso de ' + item.name} value={percent} />
    <p className="meta" role={removeFailed ? 'alert' : undefined}>{removeFailed ? removalError : detail(item, parent)}</p>
    <div className="rhea-controls" key={stateKey}>
      {synced && item.remote && <DriveLink remote={item.remote} openOnDrive={openOnDrive} />}
      {controls.map(({ label, run }) =>
        <button key={label} type="button" className="editorial-action" onClick={run}>{label}</button>)}
    </div>
  </li>;
}

function groupUploads(items: Upload[], actions: Actions) {
  const groups = new Map<string, Upload[]>();
  const index = new Map(items.map(item => [item.id, item]));
  for (const item of items) {
    const group = groups.get(item.batch);
    if (group) group.push(item);
    else groups.set(item.batch, [item]);
  }
  let synced = 0;
  let pending = 0;
  let failed = 0;
  const sections = Array.from(groups, ([id, batch]) => {
    let sent = 0;
    let errors = 0;
    let cancelled = 0;
    let bytes = 0;
    let confirmed = 0;
    for (const item of batch) {
      sent += Number(item.state === 'synced');
      errors += Number(item.state === 'failed' || item.state === 'conflict');
      cancelled += Number(item.state === 'cancelled');
      bytes += item.size;
      confirmed += item.state === 'synced' ? item.size : item.offset;
    }
    const remaining = batch.length - sent - errors - cancelled;
    synced += sent;
    pending += remaining;
    failed += errors;
    const percent = progress(sent === batch.length, confirmed, bytes);
    return <section key={id}>
      <p className="meta">{percent}% · {sent} enviados · {remaining} pendentes · {errors} falhas · {cancelled} cancelados</p>
      <progress max={100} aria-label="Progresso do lote" value={percent} />
      <ul className="file-list">{batch.map(item =>
        <UploadRow key={item.id} item={item} parent={item.folderId ? index.get(item.folderId) : undefined} actions={actions} />
      )}</ul>
    </section>;
  });
  return { sections: sections.reverse(), summary: synced + ' sincronizados · ' + pending + ' pendentes · ' + failed + ' falhas' };
}

export function mountBatches(container: HTMLElement, actions: Actions) {
  const root = mountReact(container, null);
  return {
    render(items: Upload[]) {
      const { sections, summary } = groupUploads(items, actions);
      flushSync(() => root.render(sections));
      return summary;
    },
    unmount: root.unmount,
  };
}
