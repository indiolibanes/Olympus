// Decides whether a reconstructed letter topic is completely right, before the topic it replaces can be removed:
// names as the Markdown writes them, episodes in order with each work kept together, and a cover where each work
// and each season starts.
import { episodeVersions } from './anime-enrichment.mjs';
import { captionWithReleaseName, hasReleaseCaption } from './catalog-caption-contract.mjs';
import { titleKey } from './catalog.mjs';
import { canonicalReleaseName, runsByUploadOrder } from './forum-names.mjs';
import { planLetterRebuild } from './letter-rebuild.mjs';

// What is left of "[Group] Title - 01 [BD].mkv" when the upload removed the brackets and spaces.
const flattened = name => !name.includes('[') && !/\s/u.test(name) && name.includes('_');
const rightName = (post, match) => canonicalReleaseName(post.filename, match) === post.filename ||
  hasReleaseCaption(post.caption, match.name) ||
  // A caption with no room for the name is left as it was by the planner.
  captionWithReleaseName(match.name, post.caption).length > 1024;
const rank = post => [post.season ?? 0, post.episode, post.part ?? 0];
const before = (left, right) => rank(left).map((value, index) => value - rank(right)[index]).find(Boolean) ?? 0;
const heading = post => titleKey((post.heading || String(post.caption ?? '').split('\n')[0]).replace(/\s*\[[^\]]*[KMGT]B\]\s*$/iu, ''));
const firstWord = key => key.split(' ')[0];
const workKey = group => titleKey(group.referenceSeries ?? group.title);

// The files of a season, its specials and a later season are separate groups with covers of their own
// ("… 2nd Season", "… Specials"), so covers are read where they stand: between one block of files and the next.
function coverIssues(posts, groupOf) {
  const missing = [];
  const headings = new Map();
  const empty = [];
  // The last cover with no file under it yet, and the covers since the previous file.
  let waiting;
  let since = [];
  let previous;
  for (const post of posts) {
    if (post.kind === 'cover') {
      if (waiting) empty.push(waiting);
      waiting = heading(post);
      headings.set(waiting, (headings.get(waiting) ?? 0) + 1);
      since.push(post);
    }
    if (post.kind !== 'document') continue;
    const group = groupOf.get(post.id);
    if (group) {
      const work = workKey(group);
      const block = JSON.stringify([work, group.season ?? 1]);
      if (block !== previous &&
          !since.some(cover => cover.id === group.header?.id || firstWord(heading(cover)) === firstWord(work))) {
        missing.push(group.title);
      }
      previous = block;
    }
    waiting = undefined;
    since = [];
  }
  if (waiting) empty.push(waiting);
  // A cover with no file under it is only wrong when the topic has the same one elsewhere.
  return { cover: missing, repeated: empty.filter(key => headings.get(key) > 1) };
}

export function verifyRebuiltTopic({ letter, posts, reference }) {
  const issues = { name: [], order: [], cover: [], repeated: [], letter: [] };
  const documents = posts.filter(post => post.kind === 'document').sort((a, b) => a.id - b.id);
  // Files that repeat one name are right when each carries the name of its own place in the sending order.
  const inOrder = new Set(runsByUploadOrder(documents, reference).flatMap(run => run.files)
    .filter(file => hasReleaseCaption(documents.find(post => post.id === file.id).caption, file.name)).map(file => file.id));
  // A flattened name the list does not have is one a rewrite cannot replace either.
  let unlisted = 0;
  for (const post of documents) {
    if (inOrder.has(post.id)) continue;
    const match = reference.match(post.filename ?? '');
    const listed = match?.reason === 'exact' && match.series;
    if (listed ? !rightName(post, match) : flattened(post.filename ?? '')) {
      issues.name.push(post.filename);
      if (!listed) unlisted++;
    }
  }
  const plan = planLetterRebuild({ letter, currentPosts: posts, intakeWorks: [], reference, complete: true });
  for (const excluded of plan.excluded) issues.letter.push(excluded.title);
  const position = new Map(documents.map((post, index) => [post.id, index]));
  const groupOf = new Map();
  for (const group of plan.groups) {
    if (!group.posts.length) continue;
    for (const post of group.posts) groupOf.set(post.id, group);
    const files = group.posts.filter(post => position.has(post.id)).sort((a, b) => a.id - b.id);
    if (!files.length) continue;
    // Two versions of a season stand one after the other, each in episode order.
    const numbered = files.filter(post => Number.isFinite(post.episode));
    const blocks = episodeVersions(files) ?? [numbered];
    const expected = blocks.toSorted((a, b) => Math.min(...a.map(post => post.id)) - Math.min(...b.map(post => post.id))).flat();
    const together = position.get(files.at(-1).id) - position.get(files[0].id) === files.length - 1;
    const ascending = blocks.every(list => list.every((post, index) => !index || before(list[index - 1], post) < 0)) &&
      expected.every((post, index) => !index || post.id > expected[index - 1].id);
    if (!together || !ascending) issues.order.push(group.title);
  }
  Object.assign(issues, coverIssues([...posts].sort((a, b) => a.id - b.id), groupOf));
  for (const id of plan.excluded.length ? [] : documents.map(post => post.id)) {
    if (!groupOf.has(id)) issues.order.push(documents[position.get(id)].filename);
  }
  // Names stay one per file: an upload that cut them short leaves many files with the same one.
  for (const key of Object.keys(issues)) if (key !== 'name') issues[key] = [...new Set(issues[key])];
  // `settled`: nothing is left that another rewrite would change, so the old topics may be cleared.
  const settled = documents.length > 0 && Object.entries(issues)
    .every(([key, list]) => list.length === (key === 'name' ? unlisted : 0));
  return { ok: documents.length > 0 && Object.values(issues).every(list => !list.length), settled,
    files: documents.length, issues };
}
