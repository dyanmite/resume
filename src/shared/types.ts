import type { Hlc } from './hlc.js';

export type WidgetKind = 'line' | 'bar' | 'kpi' | 'table';
export type Metric = 'revenue' | 'orders' | 'refunds';
export type GroupBy = 'month' | 'region' | 'product';
export type Region = 'All' | 'APAC' | 'EMEA' | 'NA' | 'LATAM';
export type DeviceKind = 'laptop' | 'tablet' | 'phone';
export type Role = 'owner' | 'editor' | 'viewer';

/**
 * L1 — Document layer. Every change to a dashboard is one operation that sets
 * one field of one object ("register"). `base` is the timestamp of the value
 * this device was looking at when it made the edit. Two edits that started
 * from the same old value, on different devices, are concurrent = a conflict.
 */
export interface DocOp {
  id: string;
  dashId: string;
  /** "dash" for dashboard-level fields, otherwise a widget id. */
  target: string;
  field: string;
  value: unknown;
  hlc: Hlc;
  base: Hlc | null;
  device: string;
}

/** L3 — workflow stage (the "Add widget" wizard). */
export interface WizardData {
  kind?: WidgetKind;
  source?: 'ledger' | 'rest';
  endpoint?: string;
  apiKey?: string; // never captured (privacy filter removes it)
  title?: string;
  metric?: Metric;
  groupBy?: GroupBy;
  region?: Region;
}
export type WizardStep = 1 | 2 | 3 | 4;
export interface WizardState {
  dashId: string;
  step: WizardStep;
  data: WizardData;
  startedAt: number;
  updatedAt: number;
}

/** L2 — unsaved text the user typed but has not applied. */
export interface DraftEntry {
  value: string;
  label: string;
  updatedAt: number;
  /** HLC of the committed value when the user started typing (used for conflict detection on apply). */
  base: Hlc | null;
}

/** L4 — UI / selection. Stored as intent, never as pixels. */
export interface UiState {
  dashId?: string | null;
  selectedWidget?: string | null;
  panel?: 'properties' | 'wizard' | null;
  /** Widget id that was in view (semantic scroll anchor). */
  anchor?: string | null;
  /** Field that had focus, e.g. "draft:w_x:title". */
  focusField?: string | null;
}

/** L5 — navigation. */
export interface NavState {
  path: string;
  stack: string[];
}

/** L6 — temporary computation, valid only while its inputs are unchanged. */
export interface CacheEntry {
  inputHash: string;
  result: { label: string; value: number }[];
  stats: { total: number; median: number; p90: number };
  computedAt: number;
  computeMs: number;
}

/** L7a — partially completed action (a dialog filled but not sent). */
export interface PendingAction {
  type: 'share';
  dashId: string;
  recipients: string[];
  message: string;
}

/** L7b — offline intent with preconditions and required permission. */
export type IntentType = 'share' | 'publish' | 'deleteWidget';
export type IntentStatus = 'pending' | 'done' | 'held' | 'quarantined';
export interface Intent {
  key: string; // idempotency key
  type: IntentType;
  dashId: string;
  widgetId?: string;
  payload?: Record<string, unknown>;
  /** Precondition: newest edit of the widget this device had seen. */
  assumes?: { widgetHlc: Hlc | null };
  needs: Role;
  createdAt: number;
  device: string;
  status: IntentStatus;
  reason?: string;
  /** User confirmed a held intent: run it even though the state changed. */
  confirmed?: boolean;
}

export interface SessionSnapshot {
  device: string;
  deviceLabel: string;
  deviceKind: DeviceKind;
  updatedAt: number;
  hlc: Hlc;
  nav: NavState | null;
  workflow: WizardState | null;
  drafts: Record<string, DraftEntry>;
  ui: UiState;
  compute: Record<string, CacheEntry>;
  action: PendingAction | null;
}

export interface SyncRequest {
  ws: string;
  device: string;
  since: number;
  ops: DocOp[];
  session?: SessionSnapshot;
  intents: Intent[];
}

export interface IntentResult {
  status: IntentStatus;
  reason?: string;
}

export interface SyncResponse {
  ops: DocOp[];
  cursor: number;
  sessions: SessionSnapshot[];
  role: Role;
  roleChangedAt: number;
  intentResults: Record<string, IntentResult>;
  serverTime: number;
}
