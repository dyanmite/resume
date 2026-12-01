/**
 * The one sync endpoint. Each call does, in order:
 *  1. seed a brand-new workspace (once, atomically)
 *  2. append the device's new document ops
 *  3. store the device's session snapshot (L2–L7 state)
 *  4. replay the device's queued intents (L7) with permission + precondition checks
 *  5. return every op since the device's cursor, plus all devices' sessions
 */
import { latestWidgetOp } from '../src/shared/doc.js';
import { decodeHlc, encodeHlc } from '../src/shared/hlc.js';
import { scrubValue } from '../src/shared/privacy.js';
import { seedOps } from '../src/shared/seed.js';
import type { DocOp, Intent, IntentResult, Role, SyncRequest, SyncResponse } from '../src/shared/types.js';
import type { Store } from './store.js';

const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };
const WS_RE = /^[a-z0-9]{4,16}$/;
const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;

export class BadRequest extends Error {}

export function validateWs(ws: unknown): string {
  if (typeof ws !== 'string' || !WS_RE.test(ws)) throw new BadRequest('invalid workspace code');
  return ws;
}

function serverHlc(ops: DocOp[], now: number, bump: number) {
  let maxMs = 0;
  let maxCounter = 0;
  for (const op of ops) {
    const d = decodeHlc(op.hlc);
    if (d.ms > maxMs || (d.ms === maxMs && d.counter > maxCounter)) {
      maxMs = d.ms;
      maxCounter = d.counter;
    }
  }
  return now > maxMs ? encodeHlc(now, bump, 'server') : encodeHlc(maxMs, maxCounter + 1 + bump, 'server');
}

export async function handleSync(store: Store, body: SyncRequest, now = Date.now()): Promise<SyncResponse> {
  const ws = validateWs(body?.ws);
  if (typeof body.device !== 'string' || !ID_RE.test(body.device)) throw new BadRequest('invalid device');
  const since = Number.isInteger(body.since) && body.since >= 0 ? body.since : 0;
  const incoming = Array.isArray(body.ops) ? body.ops.slice(0, 500) : [];
  const intents = Array.isArray(body.intents) ? body.intents.slice(0, 50) : [];

  // Only a device with an empty cursor can be seeing a brand-new workspace (saves a Redis call per sync).
  if (since === 0 && (await store.claimSeed(ws))) await store.appendOps(ws, seedOps());

  if (incoming.length) {
    // Defence in depth: scrub again on the server, and force the sender's device id.
    await store.appendOps(ws, incoming.map((op) => ({ ...op, value: scrubValue(op.value), device: body.device })));
  }
  if (body.session && body.session.device === body.device) await store.putSession(ws, scrubValue(body.session));

  const role = await store.getRole(ws);
  const intentResults: Record<string, IntentResult> = {};
  if (intents.length) {
    const { ops: all } = await store.readOps(ws, 0);
    const sessions = await store.getSessions(ws);
    const label = (device: string) => sessions.find((s) => s.device === device)?.deviceLabel ?? 'another device';
    let bump = 0;
    for (const intent of intents) {
      if (typeof intent?.key !== 'string' || !ID_RE.test(intent.key)) continue;
      intentResults[intent.key] = await runIntent(store, ws, intent, body.device, role.role, all, label, () => serverHlc(all, now, bump++), now);
    }
  }

  const { ops, cursor } = await store.readOps(ws, since);
  const sessions = await store.getSessions(ws);
  return { ops, cursor, sessions, role: role.role, roleChangedAt: role.changedAt, intentResults, serverTime: now };
}

async function runIntent(
  store: Store,
  ws: string,
  intent: Intent,
  device: string,
  role: Role,
  all: DocOp[],
  label: (d: string) => string,
  nextHlc: () => string,
  now: number,
): Promise<IntentResult> {
  // Exactly-once: an intent key that already ran returns its stored result.
  const prior = await store.getIntent(ws, intent.key);
  if (prior) return prior;

  // Permission is checked at replay time, not at the time the user clicked.
  const needs: Role = intent.needs in RANK ? intent.needs : 'owner';
  if (RANK[role] < RANK[needs]) {
    return { status: 'quarantined', reason: `Needs ${needs} access. Your role is now ${role}.` };
  }

  const effects: DocOp[] = [];
  const op = (target: string, field: string, value: unknown, base: string | null): DocOp => ({
    id: `srv-${intent.key}-${effects.length}`,
    dashId: intent.dashId,
    target,
    field,
    value,
    hlc: nextHlc(),
    base,
    device: 'server',
  });

  if (intent.type === 'deleteWidget') {
    if (!intent.widgetId) return { status: 'quarantined', reason: 'No widget given.' };
    const latest = latestWidgetOp(all, intent.dashId, intent.widgetId);
    const existsOp = all
      .filter((o) => o.dashId === intent.dashId && o.target === intent.widgetId && o.field === 'exists')
      .sort((a, b) => (a.hlc < b.hlc ? 1 : -1))[0];
    if (!latest || existsOp?.value !== true) {
      await store.claimIntent(ws, intent.key, { status: 'done', reason: 'Widget was already deleted.' });
      return { status: 'done', reason: 'Widget was already deleted.' };
    }
    // Precondition: nobody else edited the widget after this device last saw it.
    const assumed = intent.assumes?.widgetHlc ?? '';
    if (!intent.confirmed && latest.hlc > assumed && latest.device !== device && latest.device !== 'seed') {
      return { status: 'held', reason: `Edited on ${label(latest.device)} after you queued this delete.` };
    }
    effects.push(op(intent.widgetId, 'exists', false, latest.hlc));
  } else if (intent.type === 'publish') {
    effects.push(op('dash', 'publishedAt', now, null));
  } else if (intent.type === 'share') {
    const to = Array.isArray(intent.payload?.recipients) ? (intent.payload!.recipients as unknown[]).map(String).slice(0, 20) : [];
    effects.push(op('dash', 'lastShare', { to, at: now, message: scrubValue(String(intent.payload?.message ?? '')).slice(0, 280) }, null));
  } else {
    return { status: 'quarantined', reason: 'Unknown action.' };
  }

  const result: IntentResult = { status: 'done' };
  if (await store.claimIntent(ws, intent.key, result)) {
    await store.appendOps(ws, effects);
    all.push(...effects);
    return result;
  }
  return (await store.getIntent(ws, intent.key)) ?? result;
}

export async function handleRole(store: Store, body: { ws: string; role: Role }) {
  const ws = validateWs(body?.ws);
  if (!(body.role in RANK)) throw new BadRequest('invalid role');
  return store.setRole(ws, body.role);
}
