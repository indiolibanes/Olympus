import type { Entry } from './listing';

export function projectRows(items: Entry[], selected: Set<string>, folder: (item: Entry) => boolean,
  protectedEntry: (item: Entry) => boolean, visible: (item: Entry) => boolean,
  scores?: ReadonlyMap<string, number>) {
  const folders: Entry[] = [];
  const files: Entry[] = [];
  const retained = new Set<string>();
  for (const item of items) {
    if (folder(item)) folders.push(item);
    else if (visible(item)) files.push(item);
    else continue;
    if (selected.has(item.id) && !protectedEntry(item)) retained.add(item.id);
  }
  if (scores) files.sort((a, b) => (scores.get(b.id) ?? -1) - (scores.get(a.id) ?? -1));
  for (const id of selected) if (!retained.has(id)) selected.delete(id);
  return { folders, files };
}

interface Operations {
  isFolder(item: Entry): boolean;
  collectionEntry(item: Entry): boolean;
  inTrash(): boolean;
  enter(item: Entry): void;
  openDetail(item: Entry): void;
  openInDrive(item: Entry): void;
  rename(item: Entry): void;
  moveWithPicker(items: Entry[]): void;
  copy(item: Entry): void;
  download(item: Entry): void;
  star(items: Entry[], starred: boolean): void;
  trashMany(items: Entry[], trashed: boolean): void;
}

function menuItem(label: string, run: () => void, disabled = false) {
  return { label, run, disabled };
}

export function createActions({
  isFolder, collectionEntry, inTrash, enter, openDetail, openInDrive, rename, moveWithPicker,
  copy, download, star, trashMany,
}: Operations) {
  return function actionsFor(file: Entry) {
    const folder = isFolder(file);
    const can = file.can ?? {};
    const drive = menuItem('Abrir no Drive', () => openInDrive(file));
    if (collectionEntry(file)) return [menuItem('Abrir pasta', () => enter(file)), drive];
    if (inTrash()) return [menuItem('Restaurar', () => trashMany([file], false), can.restore !== true), drive];
    return [
      menuItem(folder ? 'Abrir pasta' : 'Ver detalhes', () => folder ? enter(file) : openDetail(file)),
      menuItem('Renomear', () => rename(file), can.rename !== true),
      menuItem('Mover para…', () => moveWithPicker([file]), can.move !== true),
      ...(folder ? [] : [menuItem('Fazer uma cópia', () => copy(file), can.copy !== true)]),
      menuItem(file.starred ? 'Remover dos favoritos' : 'Adicionar aos favoritos', () => star([file], !file.starred)),
      ...(folder ? [] : [menuItem('Baixar', () => download(file), can.download !== true)]),
      drive,
      menuItem('Enviar à lixeira', () => trashMany([file], true), can.trash !== true),
    ];
  };
}
