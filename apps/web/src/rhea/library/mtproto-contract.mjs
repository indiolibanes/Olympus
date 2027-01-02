import { catalogCaptionInput, catalogCaptionResponse, validCoverDetails, validMalCover } from './catalog-caption-contract.mjs';
import { channelId, forumId, forumInput, forumLetter, forumResponse, isForumOperation, repairAttemptId } from './forum-contract.mjs';
import { isMirrorOperation, mirrorInput, mirrorIssue, mirrorResponse } from './mirror-contract.mjs';
import { isOrganizationOperation, isRebuildOperation, organizationInput, rebuildPublicationLimit } from './organization-contract.mjs';

export const overviewLimit = 2 * 1024 * 1024;
export const inventoryLimit = 500;
const routes = { status: 'GET', start: 'POST', code: 'POST', password: 'POST', cancel: 'POST',
  inventory: 'POST', disconnect: 'POST', stagepreview: 'POST', stagecopy: 'POST',
  forumtopics: 'POST', forumpage: 'POST', catalogcaptions: 'POST', covercleanup: 'POST', coverfix: 'POST',
  mirrorstatus: 'POST', mirrorpreview: 'POST', mirrorapprove: 'POST', mirrornext: 'POST',
  organizepreview: 'POST', organizeapprove: 'POST', organizenext: 'POST', organizestatus: 'POST',
  rebuildpreview: 'POST', rebuildapprove: 'POST', rebuildnext: 'POST', rebuildstatus: 'POST',
  rebuilddestinations: 'POST', rebuildcleanuppreview: 'POST', rebuildcleanup: 'POST',
  rebuildtopicclearpreview: 'POST', rebuildtopicclear: 'POST',
  rebuildletterreview: 'POST', rebuildletterapply: 'POST',
  rebuildaudit: 'POST', rebuildinspect: 'POST', rebuildpromote: 'POST',
  rebuildcheck: 'POST', rebuildcheckstatus: 'GET', rebuildcheckcancel: 'POST',
  rebuildcheckapprove: 'POST', rebuildcheckretry: 'POST',
  rebuildprepare: 'POST', rebuildpreparestatus: 'GET',
  rebuildqueue: 'GET', rebuildcancel: 'POST', rebuildsuspend: 'POST', rebuildresume: 'POST' };
const statusCodes = {
  unconfigured: 200, disconnected: 200, code: 200, password: 200, connected: 200, inventory: 200,
  access_required: 401, not_allowed: 403, invalid_request: 400, invalid_code: 409, invalid_password: 409,
  expired: 409, channel_unavailable: 409, account_mismatch: 409, unsupported_delivery: 409,
  revoke_in_telegram: 409, stale_inventory: 409, busy: 409, rate_limited: 429, unavailable: 503,
  stage_preview: 200, stage_done: 200, stage_disabled: 409, stage_ineligible: 409, stage_changed: 409, stage_recovery: 409,
  catalog_captions: 200,
  covers_removed: 200, covers_changed: 409, cover_fixed: 200, cover_refused: 409,
  forum_topics: 200, forum_page: 200, forum_disabled: 409, forum_unavailable: 409,
  forum_changed: 409, forum_cursor_invalid: 400, forum_general: 409,
  mirror_disabled: 409, mirror_ineligible: 409, mirror_changed: 409, mirror_recovery: 409,
  rebuild_topic_ready: 200, rebuild_topic_blocked: 409,
  rebuild_cleanup_preview: 200, rebuild_cleanup_done: 200, rebuild_cleanup_partial: 409, rebuild_cleanup_blocked: 409,
  rebuild_letter_review: 200, rebuild_letter_done: 200, rebuild_letter_partial: 409, rebuild_letter_changed: 409,
  rebuild_clear_preview: 200, rebuild_clear_done: 200, rebuild_clear_partial: 409, rebuild_clear_blocked: 409,
  rebuild_cancel_requested: 202, rebuild_cancel_conflict: 409,
  rebuild_suspend_requested: 202, rebuild_suspend_conflict: 409, rebuild_suspended: 409,
  rebuild_inspect: 200, rebuild_inspect_missing: 409, rebuild_inspect_unreadable: 409,
  rebuild_resume_requested: 202, rebuild_resume_conflict: 409,
  rebuild_check: 202, rebuild_check_status: 200, rebuild_check_conflict: 409, rebuild_check_idle: 200,
  rebuild_check_cancelled: 200, rebuild_check_cancel_conflict: 409,
  rebuild_audit: 200, rebuild_promoted: 200, rebuild_promote_blocked: 409,
  rebuild_prepare: 200, rebuild_prepare_idle: 200, rebuild_prepare_conflict: 409, rebuild_prepare_blocked: 409,
  mirror_idle: 200, mirror_preview: 200, mirror_progress: 200, mirror_done: 200, rebuild_queue: 200,
};

