import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { workspaceLinks } from '../src/rhea/workspace-links.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const page = read('src/rhea/gdrive/Explorer.astro');
const css = read('src/rhea/gdrive/styles.css');
const scripts = Object.fromEntries(readdirSync(new URL('../src/rhea/gdrive/', import.meta.url)).filter(name => name.endsWith('.mjs') || name.endsWith('.ts'))
  .map(name => [name, read('src/rhea/gdrive/' + name)]));

test('every element the script looks up exists in the page', () => {
  const ids = new Set([...page.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  const wanted = [...Object.values(scripts).join(' ').matchAll(/byId\('([^']+)'\)/g)].map(match => match[1]);
  assert.ok(wanted.length > 40);
  for (const id of wanted) assert.ok(ids.has(id), 'missing #' + id);
});

test('folders are listed before files, and both are labelled sections', () => {
  assert.ok(page.indexOf('id="gd-folders"') < page.indexOf('id="gd-files"'));
  assert.match(page, /aria-labelledby="gd-folders-title"/);
  assert.match(page, /aria-labelledby="gd-files-title"/);
});

test('the consent card waits for the session check and keeps a no-script connect link', () => {
  const consent = page.match(/<section[^>]*id="gd-consent"[^>]*>/)[0];
  assert.match(consent, /\shidden\b/);
  assert.match(page, /const connectUrl = apiPath\('mobile-drive-connect'\) \+ '\?from=' \+ origin/);
  assert.match(page, /const origin = collection \? 'iris' : 'gdrive'/);
  assert.match(page, /id="gd-connect" href=\{connectUrl\}/);
  const fallback = page.match(/<noscript>[\s\S]*?<\/noscript>/)[0];
  assert.match(fallback, /<a[^>]*href=\{connectUrl\}[^>]*>/);
  assert.doesNotMatch(fallback, /target=|\shidden\b/);
});

test('the page keeps the CSP: no inline styles, no inline handlers, only the pinned model host', () => {
  assert.doesNotMatch(page, /\sstyle=|\son[a-z]+=/);
  for (const [name, source] of Object.entries(scripts)) {
    assert.doesNotMatch(source, /cssText|setAttribute\('style'|innerHTML|insertAdjacentHTML|eval\(|new Function/, name);
  }
  assert.match(page, /insertDirective\(`connect-src 'self' \$\{modelUrl\}`\)/);
  assert.doesNotMatch(page, /https:\/\/(?!www\.w3\.org)/);
});

test('motion only runs when the person has not asked for less', () => {
  const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*?\n}\n/g, '')
    .replace(/@media \(max-width: 60rem\) and \(prefers-reduced-motion: no-preference\)[\s\S]*?\n}\n/g, '');
  assert.doesNotMatch(outside, /animation\s*:|@keyframes/);
  assert.match(css, /forced-colors: active/);
});

test('the three Drive colours drive the interface', () => {
  for (const token of ['--gd-blue', '--gd-green', '--gd-yellow']) assert.ok(css.includes(token), token);
  assert.doesNotMatch(css, /var\(--color-accent\)/, 'RHEA accent is only used through the page tokens');
});

test('every page of the RHEA links to the Drive browser, and it is never cached', () => {
  assert.match(read('src/pages/olympus/[...preview].astro'), /<WorkspaceNav\b/);
  assert.ok(workspaceLinks.some(([href]) => href === '/olympus/gdrive'));
  for (const path of ['src/pages/olympus/library/[...entry].astro', 'src/pages/olympus/iris/[...entry].astro', 'src/pages/olympus/mega/[...entry].astro', 'src/pages/olympus/acervo/[...entry].astro']) {
    assert.match(read(path), /\/olympus\/gdrive/, path);
  }
  const headers = read('public/_headers');
  assert.match(headers, /\/olympus\/gdrive\n {2}Cache-Control: no-store/);
  assert.match(headers, /\/olympus\/gdrive\/\n {2}Cache-Control: no-store/);
  assert.match(headers, /\/olympus\/iris\/acervo\/?\n {2}Cache-Control: no-store/);
});

test('recognition sends images nowhere: the only network targets are the RHEA API and the pinned model', () => {
  for (const [name, source] of Object.entries(scripts)) {
    assert.doesNotMatch(source, /fetch\(\s*['"`]https?:/, name);
  }
  assert.match(scripts['api.mjs'], /apiPath\('mobile-drive'/);
});
