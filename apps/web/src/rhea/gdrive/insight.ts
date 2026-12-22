import { createElement as h, Fragment } from 'react';

interface ScoredName {
  name: string;
  score: number;
}

interface Insight {
  analysis?: {
    characters?: ScoredName[];
    works?: ScoredName[];
    traits?: (string | { name: string })[];
  };
  fingerprint: boolean;
  facts: { lens: string; text: string }[];
  ratingLabel?: string;
  reference?: { label: string; score: number };
  suggestion?: {
    name: string;
    kind: string;
    score: number;
    apply(): void;
  };
}

const percent = (score: number) => Math.round(score * 100) + '%';
const names = (items: ScoredName[], limit: number) => items.slice(0, limit)
  .map(item => item.name.replaceAll('_', ' ') + ' (' + percent(item.score) + ')').join(', ');

export function recognitionInsight({ analysis, fingerprint, facts, ratingLabel, reference, suggestion }: Insight) {
  if (!analysis && !fingerprint && !facts.length) return null;

  const lines: string[] = [];
  if (analysis?.characters?.length) lines.push('Personagens: ' + names(analysis.characters, 5));
  if (analysis?.works?.length) lines.push('Obras: ' + names(analysis.works, 3));
  if (analysis?.traits?.length) {
    lines.push('Traços: ' + analysis.traits.slice(0, 8)
      .map(item => typeof item === 'string' ? item : item.name).join(', '));
  }
  if (ratingLabel) lines.push('Conteúdo: ' + ratingLabel);
  if (reference) lines.push('Semelhança com ' + reference.label + ': ' + percent(reference.score));
  lines.push(...facts.filter(item => item.lens === 'duplicate' || item.lens === 'quality').map(item => item.text));
  if (fingerprint) lines.push('Impressão visual calculada no navegador.');

  return h(Fragment, null,
    h('h3', null, 'O que o Olympus reconheceu'),
    h('ul', null, lines.map((line, index) => h('li', { key: index }, line))),
    suggestion && h('p', { className: 'meta' },
      'Nome sugerido (' + suggestion.kind + ', ' + percent(suggestion.score) + '): ' + suggestion.name),
    suggestion && h('button', { type: 'button', className: 'gd-btn gd-green', onClick: suggestion.apply },
      'Aplicar nome sugerido'));
}
