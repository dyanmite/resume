import { beforeEach, describe, expect, it } from 'vitest';
import { handleRole, handleSync } from '../server/handler';
import { MemoryStore } from '../server/store';
import { encodeHlc } from '../src/shared/hlc';
import type { DocOp, Intent, SyncRequest } from '../src/shared/types';

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

const req = (p: Partial<SyncRequest>): SyncRequest => ({ ws: 'test1234', device: 'dev_aaaa', since: 0, ops: [], intents: [], ...p });
const intent = (p: Partial<Intent>): Intent => ({
  key: 'in_' + Math.random().toString(36).slice(2, 10),
  type: 'publish',
  dashId: 'd_q3apac',
  needs: 'owner',
  createdAt: 0,
  device: 'dev_aaaa',
  status: 'pending',
  ...p,
});

describe('sync handler', () => {
  it('seeds a new workspace exactly once', async () => {
    const a = await handleSync(store, req({}));
    const b = await handleSync(store, req({ device: 'dev_bbbb' }));
    expect(a.ops.length).toBeGreaterThan(50);
    expect(b.cursor).toBe(a.cursor);
  });

  it('relays ops between devices using the cursor', async () => {
    const first = await handleSync(store, req({}));
    const op: DocOp = { id: 'op_1', dashId: 'd_q3apac', target: 'w_refunds', field: 'title', value: 'Refunds', hlc: encodeHlc(Date.now(), 0, 'dev_aaaa'), base: null, device: 'dev_aaaa' };
    await handleSync(store, req({ since: first.cursor, ops: [op] }));
    const b = await handleSync(store, req({ device: 'dev_bbbb', since: first.cursor }));
    expect(b.ops.map((o) => o.id)).toEqual(['op_1']);
  });

  it('runs an intent exactly once even if it is replayed', async () => {
    await handleSync(store, req({}));
    const i = intent({ type: 'publish' });
    const r1 = await handleSync(store, req({ intents: [i] }));
    const r2 = await handleSync(store, req({ intents: [i] }));
    const r3 = await handleSync(store, req({ intents: [i] }));
    expect([r1, r2, r3].map((r) => r.intentResults[i.key].status)).toEqual(['done', 'done', 'done']);
    const { ops } = await store.readOps('test1234', 0);
    expect(ops.filter((o) => o.field === 'publishedAt')).toHaveLength(1);
  });

  it('quarantines an intent when the role was revoked before replay', async () => {
    await handleSync(store, req({}));
    await handleRole(store, { ws: 'test1234', role: 'viewer' });
    const i = intent({ type: 'share', needs: 'editor', payload: { recipients: ['Priya Raman'] } });
    const r = await handleSync(store, req({ intents: [i] }));
    expect(r.intentResults[i.key].status).toBe('quarantined');
    const { ops } = await store.readOps('test1234', 0);
    expect(ops.some((o) => o.field === 'lastShare')).toBe(false);
  });

  it('holds a delete when another device edited the widget after it was queued', async () => {
    const first = await handleSync(store, req({}));
    const seenHlc = first.ops.filter((o) => o.target === 'w_refunds').map((o) => o.hlc).sort().pop()!;
    const edit: DocOp = { id: 'op_b', dashId: 'd_q3apac', target: 'w_refunds', field: 'title', value: 'Refunds (checked)', hlc: encodeHlc(Date.now(), 0, 'dev_bbbb'), base: seenHlc, device: 'dev_bbbb' };
    await handleSync(store, req({ device: 'dev_bbbb', ops: [edit] }));
    const del = intent({ type: 'deleteWidget', widgetId: 'w_refunds', needs: 'editor', assumes: { widgetHlc: seenHlc } });
    const r = await handleSync(store, req({ intents: [del] }));
    expect(r.intentResults[del.key].status).toBe('held');
    const confirmed = await handleSync(store, req({ intents: [{ ...del, confirmed: true }] }));
    expect(confirmed.intentResults[del.key].status).toBe('done');
  });

  it('scrubs secrets on the server too', async () => {
    const op: DocOp = { id: 'op_s', dashId: 'd_q3apac', target: 'w_refunds', field: 'title', value: 'key ' + ['sk', 'live', '51HqLyjWDarjtT1zdp7dc'].join('_'), hlc: encodeHlc(Date.now(), 0, 'dev_aaaa'), base: null, device: 'dev_aaaa' };
    await handleSync(store, req({ ops: [op] }));
    const { ops } = await store.readOps('test1234', 0);
    expect(JSON.stringify(ops)).not.toContain(['sk', 'live', '51HqLyjWDarjtT1zdp7dc'].join('_'));
  });

  it('rejects malformed workspace codes', async () => {
    await expect(handleSync(store, req({ ws: '../../etc' }))).rejects.toThrow('invalid workspace');
  });
});
