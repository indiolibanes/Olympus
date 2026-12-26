// Decides whether a reconstructed letter topic is completely right, before the topic it replaces can be removed:
// names as the Markdown writes them, episodes in order with each work kept together, and a cover for every work.
import { captionWithReleaseName, hasReleaseCaption } from './catalog-caption-contract.mjs';
import { titleKey } from './catalog.mjs';
import { canonicalReleaseName } from './forum-names.mjs';
import { planLetterRebuild } from './letter-rebuild.mjs';

// What is left of "[Group] Title - 01 [BD].mkv" when the upload removed the brackets and spaces.
const flattened = name => !name.includes('[') && !/\s/u.test(name) && name.includes('_');
const rightName = (post, match) => canonicalReleaseName(post.filename, match) === post.filename ||
  hasReleaseCaption(post.caption, match.name) ||
  // A caption with no room for the name is left as it was by the planner.
  captionWithReleaseName(match.name, post.caption).length > 1024;
const rank = post => [post.season ?? 0, post.episode, post.part ?? 0];
const before = (left, right) => rank(left).map((value, index) => value - rank(right)[index]).find(Boolean) ?? 0;

export function verifyRebuiltTopic({ letter, posts, reference }) {
  const issues = { name: [], order: [], cover: [], letter: [] };
  const documents = posts.filter(post => post.kind === 'document').sort((a, b) => a.id - b.id);
  for (const post of documents) {
    const match = reference.match(post.filename ?? '');
    const listed = match?.reason === 'exact' && match.series;
    if (listed ? !rightName(post, match) : flattened(post.filename ?? '')) issues.name.push(post.filename);
  }
  const plan = planLetterRebuild({ letter, currentPosts: posts, intakeWorks: [], reference, complete: true });
  for (const excluded of plan.excluded) issues.letter.push(excluded.title);
  const position = new Map(documents.map((post, index) => [post.id, index]));
  const work = group => JSON.stringify([titleKey(group.referenceSeries ?? group.title), group.season ?? null, group.edition ?? null]);
  const covered = new Set(plan.groups.filter(group => group.header).map(work));
  const grouped = new Set();
  for (const group of plan.groups) {
    if (!group.posts.length) continue;
    for (const post of group.posts) grouped.add(post.id);
    const files = group.posts.filter(post => position.has(post.id)).sort((a, b) => a.id - b.id);
    if (!files.length) continue;
    const together = position.get(files.at(-1).id) - position.get(files[0].id) === files.length - 1;
    const numbered = files.filter(post => Number.isFinite(post.episode));
    const ascending = numbered.every((post, index) => !index || before(numbered[index - 1], post) < 0);
    if (!together || !ascending) issues.order.push(group.title);
    if (!covered.has(work(group))) issues.cover.push(group.title);
  }
  for (const id of plan.excluded.length ? [] : documents.map(post => post.id)) {
    if (!grouped.has(id)) issues.order.push(documents[position.get(id)].filename);
  }
  for (const key of Object.keys(issues)) issues[key] = [...new Set(issues[key])];
  return { ok: documents.length > 0 && Object.values(issues).every(list => !list.length), files: documents.length, issues };
}
