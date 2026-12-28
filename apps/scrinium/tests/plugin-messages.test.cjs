// What the plugin tells the person when something fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const main = fs.readFileSync(path.join(__dirname, '../plugin/rhea-drive-backup/main.js'), 'utf8');
const start = main.indexOf('function safeSyncMessage');
const message = vm.runInNewContext('(' + main.slice(start, main.indexOf('\n}', start) + 2) + ')');

test('errors with a next step are shown as written', () => {
  for (const text of ['Conecte o Google Drive nas configurações do Scrinium.',
    'Chave de recuperação inválida. Use a chave age guardada neste aparelho.',
    'Nenhum backup encontrado para esta chave no cofre “Notas”.',
    'A autorização do Google expirou. Reconecte o Drive nas configurações.']) {
    assert.equal(message(new Error(text)), text);
  }
});

test('unknown errors stay generic', () => {
  assert.match(message(new Error('token abc refused')), /^Não foi possível sincronizar/);
});

test('a failed sync says why, and which file could not be applied', () => {
  for (const text of ['O Drive mudou durante a preparação. Sincronize novamente.',
    'Há mais de quatro revisões concorrentes no Drive.']) assert.equal(message(new Error(text)), text);
  const failure = Object.assign(new Error('Não foi possível aplicar “a.md” neste aparelho: File already exists.'),
    {code: 'SCRINIUM_APPLY'});
  assert.equal(message(failure), failure.message);
});
