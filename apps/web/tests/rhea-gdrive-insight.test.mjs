import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { recognitionInsight } from '../src/rhea/gdrive/insight.ts';

test('recognition results preserve labels, limits and literal text', () => {
  assert.equal(recognitionInsight({ fingerprint: false, facts: [] }), null);
  const works = Array.from({ length: 4 }, (_, index) => ({ name: 'Work_' + index, score: 0.8 }));
  const html = renderToStaticMarkup(recognitionInsight({
    analysis: {
      characters: [{ name: 'Synthetic_Name', score: 0.614 }],
      works, traits: ['drawn', { name: '<b>literal</b>' }],
    },
    facts: [{ lens: 'pixiv', text: 'Pixiv 123' }, { lens: 'duplicate', text: 'Cópia exata' }],
    fingerprint: true,
    reference: { label: 'Synthetic reference', score: 0 },
    ratingLabel: 'Geral',
    suggestion: { name: '<b>title</b>.png', kind: 'obra', score: 0.9, apply() {} },
  }));
  assert.match(html, /<li>Personagens: Synthetic Name \(61%\)<\/li>/);
  assert.match(html, /<li>Obras: Work 0 \(80%\), Work 1 \(80%\), Work 2 \(80%\)<\/li>/);
  assert.match(html, /<li>Traços: drawn, &lt;b&gt;literal&lt;\/b&gt;<\/li>/);
  assert.match(html, /<li>Conteúdo: Geral<\/li><li>Semelhança com Synthetic reference: 0%<\/li><li>Cópia exata<\/li>/);
  assert.match(html, /<li>Impressão visual calculada no navegador\.<\/li>/);
  assert.match(html, /Nome sugerido \(obra, 90%\): &lt;b&gt;title&lt;\/b&gt;\.png/);
  assert.match(html, /<button type="button" class="gd-btn gd-green">Aplicar nome sugerido<\/button>/);
  assert.doesNotMatch(html, /<b>|Work 3|Pixiv 123/);
});