export function operationAllowed(operation, method) {
  return typeof operation === 'string' && Object.hasOwn(routes, operation) && routes[operation] === method;
}

export const isRebuildMaintenance = operation =>
  ['rebuilddestinations', 'rebuildcleanuppreview', 'rebuildcleanup', 'rebuildtopicclearpreview', 'rebuildtopicclear',
    'rebuildpromote', 'rebuildletterreview', 'rebuildletterapply'].includes(operation);

// These name the run the screen showed, so a yes never reaches another plan.
export const isRebuildCheckStep = operation =>
  ['rebuildcheckcancel', 'rebuildcheckapprove', 'rebuildcheckretry'].includes(operation);
export const isRebuildCheck = operation =>
  ['rebuildcheck', 'rebuildcheckstatus'].includes(operation) || isRebuildCheckStep(operation);

export function acceptsInput(operation) {
  return operation === 'rebuildprepare' || isRebuildMaintenance(operation) || isForumOperation(operation) || isOrganizationOperation(operation) ||
    ['rebuildinspect', 'rebuildsuspend', 'rebuildcheck', 'rebuildcheckcancel', 'rebuildcheckapprove', 'rebuildcheckretry', 'code', 'password', 'stagecopy', 'mirrorapprove', 'rebuildcancel', 'rebuildresume', 'catalogcaptions', 'covercleanup', 'coverfix'].includes(operation);
}

const approvalToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

const jobToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function inputFor(operation, value) {
  if (isRebuildCheckStep(operation)) {
    return value?.confirm === true && jobToken(value.run) && Object.keys(value).length === 2 ?
      { run: value.run, confirm: true } : null;
  }
  if (operation === 'rebuildcheck') {
    if (!value || Object.keys(value).length !== (value.retry === true ? 2 : 1)) return null;
    const selection = organizationInput('rebuildpreview', value.selection);
    return selection?.order ? { selection, ...(value.retry === true && { retry: true }) } : null;
  }
  // The page adds the Drive reference and the fansub list before this reaches the reader.
  if (operation === 'rebuildprepare') {
    if (!value || !forumLetter(value.letter) || typeof value.reference !== 'string' || !value.reference ||
        value.reference.length > 2 * 1024 * 1024 || !Array.isArray(value.fansubs) || value.fansubs.length > 5000 ||
        !value.fansubs.every(name => typeof name === 'string' && name.length <= 128) || Object.keys(value).length !== 3) return null;
    return { letter: value.letter, reference: value.reference, fansubs: value.fansubs };
  }
  if (operation === 'rebuilddestinations') {
    if (['repair', 'repair-backup'].includes(value?.target)) return forumLetter(value.letter) && forumId(value.repairOfTopicId) &&
      value.repairOfTopicId > 1 && Object.keys(value).length === (value.repairAttempt === undefined ? 3 : 4) &&
      (value.repairAttempt === undefined || repairAttemptId(value.repairAttempt)) ? { letter: value.letter, target: value.target,
        repairOfTopicId: value.repairOfTopicId, ...(value.repairAttempt !== undefined && { repairAttempt: value.repairAttempt }) } : null;
    return value && forumLetter(value.letter) &&
      ['replacement', 'backup'].includes(value.target) && Object.keys(value).length === 2 ?
      { letter: value.letter, target: value.target } : null;
  }
  if (operation === 'rebuildletterreview') {
    return forumLetter(value?.letter) && typeof value.reference === 'string' &&
      value.reference.length <= 2 * 1024 * 1024 && Object.keys(value).length === 2 ?
      { letter: value.letter, reference: value.reference } : null;
  }
  if (operation === 'rebuildletterapply') {
    const replaced = value?.replaced;
    const counted = Number.isInteger(replaced) && replaced > 0 && replaced <= 500;
    return value?.confirm === true && approvalToken(value.approval) && (replaced === undefined || counted) &&
      Object.keys(value).length === (counted ? 3 : 2) ?
      { approval: value.approval, confirm: true, ...(counted && { replaced }) } : null;
  }
  if (operation === 'rebuildinspect') {
    return value && Object.keys(value).length === 2 && forumLetter(value.letter) &&
      forumId(value.topicId) && value.topicId > 1 ? { letter: value.letter, topicId: value.topicId } : null;
  }
  if (operation === 'rebuildpromote') {
    return value?.confirm === true && forumId(value.topicId) && value.topicId > 1 && Object.keys(value).length === 2 ?
      { topicId: value.topicId, confirm: true } : null;
  }
  if (operation === 'rebuildcleanuppreview') {
    return value && forumLetter(value.letter) &&
      ['requests', 'topic', 'both'].includes(value.source) &&
      Object.keys(value).every(key => ['letter', 'source', 'closeOriginal'].includes(key)) &&
      (!Object.hasOwn(value, 'closeOriginal') || (value.closeOriginal === true && value.source !== 'requests')) ?
      { letter: value.letter, source: value.source, ...(value.closeOriginal && { closeOriginal: true }) } : null;
  }
  if (operation === 'rebuildcleanup') {
    return value && value.confirm === true && approvalToken(value.approval) && Object.keys(value).length === 2 ?
      { approval: value.approval, confirm: true } : null;
  }
  if (operation === 'rebuildtopicclearpreview') {
    return forumId(value?.topicId) && value.topicId > 1 && Object.keys(value).length === 1 ? { topicId: value.topicId } : null;
  }
  if (operation === 'rebuildtopicclear') {
    return value?.confirm === true && approvalToken(value.approval) && Object.keys(value).length === 2 ?
      { approval: value.approval, confirm: true } : null;
  }
  if (operation === 'catalogcaptions') return catalogCaptionInput(value);
  if (operation === 'covercleanup') {
    return value?.confirm === true && Object.keys(value).length === 3 && forumId(value.topicId) && Array.isArray(value.ids) &&
      value.ids.length > 0 && value.ids.length <= 20 && new Set(value.ids).size === value.ids.length &&
      value.ids.every(id => forumId(id) && id > value.topicId) ? { topicId: value.topicId, ids: [...value.ids], confirm: true } : null;
  }
  if (operation === 'coverfix') {
    const name = typeof value?.title === 'string' ? value.title.trim() : '';
    return value?.confirm === true && Object.keys(value).length === 6 && forumId(value.topicId) && forumId(value.id) &&
      value.id > value.topicId && name && name.length <= 200 && !/[\p{Cc}\u2028\u2029]/u.test(name) &&
      validCoverDetails(value.details) && validMalCover(value.image) ?
      { topicId: value.topicId, id: value.id, title: name, details: value.details, image: value.image, confirm: true } : null;
  }
  if (['rebuildcancel', 'rebuildsuspend', 'rebuildresume'].includes(operation)) {
    return value?.confirm === true && jobToken(value.job) && Object.keys(value).length === 2 ?
      { job: value.job, confirm: true } : null;
  }
  if (isForumOperation(operation)) return forumInput(operation, value);
  if (isMirrorOperation(operation)) return mirrorInput(operation, value);
  if (isOrganizationOperation(operation)) return organizationInput(operation, value);
  if (operation === 'stagecopy') {
    if (!value || Object.keys(value).length !== 2 || value.confirm !== true || !approvalToken(value.approval)) return null;
    return { approval: value.approval, confirm: true };
  }
  const expected = operation === 'code' ? 'code' : operation === 'password' ? 'password' : null;
  if (!expected) return value === undefined ? {} : null;
  if (!value || Object.keys(value).length !== 1 || typeof value[expected] !== 'string') return null;
  const input = value[expected];
  if (expected === 'code' ? !/^[0-9]{4,8}$/.test(input) : !input.length || input.length > 256) return null;
  return { [expected]: input };
}

const preciseId = (value, length = 19) => typeof value === 'string' &&
  /^[1-9][0-9]+$/.test(value) && value.length <= length;
const optionalText = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : undefined;
const messageId = id => Number.isInteger(id) && id > 0 && id <= 2_147_483_647;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function stagingPreview(value) {
  if (!value || !approvalToken(value.approval) || !nonnegative(value.expiresAt) ||
      typeof value.source !== 'string' || typeof value.destination !== 'string' ||
      !Array.isArray(value.posts) || value.posts.length !== 3 ||
      new Set(value.posts.map(post => post?.id)).size !== 3 ||
      value.posts.some(post => !post || !messageId(post.id) || typeof post.caption !== 'string')) return null;
  return { approval: value.approval, expiresAt: value.expiresAt, source: value.source.slice(0, 128),
    destination: value.destination.slice(0, 128), posts: value.posts.map(post => ({ id: post.id, caption: post.caption.slice(0, 448) })) };
}

