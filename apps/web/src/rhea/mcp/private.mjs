import { admission } from './admission.mjs';
import { DriveError } from '../drive-files.mjs';
import { durableId } from './drive-link.mjs';
import { previewGrants, setPreviewGrant } from './illustrations.mjs';
import { mobileDriveConfiguration } from './full-drive-config.mjs';
import { proposals } from './proposals.mjs';
import { acceptsRedirect, configuration, digest, proofDigest, secretValue, timestamp } from './security.mjs';
import { instanceAudit, storage } from './storage.mjs';

const proofFor = (cfg, id, actor, session, nonce) => proofDigest(cfg.secret, JSON.stringify(['private-consent', id, actor, session?.account ?? '', session?.linkId ?? '', nonce]));
const comparable = value => typeof value === 'string' && secretValue(value);

export function privateMcp(env, origin) {
  const cfg = configuration(env);
  if (!cfg || cfg.approval !== origin) return null;
  const db = storage(cfg);
  const access = admission(cfg);
  const clientLabel = id => cfg.clients.get(id)?.label;
  const actorTag = actor => digest(cfg.secret + ':audit:' + actor);

  async function review(id, actor, session, nonce) {
    const pending = await db.pending(id, actor, nonce);
    const client = cfg.clients.get(pending?.client);
    if (!client || !cfg.names.validScope(pending.scope) || !await access.permits(actor, pending.client)) return null;
    const canOrganize = Boolean(access.listed(actor) && cfg.google && session?.linkId && client.organize);
    const canPropose = access.listed(actor) && client.propose && pending.scope === cfg.names.readPropose;
    const canUpload = canOrganize && client.upload;
    const callback = new URL(pending.redirect);
    return { id, client: client.label, label: pending.label, redirectOrigin: callback.origin,
      redirectPath: callback.pathname, canOrganize, canPropose, canUpload,
      account: access.listed(actor) || session?.linkId ? session?.name ?? null : null,
      proof: await proofFor(cfg, id, actor, session, nonce) };
  }

  async function approve(input, actor, session, nonce) {
    const { id, accepted, proof, organize, propose, upload } = input ?? {};
    if (typeof accepted !== 'boolean' || !comparable(proof) || [organize, propose, upload].filter(value => value === true).length > 1) return null;
    const pending = await db.pending(id, actor, nonce);
    const client = cfg.clients.get(pending?.client);
    if (!client || !cfg.names.validScope(pending.scope) || !acceptsRedirect(client, pending.redirect) || !await access.permits(actor, pending.client) ||
        proof !== await proofFor(cfg, id, actor, session, nonce)) return null;
    if (accepted && (!session?.token || typeof session.account !== 'string' || session.exp <= timestamp() + 30 ||
        (!access.listed(actor) && !session.linkId))) return { reconnect: true };
    if (organize === true && (!cfg.google || !session?.linkId || !client.organize)) return null;
    if (upload === true && (!cfg.google || !session?.linkId || !client.upload)) return null;
    if (propose === true && (!client.propose || pending.scope !== cfg.names.readPropose)) return null;
    const approvedScope = upload === true ? cfg.names.organizeUpload : organize === true ? cfg.names.readOrganize :
      propose === true ? cfg.names.readPropose : cfg.names.scope.read;
    if (accepted && !await access.permits(actor, pending.client, approvedScope, Boolean(session?.linkId))) return null;
    const result = await db.approve(id, actor, session, accepted, approvedScope, nonce);
    if (result) await db.audit({ actor: await actorTag(actor), client: result.client,
      action: 'oauth_user_review', result: !accepted ? 'denied' : upload === true ? 'approved_upload' : organize === true ? 'approved_organization' : 'approved' });
    return result ? { callback: result.callback } : null;
  }

  async function revoke(id, actor) {
    const result = await db.revokeActor(id, actor);
    if (result) await db.audit({ actor: await actorTag(actor), client: result.client, action: 'oauth_revoke', result: 'revoked' });
    return Boolean(result);
  }

  // A display name only; it follows the connection to every device and grants nothing.
  async function rename(id, actor, label) {
    const name = String(label ?? '').replace(/\p{Cc}/gu, ' ').trim().slice(0, 60);
    return Boolean(await db.renameActor(id, actor, name || null));
  }

  // Looking through Illusts uses the owner's full Drive, so only the private owner can switch it on.
  const previewOwner = actor => cfg.policy.mode === 'private' && access.owner(actor) && Boolean(mobileDriveConfiguration(env, actor));

  async function previews(id, actor, allowed) {
    if (!previewOwner(actor) || typeof allowed !== 'boolean' || !(await db.grants(actor)).some(grant => grant.id === id)) return null;
    await setPreviewGrant(cfg.db, actor, id, allowed);
    await db.audit({ actor: await actorTag(actor), client: '', action: allowed ? 'preview_allowed' : 'preview_removed', result: 'succeeded' });
    return { allowed };
  }

  async function state(actor) {
    const clients = [];
    for (const [id, client] of cfg.clients) {
      if (await access.permits(actor, id) || access.owner(actor)) clients.push({ id, label: client.label, provider: client.provider,
        auth: client.secretHash ? 'client_secret_post' : 'none' });
    }
    const owner = access.owner(actor);
    const actorHash = await actorTag(actor);
    const link = cfg.google ? await cfg.db.prepare(`SELECT link_id, sealed IS NOT NULL AS connected,
      EXISTS(SELECT 1 FROM rhea_drive_links other WHERE other.account=l.account AND other.actor<>l.actor AND other.sealed IS NOT NULL)
      AS duplicate_account FROM rhea_drive_links l WHERE actor=?`).bind(actor).first() : null;
    const viewing = previewOwner(actor) ? await previewGrants(cfg.db, actor) : null;
    return {
      mode: cfg.policy.mode, configured: cfg.policy.configured, owner, clients, subject: actor,
      namespace: cfg.names.namespace,
      recentConnections: owner ? (await db.events(await instanceAudit(cfg))).map(event => event.created) : [],
      drive: cfg.persistent && !cfg.google ? 'misconfigured' : link?.connected ? (link.duplicate_account ? 'account_conflict' : 'connected') :
        link?.link_id ? 'reauthorization_required' : cfg.google ? 'disconnected' : 'disabled',
      canRedeemInvite: Boolean(cfg.google) && cfg.policy.mode === 'invite' && !access.listed(actor),
      identities: owner ? [...cfg.policy.owners, ...cfg.policy.allowed] : [],
      invites: await access.invites(actor),
      events: (await db.events(actorHash)).map(({ client, ...event }) => ({ ...event, client: clientLabel(client) })),
      grants: (await db.grants(actor)).map(({ id, client, scope, expires, google, label, last_activity, active }) => ({
        id, client: clientLabel(client) ?? 'Olympus', provider: cfg.clients.get(client)?.provider, scope, expires, label,
        lastActivity: last_activity, active, persistent: Boolean(durableId(google)),
        ...(viewing ? { previews: viewing.has(id) } : {}),
      })),
    };
  }

  async function revokeAll(actor, global) {
    if (global && !access.owner(actor)) return false;
    if (global) await db.revokeAll();
    else await db.disconnectActor(actor);
    await db.audit({ actor: await actorTag(actor), client: '', action: global ? 'oauth_revoke_global' : 'oauth_revoke_all', result: 'revoked' });
    return true;
  }

  async function start(actor, input) {
    if (!await access.permits(actor, input?.client)) return null;
    if (!await db.rate('start:' + actor, 30, 3600)) {
      throw new DriveError(429, 'Limite de preparações por hora atingido. Tente novamente na próxima hora.', 'mcp_start_rate_limit');
    }
    return access.start(actor, input.client, input.label);
  }

  async function invite(actor, input) {
    if (!await db.rate('invite:' + actor, 12)) return null;
    if (input?.action === 'create') {
      const invite = await access.createInvite(actor, input.subject, input.client);
      if (invite) await db.audit({ actor: await actorTag(actor), client: input.client, action: 'invite_created', result: 'succeeded' });
      return invite;
    }
    if (input?.action === 'redeem') {
      const accepted = await access.redeemInvite(actor, input.code);
      if (accepted) await db.audit({ actor: await actorTag(actor), client: '', action: 'invite_redeemed', result: 'succeeded' });
      return { accepted };
    }
    if (input?.action === 'revoke') {
      const revoked = await access.revokeInvite(actor, input.subject, input.client);
      if (revoked) await db.audit({ actor: await actorTag(actor), client: input.client, action: 'invite_revoked', result: 'revoked' });
      return { revoked };
    }
    return null;
  }

  return { endpoint: cfg.resource, review, approve, revoke, rename, revokeAll, start, invite, state, previews, proposals: proposals(cfg) };
}
