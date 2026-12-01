/**
 * L3 — the "Add widget" wizard as a small state machine.
 * Steps: 1 Type → 2 Data → 3 Configure → 4 Review.
 * A step is only reachable if the data for the steps before it is filled in,
 * so a restored workflow can never land on an invalid step.
 */
import type { WizardData, WizardState, WizardStep } from './types.js';

export const STEPS: { step: WizardStep; label: string }[] = [
  { step: 1, label: 'Type' },
  { step: 2, label: 'Data' },
  { step: 3, label: 'Configure' },
  { step: 4, label: 'Review' },
];

/** Highest step the given data allows. */
export function maxValidStep(d: WizardData): WizardStep {
  if (!d.kind) return 1;
  if (!d.source || (d.source === 'rest' && !d.endpoint)) return 2;
  if (!d.title?.trim() || !d.metric || !d.groupBy) return 3;
  return 4;
}

export function clampStep(w: WizardState): WizardState {
  const max = maxValidStep(w.data);
  return w.step > max ? { ...w, step: max } : w;
}

/**
 * Merge policy for workflows: furthest *valid* stage wins.
 * If both devices are in the same wizard but chose different widget types
 * (they branched), we cannot pick automatically → caller asks the user.
 */
export function mergeWorkflow(
  local: WizardState | null,
  remote: WizardState | null,
): { result: WizardState | null; branched: boolean; reason: string } {
  if (!remote) return { result: local, branched: false, reason: 'no remote workflow' };
  if (!local || local.dashId !== remote.dashId) return { result: clampStep(remote), branched: false, reason: 'wizard taken from the other device' };
  if (local.data.kind && remote.data.kind && local.data.kind !== remote.data.kind)
    return { result: null, branched: true, reason: `different widget types (${local.data.kind} vs ${remote.data.kind})` };
  const l = clampStep(local);
  const r = clampStep(remote);
  if (r.step > l.step) return { result: r, branched: false, reason: `the other device was further along (step ${r.step} vs ${l.step})` };
  if (l.step > r.step) return { result: l, branched: false, reason: `this device was further along (step ${l.step} vs ${r.step})` };
  return { result: r.updatedAt >= l.updatedAt ? r : l, branched: false, reason: 'same step on both, kept the newer inputs' };
}