function overview(value) {
  if (!value || !preciseId(value.channelId) || !/^[0-9a-f]{64}$/.test(value.revision ?? '') ||
    typeof value.complete !== 'boolean' || !Array.isArray(value.messages) || value.messages.length > inventoryLimit) return null;
  const seen = new Set();
  const messages = [];
  for (const post of value.messages) {
    if (!post || !messageId(post.id) || seen.has(post.id)) return null;
    seen.add(post.id);
    messages.push({
      id: post.id, date: nonnegative(post.date), editedAt: nonnegative(post.editedAt),
      caption: optionalText(post.caption, 448), filename: optionalText(post.filename, 192),
      albumId: optionalText(post.albumId, 22), providerMediaId: optionalText(post.providerMediaId, 32),
      sizeBytes: nonnegative(post.sizeBytes),
      copyPolicy: post.copyPolicy === 'protected' ? 'protected' : 'unknown',
    });
  }
  return { channelId: value.channelId, revision: value.revision, complete: value.complete, messages };
}

function queueActivity(value) {
  const phase = value?.phase;
  const job = jobToken(value?.job) ? { job: value.job } : {};
  if (['idle', 'legacy', 'unreadable'].includes(phase) || (phase === 'cancelling' && value.letter === undefined)) return { phase, ...job };
  if (!['running', 'waiting', 'verifying', 'stopped', 'archived', 'done', 'cancelling', 'suspending', 'suspended'].includes(phase) ||
      !forumLetter(value.letter) ||
      !Number.isInteger(value.total) || value.total < 1 || value.total > rebuildPublicationLimit ||
      nonnegative(value.local) === undefined || value.local > value.total ||
      (value.backup !== undefined && (nonnegative(value.backup) === undefined || value.backup > value.total)) ||
      (phase === 'waiting' && (!Number.isSafeInteger(value.retryAt) || value.retryAt < 1))) return null;
  const issue = mirrorIssue(value.issue);
  const io = nonnegative(value.io?.read) !== undefined && nonnegative(value.io?.write) !== undefined ?
    { read: value.io.read, write: value.io.write } : undefined;
  const estimate = nonnegative(value.estimate) > 0 && value.estimate <= 604800 ? value.estimate : undefined;
  const destination = value.destination;
  const completedDestination = phase === 'done' && value.local === value.total &&
    (value.backup === undefined || value.backup === value.total) && preciseId(destination?.channelId) &&
    forumId(destination?.topicId) && destination.topicId > 1;
  return { phase, ...job, letter: value.letter, ...(value.useCurrentTopic === true && { useCurrentTopic: true }), total: value.total, local: value.local,
    ...(completedDestination && { destination: { channelId: destination.channelId, topicId: destination.topicId } }),
    ...(forumId(value.repairOfTopicId) && value.repairOfTopicId > 1 && { repairOfTopicId: value.repairOfTopicId }),
    ...(['stopped', 'archived', 'suspended'].includes(phase) && value.canResume === true && { canResume: true }),
    ...(io && { io }), ...(estimate && { estimate }),
    ...(value.backup !== undefined && { backup: value.backup }),
    ...(phase === 'waiting' && { retryAt: value.retryAt }), ...(issue && { issue }) };
}

