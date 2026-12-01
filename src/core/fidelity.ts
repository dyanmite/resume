/**
 * N4 — Restoration Fidelity Score.
 * After a restore we check the *rendered page* (not our own state object)
 * against what was captured: is the right route open, the wizard on the
 * right step with the same inputs, the same widget selected and in view,
 * the drafts and the half-done dialog back on screen?
 * fidelity = restored fields ÷ captured fields, per layer.
 */
import type { SessionSnapshot } from '../shared/types';
import type { FidelityRow } from './engine';

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const css = (s: string) => CSS.escape(s);

function fieldValue(key: string): string | null {
  const el = q(`[data-resume-key="${css(key)}"]`);
  if (!el) return null;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value;
  return el.getAttribute('data-resume-value');
}

function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
}

export function verifyRestore(expected: SessionSnapshot, isCacheFresh: (key: string, hash: string) => boolean): FidelityRow[] {
  const rows: FidelityRow[] = [];
  const row = (layer: string) => {
    const r: FidelityRow = { layer, captured: 0, restored: 0, missing: [] };
    rows.push(r);
    return (name: string, ok: boolean) => {
      r.captured += 1;
      if (ok) r.restored += 1;
      else r.missing.push(name);
    };
  };

  const nav = row('L5 Navigation');
  if (expected.nav) nav('route', location.pathname === expected.nav.path);

  const wf = row('L3 Workflow');
  if (expected.workflow) {
    wf('step', q('[data-wizard-step]')?.getAttribute('data-wizard-step') === String(expected.workflow.step));
    for (const [k, v] of Object.entries(expected.workflow.data)) {
      if (v === undefined || v === '') continue;
      wf(k, fieldValue(`wf.${k}`) === String(v));
    }
  }

  const drafts = row('L2 Drafts');
  for (const [k, d] of Object.entries(expected.drafts)) drafts(k, fieldValue(`draft.${k}`) === d.value);

  const ui = row('L4 UI / selection');
  if (expected.ui.selectedWidget) ui('selection', !!q(`[data-widget-id="${css(expected.ui.selectedWidget)}"][aria-selected="true"]`));
  if (expected.ui.panel) ui('panel', !!q(`[data-panel="${expected.ui.panel}"]`));
  if (expected.ui.anchor) {
    const el = q(`[data-widget-id="${css(expected.ui.anchor)}"]`);
    ui('scroll anchor', !!el && inView(el));
  }
  if (expected.ui.focusField) ui('focus', document.activeElement?.getAttribute('data-resume-key') === expected.ui.focusField);

  const compute = row('L6 Computations');
  for (const [k, c] of Object.entries(expected.compute)) {
    const el = q(`[data-cache-key="${css(k)}"]`);
    compute(k, el ? el.getAttribute('data-cache-hash') === c.inputHash : isCacheFresh(k, c.inputHash));
  }

  const act = row('L7 Pending action');
  if (expected.action) {
    act('dialog', !!q('[data-panel="share"]'));
    act('recipients', fieldValue('action.recipients') === expected.action.recipients.join(','));
    if (expected.action.message) act('message', fieldValue('action.message') === expected.action.message);
  }
  return rows.filter((r) => r.captured > 0);
}

export function fidelityTotal(rows: FidelityRow[] | undefined) {
  if (!rows) return null;
  const captured = rows.reduce((a, r) => a + r.captured, 0);
  const restored = rows.reduce((a, r) => a + r.restored, 0);
  return { captured, restored, pct: captured ? Math.round((restored / captured) * 100) : 100 };
}
