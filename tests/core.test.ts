import { describe, expect, it } from 'vitest';
import { applyOp, createDoc, materialize } from '../src/shared/doc';
import { Clock, encodeHlc } from '../src/shared/hlc';
import { looksSecret, REDACTED, scrubValue } from '../src/shared/privacy';
import { seedOps } from '../src/shared/seed';
import type { DocOp, WizardState } from '../src/shared/types';
import { maxValidStep, mergeWorkflow } from '../src/shared/workflow';

const op = (p: Partial<DocOp> & Pick<DocOp, 'id' | 'hlc' | 'device'>): DocOp => ({
  dashId: 'd1',
  target: 'w1',
  field: 'title',
  value: 'x',
  base: null,
  ...p,
});

describe('HLC', () => {
  it('stays monotonic when the wall clock goes backwards', () => {
    let t = 1000;
    const c = new Clock('a', () => t);
    const h1 = c.tick();
    t = 500; // clock jumped back
    const h2 = c.tick();
    expect(h2 > h1).toBe(true);
  });
  it('orders after a received remote timestamp even if the local clock is behind', () => {
    const c = new Clock('a', () => 1000);
    c.receive(encodeHlc(5000, 3, 'b'));
    expect(c.tick() > encodeHlc(5000, 3, 'b')).toBe(true);
  });
});

describe('L1 document merge', () => {
  const seed = op({ id: 's', hlc: encodeHlc(1, 0, 'seed'), device: 'seed', value: 'Revenue' });

  it('converges to the same value regardless of arrival order', () => {
    const a = op({ id: 'a', hlc: encodeHlc(10, 0, 'A'), device: 'A', base: seed.hlc, value: 'Revenue (A)' });
    const b = op({ id: 'b', hlc: encodeHlc(11, 0, 'B'), device: 'B', base: seed.hlc, value: 'Revenue (B)' });
    const d1 = createDoc();
    [seed, a, b].forEach((o) => applyOp(d1, o));
    const d2 = createDoc();
    [b, seed, a].forEach((o) => applyOp(d2, o));
    expect(d1.regs.get('d1|w1|title')!.value).toBe('Revenue (B)');
    expect(d2.regs.get('d1|w1|title')!.value).toBe('Revenue (B)');
  });

  it('flags a conflict when two devices edit the same field from the same base', () => {
    const doc = createDoc();
    applyOp(doc, seed);
    applyOp(doc, op({ id: 'a', hlc: encodeHlc(10, 0, 'A'), device: 'A', base: seed.hlc, value: 'A' }));
    applyOp(doc, op({ id: 'b', hlc: encodeHlc(11, 0, 'B'), device: 'B', base: seed.hlc, value: 'B' }));
    expect(doc.regs.get('d1|w1|title')!.conflict).toBeDefined();
  });

  it('does not flag sequential edits (B saw A first)', () => {
    const doc = createDoc();
    const a = op({ id: 'a', hlc: encodeHlc(10, 0, 'A'), device: 'A', base: seed.hlc, value: 'A' });
    applyOp(doc, seed);
    applyOp(doc, a);
    applyOp(doc, op({ id: 'b', hlc: encodeHlc(11, 0, 'B'), device: 'B', base: a.hlc, value: 'B' }));
    expect(doc.regs.get('d1|w1|title')!.conflict).toBeUndefined();
  });

  it('a resolution op that saw both sides clears the conflict', () => {
    const doc = createDoc();
    const a = op({ id: 'a', hlc: encodeHlc(10, 0, 'A'), device: 'A', base: seed.hlc, value: 'A' });
    const b = op({ id: 'b', hlc: encodeHlc(11, 0, 'B'), device: 'B', base: seed.hlc, value: 'B' });
    [seed, a, b].forEach((o) => applyOp(doc, o));
    applyOp(doc, op({ id: 'r', hlc: encodeHlc(12, 0, 'A'), device: 'A', base: b.hlc, value: 'A' }));
    const reg = doc.regs.get('d1|w1|title')!;
    expect(reg.conflict).toBeUndefined();
    expect(reg.value).toBe('A');
  });

  it('applying the same op twice is a no-op (idempotent)', () => {
    const doc = createDoc();
    expect(applyOp(doc, seed)).toBe(true);
    expect(applyOp(doc, seed)).toBe(false);
  });

  it('materializes the seed workspace', () => {
    const doc = createDoc();
    seedOps().forEach((o) => applyOp(doc, o));
    const m = materialize(doc);
    expect(Object.keys(m.dashboards)).toHaveLength(3);
    expect(m.dashboards.d_q3apac.widgets.map((w) => w.title)).toContain('Revenue by month');
  });
});

describe('N5 privacy filter', () => {
  it('drops secret-named keys and redacts credential-looking values', () => {
    const out = scrubValue({ apiKey: 'abc', title: ['sk', 'live', '51HqLyjWDarjtT1zdp7dc'].join('_'), note: 'Q3 numbers', password: 'x' });
    expect(out).toEqual({ title: REDACTED, note: 'Q3 numbers' });
  });
  it('redacts real card numbers but keeps our HLC timestamps', () => {
    expect(looksSecret('4242 4242 4242 4242')).toBe(true);
    expect(looksSecret(encodeHlc(1796126394900, 3, 'dev_abc123'))).toBe(false);
    expect(looksSecret('Order 1234567890123')).toBe(false); // fails Luhn
  });
  it('catches JWTs and GitHub tokens', () => {
    expect(looksSecret('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U')).toBe(true);
    expect(looksSecret('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')).toBe(true);
  });
});

describe('L3 workflow merge', () => {
  const wf = (step: 1 | 2 | 3 | 4, data: WizardState['data'], updatedAt = 1): WizardState => ({ dashId: 'd1', step, data, startedAt: 0, updatedAt });
  const full = { kind: 'bar' as const, source: 'ledger' as const, title: 'T', metric: 'revenue' as const, groupBy: 'month' as const };

  it('cannot land on a step whose inputs are missing', () => {
    expect(maxValidStep({})).toBe(1);
    expect(maxValidStep({ kind: 'bar' })).toBe(2);
    expect(mergeWorkflow(null, wf(4, { kind: 'bar' })).result!.step).toBe(2);
  });
  it('furthest valid step wins', () => {
    const r = mergeWorkflow(wf(2, { kind: 'bar', source: 'ledger' }), wf(4, full));
    expect(r.result!.step).toBe(4);
  });
  it('reports a branch when the two devices chose different types', () => {
    expect(mergeWorkflow(wf(2, { kind: 'bar' }), wf(2, { kind: 'line' })).branched).toBe(true);
  });
});