export function mtprotoResult(state, extra = {}, operation) {
  const status = Object.hasOwn(statusCodes, state) ? statusCodes[state] : null;
  if (!status) return mtprotoResult('unavailable');
  const body = { state };
  if (state.startsWith('rebuild_check')) {
    const allowed = {
      rebuildcheckstatus: ['rebuild_check_idle', 'rebuild_check_status'],
      rebuildcheck: ['rebuild_check', 'rebuild_check_conflict', 'rebuild_check_cancelled'],
      rebuildcheckcancel: ['rebuild_check_cancelled', 'rebuild_check_cancel_conflict'],
      rebuildcheckapprove: ['rebuild_check', 'rebuild_check_conflict'],
      rebuildcheckretry: ['rebuild_check', 'rebuild_check_conflict'],
    }[operation];
    if (!allowed?.includes?.(state)) return mtprotoResult('unavailable');
    // A conflict after the reader forgot its check carries nothing to describe.
    if (state !== 'rebuild_check_idle' && state !== 'rebuild_check_cancel_conflict' &&
        !(state === 'rebuild_check_conflict' && !extra.check)) {
      const { id, run, letter, phase, retryAt, reason, topics, clearable, backup, backedUp, total,
        detached, authorized } = extra.check ?? {};
      if (!jobToken(id) || (run !== undefined && !jobToken(run)) || !forumLetter(letter) ||
          !['queued', 'checking', 'waiting', 'ready', 'blocked', 'cancelled'].includes(phase) ||
          (state === 'rebuild_check_cancelled' && (phase !== 'cancelled' || !run)) ||
          (phase === 'waiting' && (!Number.isSafeInteger(retryAt) || retryAt < 1))) return mtprotoResult('unavailable');
      const issue = phase === 'blocked' ? mirrorIssue(reason) : undefined;
      const count = value => Number.isSafeInteger(value) && value >= 0 && value <= rebuildPublicationLimit;
      if (topics !== undefined && !(Array.isArray(topics) && topics.length <= 2 && topics.every(topic =>
        ['main', 'backup'].includes(topic?.group) && typeof topic.title === 'string' && topic.title.length <= 128 &&
        forumId(topic.topicId) && /^\d{1,20}$/.test(topic.channelId) && count(topic.total) && count(topic.files) &&
        count(topic.missing)))) return mtprotoResult('unavailable');
      body.check = { id, ...(run && { run }), letter, phase, ...(phase === 'waiting' && { retryAt }),
        ...(issue && { reason: { side: issue.side, code: issue.code, ...(issue.detail === 'archived_rebuild' &&
          { detail: issue.detail }) } }),
        ...(topics && { topics: topics.map(({ group, title, topicId, channelId, total, files, missing, examples }) => ({
          group, title, topicId, channelId, total, files, missing,
          ...(Array.isArray(examples) && { examples: examples.slice(0, 5).map(name => String(name).slice(0, 120)) }),
        })) }),
        ...(clearable === true && { clearable }), ...(authorized === true && { authorized }),
        ...(backup === true && { backup }), ...(backedUp === true && { backedUp }),
        ...(count(total) && total > 0 && { total }), ...(count(detached) && detached > 0 && { detached }) };
    }
  }
  if (state.startsWith('rebuild_inspect')) {
    if (operation !== 'rebuildinspect') return mtprotoResult('unavailable');
    if (state === 'rebuild_inspect') {
      const { expected, local, backup, backupIssue } = extra.report ?? {};
      const validSide = side => side && [side.recorded, side.present, side.extra].every(number =>
        nonnegative(number) !== undefined && number <= rebuildPublicationLimit) &&
        side.recorded <= expected && side.present <= side.recorded &&
        Array.isArray(side.missing) && side.missing.length === side.recorded - side.present &&
        side.missing.every(forumId) && new Set(side.missing).size === side.missing.length;
      if (!Number.isInteger(expected) || expected < 1 || expected > rebuildPublicationLimit ||
          !validSide(local) || (backup !== undefined && !validSide(backup))) return mtprotoResult('unavailable');
      const safe = ({ recorded, present, missing, extra }) => ({ recorded, present, missing, extra });
      const issue = !backup && mirrorIssue(backupIssue);
      body.report = { expected, local: safe(local), ...(backup && { backup: safe(backup) }), ...(issue && { backupIssue: issue }) };
      if (jobToken(extra.job)) body.job = extra.job;
    } else if (state === 'rebuild_inspect_unreadable') {
      const issue = mirrorIssue(extra.issue);
      if (issue) body.issue = issue;
    }
  }
  if (state === 'rebuild_prepare' || state === 'rebuild_prepare_idle' || state === 'rebuild_prepare_conflict') {
    if (!['rebuildprepare', 'rebuildpreparestatus'].includes(operation)) return mtprotoResult('unavailable');
    if (state === 'rebuild_prepare') {
      if (!forumLetter(extra.preparation?.letter) || !['reading', 'ready', 'blocked'].includes(extra.preparation.phase)) {
        return mtprotoResult('unavailable');
      }
      body.preparation = extra.preparation;
    }
  }
  if (state === 'rebuild_prepare_blocked' && ['drive', 'reference'].includes(extra.reason)) body.reason = extra.reason;
  if (['rebuild_suspend_requested', 'rebuild_suspend_conflict'].includes(state) && operation !== 'rebuildsuspend') {
    return mtprotoResult('unavailable');
  }
  if (state === 'rebuild_suspended' && operation !== 'rebuildnext') return mtprotoResult('unavailable');
  if (state === 'rebuild_audit') {
    const value = extra.audit;
    if (operation !== 'rebuildaudit' || !value || !['expected', 'actual', 'matched'].every(key =>
        Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= rebuildPublicationLimit) ||
        value.matched > Math.min(value.expected, value.actual) || !['missing', 'unexpected', 'order', 'changed', 'sources'].every(key =>
          Array.isArray(value[key]) && value[key].length <= rebuildPublicationLimit && value[key].every(forumId)) ||
        !['sheets', 'covers', 'preserve'].every(key => Array.isArray(value[key]) && value[key].length <= rebuildPublicationLimit &&
          value[key].every(forumId))) return mtprotoResult('unavailable');
    body.audit = Object.fromEntries(['expected', 'actual', 'matched', 'missing', 'unexpected', 'order', 'changed',
      'sources', 'sheets', 'covers', 'preserve'].map(key => [key, value[key]]));
  }
  if (['rebuild_promoted', 'rebuild_promote_blocked'].includes(state) && operation !== 'rebuildpromote') {
    return mtprotoResult('unavailable');
  }
  if (state.startsWith('rebuild_topic_') && operation !== 'rebuilddestinations') return mtprotoResult('unavailable');
  if (state.startsWith('rebuild_cleanup_') && !['rebuildcleanuppreview', 'rebuildcleanup'].includes(operation)) {
    return mtprotoResult('unavailable');
  }
  if (state.startsWith('rebuild_clear_') && !['rebuildtopicclearpreview', 'rebuildtopicclear'].includes(operation)) {
    return mtprotoResult('unavailable');
  }
  const publications = value => Number.isInteger(value) && value >= 0 && value <= rebuildPublicationLimit;
  if (state.startsWith('rebuild_letter_')) {
    if (state === 'rebuild_letter_review') {
      const reasons = ['unavailable', 'history', 'receipt', 'copies', 'reference', 'content', 'unique', 'permission', 'settled', 'draft'];
      if (operation !== 'rebuildletterreview' || !forumLetter(extra.letter) ||
          (extra.reason !== undefined ? !reasons.includes(extra.reason) || extra.approval !== undefined : !approvalToken(extra.approval)) ||
          !Array.isArray(extra.topics) || extra.topics.length > 24 || extra.topics.some(topic =>
            !['main', 'backup'].includes(topic?.group) || !forumId(topic.id) || topic.id === 1 ||
            typeof topic.title !== 'string' || !publications(topic.total) || typeof topic.selected !== 'boolean' ||
            (topic.unread !== undefined && (topic.unread !== true || topic.total !== 0 || extra.reason !== 'history')))) {
        return mtprotoResult('unavailable');
      }
      body.letter = extra.letter;
      if (extra.reason) body.reason = extra.reason;
      if (extra.approval) body.approval = extra.approval;
      body.topics = extra.topics.map(({ group, id, title, total, selected, unread }) =>
        ({ group, id, title: title.slice(0, 128), total, selected, ...(unread && { unread: true }) }));
      if (extra.comparison !== undefined) {
        const { missingMain, missingBackup, examples, unidentified } = extra.comparison ?? {};
        const validCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 24 * rebuildPublicationLimit;
        if (!validCount(missingMain) || !validCount(missingBackup) || typeof unidentified !== 'boolean' ||
            !Array.isArray(examples) || examples.length > 40 || examples.some(row =>
              !['main', 'backup'].includes(row?.group) || !channelId(row.channelId) || !forumId(row.postId) ||
              !forumId(row.topicId) || row.postId <= row.topicId || typeof row.filename !== 'string' ||
              typeof row.main !== 'boolean' || typeof row.backup !== 'boolean' || (!row.main && !row.backup) ||
              !body.topics.some(topic => topic.group === row.group && topic.id === row.topicId))) return mtprotoResult('unavailable');
        body.comparison = { missingMain, missingBackup, unidentified, examples: examples.map(row => ({
          group: row.group, channelId: row.channelId, topicId: row.topicId, postId: row.postId,
          filename: row.filename.slice(0, 512), main: row.main, backup: row.backup,
        })) };
      }
      if (extra.issues !== undefined) {
        const kinds = ['name', 'order', 'cover', 'repeated', 'letter', 'duplicate'];
        if (!Array.isArray(extra.issues) || extra.issues.length > 2 * kinds.length || extra.issues.some(row =>
          !kinds.includes(row?.kind) || !body.topics.some(topic => topic.group === row.group && topic.id === row.topicId) ||
          !publications(row.total) || !row.total || !Array.isArray(row.examples) || row.examples.length > 12 ||
          row.examples.some(value => typeof value !== 'string'))) return mtprotoResult('unavailable');
        body.issues = extra.issues.map(row => ({ group: row.group, topicId: row.topicId, kind: row.kind, total: row.total,
          examples: row.examples.map(value => value.slice(0, 256)) }));
      }
      if (extra.replaced !== undefined) {
        if (!Array.isArray(extra.replaced) || extra.replaced.length > 500 || extra.replaced.some(row =>
          typeof row?.old !== 'string' || typeof row.next !== 'string')) return mtprotoResult('unavailable');
        body.replaced = extra.replaced.map(row => ({ old: row.old.slice(0, 200), next: row.next.slice(0, 200) }));
      }
      if (extra.coverage !== undefined) {
        if (!['complete', 'updated'].includes(extra.coverage) || !body.comparison ||
            body.comparison.missingMain || body.comparison.missingBackup || body.comparison.unidentified ||
            (extra.reason && !['settled', 'permission'].includes(extra.reason))) return mtprotoResult('unavailable');
        body.coverage = extra.coverage;
      }
    } else {
      if (operation !== 'rebuildletterapply') return mtprotoResult('unavailable');
      if (state !== 'rebuild_letter_changed') {
        if (!Number.isInteger(extra.removed) || !Number.isInteger(extra.total) || extra.removed < 0 ||
            extra.total < 0 || extra.total > 12 || extra.removed > extra.total || (state === 'rebuild_letter_done' && extra.removed !== extra.total)) {
          return mtprotoResult('unavailable');
        }
        body.removed = extra.removed;
        body.total = extra.total;
      }
    }
  }
  if (state === 'rebuild_clear_preview') {
    if (operation !== 'rebuildtopicclearpreview' || !approvalToken(extra.approval) || !forumLetter(extra.letter) ||
        !forumId(extra.topicId) || typeof extra.title !== 'string' || !publications(extra.total) ||
        (!extra.total && extra.promote !== true) || !publications(extra.files) || extra.files > extra.total ||
        (extra.corrected !== undefined && (!forumId(extra.corrected?.id) || typeof extra.corrected.title !== 'string'))) {
      return mtprotoResult('unavailable');
    }
    Object.assign(body, { approval: extra.approval, letter: extra.letter, topicId: extra.topicId,
      title: extra.title.slice(0, 128), total: extra.total, files: extra.files,
      ...(extra.corrected && { corrected: { id: extra.corrected.id, title: extra.corrected.title.slice(0, 128) },
        promote: extra.promote === true }) });
  }
  if (state === 'rebuild_clear_blocked' && ['unavailable', 'permission', 'not_letter', 'no_rebuild', 'backup_missing',
    'history', 'empty', 'uncopied', 'changed', 'replacement_missing', 'not_corrected'].includes(extra.reason)) {
    body.reason = extra.reason;
    if (['uncopied', 'not_corrected'].includes(extra.reason) && publications(extra.missingCount) && Array.isArray(extra.missing)) {
      body.missingCount = extra.missingCount;
      body.missing = extra.missing.slice(0, 10).map(name => String(name).slice(0, 120));
    }
  }
  if (['rebuild_clear_done', 'rebuild_clear_partial'].includes(state)) {
    if (operation !== 'rebuildtopicclear' || !publications(extra.deleted) || !publications(extra.total) ||
        (!extra.total && typeof extra.promoted !== 'boolean') || extra.deleted > extra.total || (state === 'rebuild_clear_done' && extra.deleted !== extra.total)) {
      return mtprotoResult('unavailable');
    }
    body.deleted = extra.deleted;
    body.total = extra.total;
    if (typeof extra.promoted === 'boolean') body.promoted = extra.promoted;
  }
  if (state === 'rebuild_topic_ready') {
    const topic = extra.topic;
    if (!topic || !forumId(topic.id) || typeof topic.title !== 'string' || !topic.title ||
        !preciseId(extra.channelId)) return mtprotoResult('unavailable');
    body.topic = { id: topic.id, title: topic.title.slice(0, 128) };
    body.channelId = extra.channelId;
  }
  if (state === 'rebuild_topic_blocked' && ['permission', 'unconfigured', 'incomplete', 'ambiguous', 'closed', 'occupied', 'unverified']
    .includes(extra.reason)) body.reason = extra.reason;
  if (state === 'rebuild_cleanup_preview') {
    if (operation !== 'rebuildcleanuppreview' || !approvalToken(extra.approval) ||
        !forumLetter(extra.letter) ||
        !Array.isArray(extra.topics) || !extra.topics.length || extra.topics.length > 2 ||
        extra.topics.some(topic => !forumId(topic?.id) || typeof topic.title !== 'string' ||
          !Array.isArray(topic.ids) || !topic.ids.length || topic.ids.length > rebuildPublicationLimit ||
          new Set(topic.ids).size !== topic.ids.length || topic.ids.some(id => !forumId(id) || id <= topic.id))) {
      return mtprotoResult('unavailable');
    }
    body.approval = extra.approval;
    body.letter = extra.letter;
    if (extra.closeOriginal === true) body.closeOriginal = true;
    body.topics = extra.topics.map(({ id, title, ids }) => ({ id, title: title.slice(0, 300), ids }));
  }
  if (['rebuild_cleanup_done', 'rebuild_cleanup_partial'].includes(state)) {
    if (operation !== 'rebuildcleanup' || !Number.isInteger(extra.deleted) || !Number.isInteger(extra.total) ||
        extra.total < 1 || extra.total > rebuildPublicationLimit || extra.deleted < 0 || extra.deleted > extra.total ||
        (state === 'rebuild_cleanup_done' && extra.deleted !== extra.total)) return mtprotoResult('unavailable');
    body.deleted = extra.deleted;
    body.total = extra.total;
    if (state === 'rebuild_cleanup_done' && ['closed', 'occupied', 'unverified'].includes(extra.originalTopic)) {
      body.originalTopic = extra.originalTopic;
    }
  }
  if (['rebuildpreview', 'rebuildapprove', 'rebuildstatus'].includes(operation) && state === 'mirror_progress' && extra.queued === true) body.queued = true;
  // Only the authenticated, read-only queue route may disclose an activity or its pinned plan.
  if (state === 'rebuild_queue' && operation !== 'rebuildqueue') return mtprotoResult('unavailable');
  if (operation === 'rebuildqueue' && ['rebuild_queue', 'mirror_idle'].includes(state)) {
    const activity = queueActivity(extra.activity);
    const selection = state === 'rebuild_queue' ? organizationInput('rebuildstatus', extra.selection) : null;
    if (state === 'rebuild_queue' && !activity && !selection?.order) return mtprotoResult('unavailable');
    if (activity) body.activity = activity;
    if (selection?.order) body.selection = selection;
  }
  if (state === 'catalog_captions') {
    if (operation !== 'catalogcaptions') return mtprotoResult('unavailable');
    body.results = catalogCaptionResponse(extra.results);
    if (!body.results) return mtprotoResult('unavailable');
  }
  if (state === 'covers_removed') {
    if (operation !== 'covercleanup' || !Number.isInteger(extra.removed) || extra.removed < 0 || extra.removed > 20) {
      return mtprotoResult('unavailable');
    }
    body.removed = extra.removed;
  }
  if (state === 'inventory') {
    const safe = overview(extra.inventory);
    if (!safe) return mtprotoResult('unavailable');
    body.inventory = safe;
  }
  if (state === 'forum_topics' || state === 'forum_page') {
    body.forum = forumResponse(state, extra.forum);
    if (!body.forum) return mtprotoResult('unavailable');
  }
  if (['mirror_ineligible', 'mirror_changed', 'mirror_recovery', 'rebuild_resume_conflict'].includes(state)) {
    const issue = mirrorIssue(extra.issue);
    if (issue) body.issue = issue;
  }
  if (['mirror_preview', 'mirror_progress', 'mirror_done'].includes(state) ||
      (state === 'mirror_recovery' && extra.mirror)) {
    body.mirror = mirrorResponse(state, extra.mirror, (isRebuildOperation(operation) || operation === 'rebuildcheck') ? rebuildPublicationLimit : undefined);
    if (!body.mirror) return mtprotoResult('unavailable');
  }
  // The destinations of a letter that still hold posts: they must be emptied before it is written.
  if (['mirror_ineligible', 'mirror_changed'].includes(state) && Array.isArray(extra.occupied)) {
    const occupied = extra.occupied.filter(side => ['local', 'destination'].includes(side));
    if (occupied.length === extra.occupied.length && occupied.length <= 2 && new Set(occupied).size === occupied.length) body.occupied = occupied;
  }
  if (state === 'stage_preview') {
    body.stage = stagingPreview(extra.stage);
    if (!body.stage) return mtprotoResult('unavailable');
  }
  if (state === 'stage_done') {
    const copies = extra.copies;
    if (!Array.isArray(copies) || copies.length !== 3 || new Set(copies.map(copy => copy?.sourceId)).size !== 3 ||
        copies.some((copy, index) => !copy || !messageId(copy.sourceId) || !messageId(copy.destinationId) ||
          (index && copy.destinationId <= copies[index - 1].destinationId))) return mtprotoResult('unavailable');
    body.copies = copies.map(({ sourceId, destinationId }) => ({ sourceId, destinationId }));
  }
  if (state === 'rate_limited' && Number.isInteger(extra.retryAfter) && extra.retryAfter > 0 && extra.retryAfter <= 2_147_483_647) {
    body.retryAfter = extra.retryAfter;
    if ((isOrganizationOperation(operation) || isRebuildMaintenance(operation) || operation === 'rebuildinspect') && Number.isSafeInteger(extra.retryAt) && extra.retryAt > 0) body.retryAt = extra.retryAt;
  }
  return Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    ...(body.retryAfter ? { 'Retry-After': String(body.retryAfter) } : {}),
  } });
}
