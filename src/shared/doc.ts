/**
 * L1 Document layer: per-field registers with conflict detection.
 *
 * Each (dashboard, target, field) is a register holding one value.
 * - The value with the highest HLC wins (so every device converges on the
 *   same value, whatever order the operations arrive in).
 * - But we do NOT silently throw the loser away: if two devices changed the
 *   same field starting from the same old value (neither had seen the
 *   other's edit), the register records a conflict. The UI shows it in a
 *   Conflict Card until the user picks a value.
 * - A resolution is just a new op whose `base` is the newest of the two
 *   conflicting ops, i.e. it "has seen both", which clears the conflict.
 */
import { maxHlc, type Hlc } from './hlc.js';
import type { DocOp, GroupBy, Metric, Region, WidgetKind } from './types.js';

export interface Register {
  value: unknown;
  op: DocOp;
  /** [older, newer] concurrent ops, while unresolved. */
  conflict?: [DocOp, DocOp];
}

export interface DocState {
  regs: Map<string, Register>;
  seen: Set<string>;
}

export const regKey = (dashId: string, target: string, field: string) => `${dashId}|${target}|${field}`;

export function createDoc(): DocState {
  return { regs: new Map(), seen: new Set() };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Did `a` and `b` happen without either device seeing the other's edit? */
export function isConcurrent(a: DocOp, b: DocOp): boolean {
  return a.device !== b.device && (a.base ?? '') < b.hlc && (b.base ?? '') < a.hlc;
}

/** Apply one op. Returns true if the op was new. Idempotent and order-independent for the winner. */
export function applyOp(doc: DocState, op: DocOp): boolean {
  if (doc.seen.has(op.id)) return false;
  doc.seen.add(op.id);
  const key = regKey(op.dashId, op.target, op.field);
  const reg = doc.regs.get(key);
  if (!reg) {
    doc.regs.set(key, { value: op.value, op });
    return true;
  }
  const current = reg.op;
  const winner = op.hlc > current.hlc ? op : current;
  let conflict = reg.conflict;
  if (isConcurrent(op, current) && !same(op.value, current.value)) {
    conflict = op.hlc > current.hlc ? [current, op] : [op, current];
  } else if (conflict && winner === op && (op.base ?? '') >= conflict[1].hlc) {
    conflict = undefined; // this op saw both sides: the conflict is resolved
  }
  doc.regs.set(key, { value: winner.value, op: winner, conflict });
  return true;
}

export interface Widget {
  id: string;
  dashId: string;
  title: string;
  kind: WidgetKind;
  metric: Metric;
  groupBy: GroupBy;
  region: Region;
  size: 1 | 2;
  order: number;
  /** Newest edit to any field of this widget (precondition for deletes). */
  lastHlc: Hlc | null;
  lastDevice: string | null;
}

export interface Dashboard {
  id: string;
  title: string;
  description: string;
  publishedAt: number | null;
  lastHlc: Hlc | null;
  lastDevice: string | null;
  widgets: Widget[];
}

export interface Conflict {
  dashId: string;
  target: string;
  field: string;
  older: DocOp;
  newer: DocOp;
}

export interface Materialized {
  dashboards: Record<string, Dashboard>;
  conflicts: Conflict[];
}

/** Turn registers into plain objects the UI can render. */
export function materialize(doc: DocState): Materialized {
  const dashFields = new Map<string, Record<string, unknown>>();
  const widgetFields = new Map<string, Record<string, unknown>>();
  const lastByObj = new Map<string, DocOp>();
  const conflicts: Conflict[] = [];

  for (const reg of doc.regs.values()) {
    const { dashId, target, field } = reg.op;
    const objKey = target === 'dash' ? dashId : `${dashId}/${target}`;
    const map = target === 'dash' ? dashFields : widgetFields;
    const rec = map.get(objKey) ?? {};
    rec[field] = reg.value;
    rec.__dashId = dashId;
    rec.__id = target;
    map.set(objKey, rec);
    const prev = lastByObj.get(objKey);
    if (!prev || reg.op.hlc > prev.hlc) lastByObj.set(objKey, reg.op);
    if (reg.conflict) conflicts.push({ dashId, target, field, older: reg.conflict[0], newer: reg.conflict[1] });
  }

  const dashboards: Record<string, Dashboard> = {};
  for (const [dashId, f] of dashFields) {
    if (f.exists !== true) continue;
    const last = lastByObj.get(dashId);
    dashboards[dashId] = {
      id: dashId,
      title: String(f.title ?? 'Untitled dashboard'),
      description: String(f.description ?? ''),
      publishedAt: typeof f.publishedAt === 'number' ? f.publishedAt : null,
      lastHlc: last?.hlc ?? null,
      lastDevice: last?.device ?? null,
      widgets: [],
    };
  }
  for (const [objKey, f] of widgetFields) {
    if (f.exists !== true) continue;
    const dash = dashboards[f.__dashId as string];
    if (!dash) continue;
    const last = lastByObj.get(objKey);
    dash.widgets.push({
      id: f.__id as string,
      dashId: dash.id,
      title: String(f.title ?? 'Untitled widget'),
      kind: (f.kind as WidgetKind) ?? 'bar',
      metric: (f.metric as Metric) ?? 'revenue',
      groupBy: (f.groupBy as GroupBy) ?? 'month',
      region: (f.region as Region) ?? 'All',
      size: f.size === 2 ? 2 : 1,
      order: typeof f.order === 'number' ? f.order : 0,
      lastHlc: last?.hlc ?? null,
      lastDevice: last?.device ?? null,
    });
    if (last && (!dash.lastHlc || last.hlc > dash.lastHlc)) {
      dash.lastHlc = last.hlc;
      dash.lastDevice = last.device;
    }
  }
  for (const d of Object.values(dashboards)) d.widgets.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return { dashboards, conflicts: conflicts.filter((c) => dashboards[c.dashId]) };
}

/** Newest op on a widget, as seen in a list of ops (used by the server for preconditions). */
export function latestWidgetOp(ops: DocOp[], dashId: string, widgetId: string): DocOp | null {
  let best: DocOp | null = null;
  for (const op of ops) if (op.dashId === dashId && op.target === widgetId && (!best || op.hlc > best.hlc)) best = op;
  return best;
}

export { maxHlc };
