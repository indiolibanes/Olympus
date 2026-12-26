// Writes the Scrinium plugin into an Obsidian vault chosen by the person (File System Access API).
export const scriniumPluginId = 'rhea-drive-backup';

const missing = error => { if (error.name !== 'NotFoundError') throw error; return null; };

async function write(folder, name, text) {
  const stream = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await stream.write(text);
  await stream.close();
}

/** False when the folder is not yet a vault and the person declined to make it one. */
export async function installScrinium(vault, files, confirmNew) {
  // Picking .obsidian itself is accepted: the plugin still lands in its plugins folder.
  let config = vault.name === '.obsidian' ? vault : await vault.getDirectoryHandle('.obsidian').catch(missing);
  if (!config) {
    if (!await confirmNew()) return false;
    config = await vault.getDirectoryHandle('.obsidian', { create: true });
  }
  // Read the enabled list before writing anything, so a damaged one leaves the vault untouched.
  const listed = await config.getFileHandle('community-plugins.json').catch(missing);
  const enabled = listed ? JSON.parse(await (await listed.getFile()).text()) : [];
  if (!Array.isArray(enabled)) throw new Error('community-plugins.json is not a list');
  const plugins = await config.getDirectoryHandle('plugins', { create: true });
  const folder = await plugins.getDirectoryHandle(scriniumPluginId, { create: true });
  for (const [name, text] of Object.entries(files)) await write(folder, name, text);
  if (!enabled.includes(scriniumPluginId)) {
    await write(config, 'community-plugins.json', JSON.stringify([...enabled, scriniumPluginId], null, 2));
  }
  return true;
}
