import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mobileDrive } from '../src/rhea/mobile-drive.mjs';
import { folderType } from '../src/rhea/drive-files.mjs';

const folder = (id, name, parent) => ({ id, name, mimeType: folderType, parents: parent ? [parent] : [] });
const image = (id, name, parent, description) => ({ id, name, description, mimeType: 'image/png', parents: [parent] });

function drive(images) {
  const folders = Object.fromEntries([folder('root', 'Meu Drive'), folder('illustsFolder', 'Illusts', 'root'),
    folder('shaftFolder', 'Shaft', 'illustsFolder'), folder('pixivFolder', 'Illusts', 'shaftFolder'), folder('artistFolder', 'Ana (7)', 'pixivFolder'),
    folder('booruFolder', 'Danbooru', 'illustsFolder'), folder('tagFolder', 'ana', 'booruFolder')].map(row => [row.id, row]));
  return mobileDrive('token', async url => {
    const { pathname, searchParams } = new URL(url);
    const id = pathname.split('/files/')[1];
    if (id) return Response.json(folders[id]);
    return Response.json({ files: images });
  });
}
const post = 'https://danbooru.donmai.us/posts/42';
const original = 'https://i.pximg.net/img-original/img/2024/01/01/00/00/00/12345_p1.png';

test('a post linked from a Pixiv file is already owned', async () => {
  const keeper = await drive([image('keeper', '999_p0.png', 'artistFolder', 'Origens\n' + post)]).pixivKeeper([post]);
  assert.equal(keeper.id, 'keeper');
});

test('the same work and page in Shaft is already owned', async () => {
  const keeper = await drive([image('keeper', '12345_p1.jpg', 'artistFolder')]).pixivKeeper([post, original]);
  assert.equal(keeper.id, 'keeper');
});

test('other pages, longer post numbers and Danbooru files do not count', async () => {
  assert.equal(await drive([image('keeper', '12345_p0.png', 'artistFolder')]).pixivKeeper([post, original]), null);
  assert.equal(await drive([image('keeper', 'x.png', 'artistFolder', post + '0')]).pixivKeeper([post]), null);
  assert.equal(await drive([image('keeper', '12345_p1.png', 'tagFolder', post)]).pixivKeeper([post, original]), null);
});
