/**
 * N2 — device translation.
 * UI state is stored as intent ("properties panel open for widget X, widget X
 * in view"), not as pixels. When it is restored on a different kind of
 * device, we translate the intent to what makes sense there.
 */
import type { DeviceKind, UiState } from '../shared/types';

export function translateUi(ui: UiState, from: DeviceKind, to: DeviceKind): { ui: UiState; notes: string[] } {
  const out: UiState = { ...ui };
  const notes: string[] = [];
  if (from === to) return { ui: out, notes };
  if (ui.panel === 'properties' && to !== 'laptop') notes.push(`Side panel → ${to === 'tablet' ? 'slide-over sheet' : 'full-screen sheet'}`);
  if (ui.panel === 'properties' && to === 'laptop') notes.push('Sheet → side panel');
  if (ui.panel === 'wizard' && to === 'phone') notes.push('Wizard → full screen');
  if (ui.focusField && to === 'phone') {
    out.focusField = null;
    notes.push('Keyboard not opened on phone');
  }
  if (ui.anchor) notes.push('Scrolled to the same widget, not the same pixels');
  return { ui: out, notes };
}
