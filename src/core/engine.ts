/**
 * The Resume engine (client side). One instance per workspace.
 *
 * Local-first: everything is written to IndexedDB first, so the app works
 * offline and survives crashes. A sync loop exchanges changes with the server
 * whenever the network allows.
 *
 *   L1 document      → DocOps (per-field registers, conflict detection)   doc.ts
 *   L2 drafts        → session.drafts (never auto-overwritten)
 *   L3 workflow      → session.workflow (furthest valid step wins)         workflow.ts
 *   L4 UI/selection  → session.ui (translated per device)                  translate.ts
 *   L5 navigation    → session.nav (path + back stack)
 *   L6 computations  → session.compute (reused only if input hash matches)
 *   L7 actions       → session.action (half-done dialog) + outbox (intents)
 */
import Dexie, { type Table } from 'dexie';
import { DATASET_VERSION, hashInputs, preview } from '../shared/data';
import { applyOp, createDoc, materialize, regKey, type Conflict, type Materialized } from '../shared/doc';
import { Clock, type Hlc } from '../shared/hlc';
import { scrubValue } from '../shared/privacy';
import type {
  CacheEntry,
  DocOp,
  GroupBy,
  Intent,
  Metric,
  NavState,
  Region,
  Role,
  SessionSnapshot,
  SyncRequest,
  SyncResponse,
} from '../shared/types';
import { mergeWorkflow } from '../shared/workflow';
import { PROFILE, deviceKind, getDevice, pkey, uid, type DeviceInfo } from './device';
import { translateUi } from './translate';

class ResumeDB extends Dexie {
  ops!: Table<DocOp, string>;
  kv!: Table<{ key: string; value: unknown }, string>;
  constructor(ws: string) {
    super(PROFILE ? `resume-${PROFILE}-${ws}` : `resume-${ws}`);
    this.version(1).stores({ ops: 'id', kv: 'key' });
  }
}

export type SyncStatus = 'synced' | 'saving' | 'offline' | 'reconnecting';
export interface EngineEvent {
  t: number;
  layer: string;
  msg: string;
}
export interface FidelityRow {
  layer: string;
  captured: number;
  restored: number;
  missing: string[];
}
export interface RestoreInfo {
  from: SessionSnapshot;
  mode: 'self' | 'remote';
  at: number;
  notes: string[];
  sinceYouLeft: { device: string; widgets: string[] }[];
  /** UI state after device translation: what the fidelity check expects to see. */
  expected: SessionSnapshot;
  fidelity?: FidelityRow[];
  recoveredFromServer?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function meaningful(s: SessionSnapshot | null | undefined): boolean {
  return !!s && (!!s.nav?.path.includes('/d/') || !!s.workflow || !!s.action || Object.keys(s.drafts ?? {}).length > 0);
}

export class Engine {
  readonly device: DeviceInfo;
  readonly clock: Clock;
  private db: ResumeDB;
  private doc = createDoc();
  private mat: Materialized | null = null;
  /** Every op this device knows, for "since you left" and the Inspector. */
  allOps: DocOp[] = [];

  cursor = 0;
  pending: DocOp[] = [];
  session: SessionSnapshot;
  remote: Record<string, SessionSnapshot> = {};
  outbox: Intent[] = [];
  role: Role = 'owner';
  roleChangedAt = 0;

  status: SyncStatus = 'saving';
  lastSyncAt = 0;
  everSynced = false;
  chaos = { offline: false, latency: 0 };
  events: EngineEvent[] = [];
  metrics = { lastWriteLagMs: 0, maxWriteLagMs: 0, syncMs: [] as number[] };

  uncleanShutdown = false;
  bootSession: SessionSnapshot | null = null;
  offer: SessionSnapshot | null = null;
  restore: RestoreInfo | null = null;
  navRequest: NavState | null = null;
  highlights: Record<string, number> = {};
  /** Last capture time per layer (L1–L7): drives the layer lights in the top bar. */
  pulses: Record<string, number> = {};
  labels: Record<string, string> = { seed: 'Seed data', server: 'Server' };

  private version = 0;
  private listeners = new Set<() => void>();
  private dirtySince = 0;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private inflight = false;
  private again = false;
  private sessionSeq = 0;
  private sentSeq = -1;
  private decided = false;
  private dismissed: string | null = null;
  private crashed = false;
  private channel: BroadcastChannel | null = null;
  private readonly tabId = uid('tab_');
  /** Newest session written by another tab of this device. */
  otherTab: SessionSnapshot | null = null;
  private lastActivity = Date.now();
  private lastSyncStart = 0;
  /** Device class, updated only on visible resizes (background tabs can report odd sizes). */
  kind = deviceKind();

  private constructor(readonly ws: string) {
    this.device = getDevice();
    this.clock = new Clock(this.device.id);
    this.db = new ResumeDB(ws);
    this.labels[this.device.id] = this.device.label;
    this.session = this.emptySession();
  }

  static async open(ws: string): Promise<Engine> {
    const e = new Engine(ws);
    await e.init();
    return e;
  }

  // ---------- lifecycle ----------

  private emptySession(): SessionSnapshot {
    return {
      device: this.device.id,
      deviceLabel: this.device.label,
      deviceKind: this.kind,
      updatedAt: 0,
      hlc: this.clock.tick(),
      nav: null,
      workflow: null,
      drafts: {},
      ui: {},
      compute: {},
      action: null,
    };
  }

  private async init() {
    const [ops, kv] = await Promise.all([this.db.ops.toArray(), this.db.kv.toArray()]);
    const m = new Map(kv.map((r) => [r.key, r.value]));
    ops.sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
    for (const op of ops) {
      applyOp(this.doc, op);
      this.clock.receive(op.hlc);
    }
    this.allOps = ops;
    this.cursor = (m.get('cursor') as number) ?? 0;
    const pendingIds = new Set((m.get('pendingIds') as string[]) ?? []);
    this.pending = ops.filter((o) => pendingIds.has(o.id));
    this.outbox = (m.get('outbox') as Intent[]) ?? [];
    this.remote = (m.get('remote') as Record<string, SessionSnapshot>) ?? {};
    for (const s of Object.values(this.remote)) this.labels[s.device] = s.deviceLabel;
    const role = m.get('role') as { role: Role; changedAt: number } | undefined;
    if (role) {
      this.role = role.role;
      this.roleChangedAt = role.changedAt;
    }
    this.dismissed = (m.get('dismissed') as string) ?? null;
    this.uncleanShutdown = localStorage.getItem(pkey(`resume.open.${this.ws}`)) === '1';
    const own = m.get('session') as SessionSnapshot | undefined;
    if (own) {
      this.session = { ...own, deviceLabel: this.device.label, deviceKind: this.kind };
      this.bootSession = structuredClone(own);
    }
    localStorage.setItem(pkey(`resume.open.${this.ws}`), '1');
    this.log('engine', `Booted: ${ops.length} ops, ${this.pending.length} unsynced, ${this.outbox.length} queued actions${this.uncleanShutdown ? ', previous session ended unexpectedly' : ''}`);

    const flush = () => {
      if (this.crashed) return;
      void this.persistNow();
      localStorage.setItem(pkey(`resume.open.${this.ws}`), '0');
    };
    window.addEventListener('pagehide', flush);
    const onVisible = () => {
      this.lastActivity = Date.now();
      this.checkOtherTab();
      this.requestSync(0);
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.persistNow();
      else onVisible();
    });
    window.addEventListener('focus', onVisible);
    window.addEventListener('resize', () => {
      if (document.visibilityState === 'visible' && window.innerWidth > 0) this.kind = deviceKind();
    });
    window.addEventListener('online', () => this.requestSync(0));
    window.addEventListener('offline', () => this.setStatus('offline'));

    // Multi-tab: tabs of the same device share IndexedDB; this channel keeps them live.
    if ('BroadcastChannel' in window) {
      this.channel = new BroadcastChannel(pkey(`resume-${this.ws}`));
      this.channel.onmessage = (e: MessageEvent) => this.onTabMessage(e.data);
    }

    // Adaptive sync: the timer ticks every second, but a tick only syncs when it is due.
    this.interval = setInterval(() => {
      if (Date.now() - this.lastSyncStart >= this.syncEvery()) void this.sync();
    }, 1000);
    void this.sync();
  }

  /**
   * How often to poll the server:
   *  - 2 s while the user is active (any change in the last 60 s)
   *  - 10 s when idle
   *  - 30 s when the tab is hidden (other tabs or devices are not watching this one)
   * Unsent local work is always flushed within 2 s.
   */
  syncEvery(): number {
    if (this.unsyncedCount > 0) return 2000;
    if (document.visibilityState === 'hidden') return 30_000;
    return Date.now() - this.lastActivity < 60_000 ? 2000 : 10_000;
  }

  // ---------- multi-tab ----------

  private onTabMessage(msg: { type: 'ops'; ops: DocOp[] } | { type: 'session'; session: SessionSnapshot; tab: string }) {
    if (msg.type === 'ops') {
      let changed = false;
      for (const op of msg.ops) {
        this.clock.receive(op.hlc);
        if (applyOp(this.doc, op)) {
          this.allOps.push(op);
          changed = true;
        }
      }
      if (changed) {
        this.mat = null;
        this.notify();
      }
    } else if (msg.type === 'session' && msg.tab !== this.tabId) {
      this.otherTab = msg.session;
      if (document.visibilityState === 'visible' && document.hasFocus()) return;
      this.notify();
    }
  }

  private broadcast(msg: unknown) {
    try {
      this.channel?.postMessage(msg);
    } catch {
      /* channel closed */
    }
  }

  /** When this tab comes back to the front, offer the newer place from another tab. */
  private checkOtherTab() {
    const o = this.otherTab;
    if (!o || this.offer || o.updatedAt <= this.session.updatedAt || !meaningful(o)) return;
    const sameView =
      o.nav?.path === this.session.nav?.path &&
      o.workflow?.step === this.session.workflow?.step &&
      o.ui?.selectedWidget === this.session.ui?.selectedWidget &&
      JSON.stringify(o.drafts) === JSON.stringify(this.session.drafts);
    if (sameView) return;
    this.offer = { ...o, deviceLabel: 'another tab on this device' };
    this.log('restore', 'Another tab moved on: offering its place');
    this.notify();
  }

  dispose() {
    if (this.interval) clearInterval(this.interval);
    this.channel?.close();
  }

  // ---------- subscription (React reads through useSyncExternalStore) ----------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private notify() {
    this.version += 1;
    for (const fn of this.listeners) fn();
  }

  log(layer: string, msg: string) {
    this.events.unshift({ t: Date.now(), layer, msg });
    if (this.events.length > 120) this.events.length = 120;
  }

  get model(): Materialized {
    if (!this.mat) this.mat = materialize(this.doc);
    return this.mat;
  }

  conflictsFor(dashId: string): Conflict[] {
    return this.model.conflicts.filter((c) => c.dashId === dashId);
  }

  label(device: string | null | undefined): string {
    if (!device) return 'unknown device';
    if (device === this.device.id) return `${this.device.label} (this device)`;
    return this.labels[device] ?? 'another device';
  }

  // ---------- L1 document ----------

  currentHlc(dashId: string, target: string, field: string): Hlc | null {
    return this.doc.regs.get(regKey(dashId, target, field))?.op.hlc ?? null;
  }

  edit(dashId: string, target: string, field: string, value: unknown, base?: Hlc | null) {
    const op: DocOp = {
      id: uid('op_'),
      dashId,
      target,
      field,
      value: scrubValue(value),
      hlc: this.clock.tick(),
      base: base !== undefined ? base : this.currentHlc(dashId, target, field),
      device: this.device.id,
    };
    applyOp(this.doc, op);
    this.allOps.push(op);
    this.pending.push(op);
    this.mat = null;
    void this.db.ops.put(op);
    this.lastActivity = Date.now();
    this.pulses.L1 = Date.now();
    this.broadcast({ type: 'ops', ops: [op] });
    void this.db.kv.put({ key: 'pendingIds', value: this.pending.map((o) => o.id) });
    this.log('L1', `${target}.${field} = ${JSON.stringify(op.value).slice(0, 40)}`);
    this.notify();
    this.requestSync();
    return op;
  }

  addWidget(dashId: string, w: { title: string; kind: string; metric: string; groupBy: string; region: string }) {
    const id = uid('w_');
    const dash = this.model.dashboards[dashId];
    const order = dash ? Math.max(-1, ...dash.widgets.map((x) => x.order)) + 1 : 0;
    this.edit(dashId, id, 'exists', true, null);
    this.edit(dashId, id, 'title', w.title, null);
    this.edit(dashId, id, 'kind', w.kind, null);
    this.edit(dashId, id, 'metric', w.metric, null);
    this.edit(dashId, id, 'groupBy', w.groupBy, null);
    this.edit(dashId, id, 'region', w.region, null);
    this.edit(dashId, id, 'size', w.kind === 'line' ? 2 : 1, null);
    this.edit(dashId, id, 'order', order, null);
    this.highlights[id] = Date.now() + 2500;
    return id;
  }

  resolveConflict(c: Conflict, keep: DocOp) {
    // Base = newest of both sides: this op "has seen" both, which clears the conflict everywhere.
    this.edit(c.dashId, c.target, c.field, keep.value, c.newer.hlc);
    this.log('L1', `Conflict on ${c.target}.${c.field} resolved: kept value from ${this.label(keep.device)}`);
  }

  // ---------- L2–L7 session ----------

  /** All session updates go through here: privacy scrub, timestamp, persist, sync. */
  updateSession(fn: (s: SessionSnapshot) => void, layer = 'session', msg?: string) {
    const next = structuredClone(this.session);
    fn(next);
    next.updatedAt = Date.now();
    next.hlc = this.clock.tick();
    next.deviceLabel = this.device.label;
    next.deviceKind = this.kind;
    const prev = this.session;
    this.session = scrubValue(next);
    this.lastActivity = Date.now();
    const changed = (k: keyof SessionSnapshot) => JSON.stringify(prev[k]) !== JSON.stringify(this.session[k]);
    const now = Date.now();
    if (changed('drafts')) this.pulses.L2 = now;
    if (changed('workflow')) this.pulses.L3 = now;
    if (changed('ui')) this.pulses.L4 = now;
    if (changed('nav')) this.pulses.L5 = now;
    if (changed('compute')) this.pulses.L6 = now;
    if (changed('action')) this.pulses.L7 = now;
    this.broadcast({ type: 'session', session: this.session, tab: this.tabId });
    this.sessionSeq += 1;
    if (msg) this.log(layer, msg);
    this.schedulePersist();
    this.notify();
    this.requestSync(250);
  }

  private schedulePersist() {
    if (!this.dirtySince) this.dirtySince = performance.now();
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => void this.persistNow(), 100);
  }

  /** Durable local write. The time from first change to commit is the max data-loss window. */
  async persistNow() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    const started = this.dirtySince;
    this.dirtySince = 0;
    await this.db.kv.bulkPut([
      { key: 'session', value: this.session },
      { key: 'outbox', value: this.outbox },
    ]);
    if (started) {
      const lag = Math.round(performance.now() - started);
      this.metrics.lastWriteLagMs = lag;
      this.metrics.maxWriteLagMs = Math.max(this.metrics.maxWriteLagMs, lag);
    }
  }

  /** L6: reuse a cached computation if its inputs are unchanged, else compute. */
  cachedPreview(key: string, metric: Metric, groupBy: GroupBy, region: Region): { entry: CacheEntry | null; fresh: boolean; hash: string } {
    const hash = hashInputs([DATASET_VERSION, metric, groupBy, region]);
    const entry = this.session.compute[key] ?? null;
    return { entry, fresh: !!entry && entry.inputHash === hash, hash };
  }

  runPreview(key: string, metric: Metric, groupBy: GroupBy, region: Region) {
    const hash = hashInputs([DATASET_VERSION, metric, groupBy, region]);
    const t0 = performance.now();
    const { series, stats } = preview(metric, groupBy, region);
    const computeMs = Math.max(1, Math.round(performance.now() - t0));
    const entry: CacheEntry = { inputHash: hash, result: series, stats, computedAt: Date.now(), computeMs };
    this.updateSession((s) => void (s.compute[key] = entry), 'L6', `Computed ${key} in ${computeMs} ms (hash ${hash})`);
  }

  // ---------- L7 outbox ----------

  queueIntent(i: Pick<Intent, 'type' | 'dashId' | 'widgetId' | 'payload' | 'assumes' | 'needs'>) {
    const intent: Intent = { ...i, key: uid('in_'), createdAt: Date.now(), device: this.device.id, status: 'pending' };
    this.outbox.push(scrubValue(intent));
    this.pulses.L7 = Date.now();
    this.lastActivity = Date.now();
    this.log('L7', `Queued ${i.type}${this.isOnline() ? '' : ' (offline: will run on reconnect)'}`);
    this.schedulePersist();
    this.notify();
    this.requestSync(0);
  }

  private updateIntent(key: string, fn: (i: Intent) => void) {
    const it = this.outbox.find((x) => x.key === key);
    if (!it) return;
    fn(it);
    this.schedulePersist();
    this.notify();
    this.requestSync(0);
  }
  confirmIntent = (key: string) =>
    this.updateIntent(key, (i) => {
      i.confirmed = true;
      i.status = 'pending';
      i.reason = undefined;
    });
  retryIntent = (key: string) =>
    this.updateIntent(key, (i) => {
      i.status = 'pending';
      i.reason = undefined;
    });
  discardIntent = (key: string) => {
    this.outbox = this.outbox.filter((x) => x.key !== key);
    this.log('L7', 'Discarded a queued action');
    this.schedulePersist();
    this.notify();
  };

  // ---------- sync ----------

  isOnline() {
    return !this.chaos.offline && navigator.onLine;
  }

  get unsyncedCount() {
    return this.pending.length + this.outbox.filter((i) => i.status === 'pending').length + (this.sessionSeq !== this.sentSeq ? 1 : 0);
  }

  private setStatus(s: SyncStatus) {
    if (this.status !== s) {
      this.status = s;
      if (s === 'offline' || s === 'reconnecting' || this.status === 'offline' || this.status === 'reconnecting') this.log('sync', `Status: ${s}`);
      this.notify();
    }
  }

  requestSync(delay = 150) {
    // Honest pill: unsent local changes mean 'Saving…' until the server acknowledges them.
    if (this.status === 'synced' && this.unsyncedCount > 0) {
      this.status = 'saving';
      this.notify();
    }
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.sync(), delay);
  }

  async sync() {
    if (this.inflight) {
      this.again = true;
      return;
    }
    if (!this.isOnline()) {
      this.setStatus('offline');
      this.decideRestore();
      return;
    }
    this.inflight = true;
    this.lastSyncStart = Date.now();
    const ops = [...this.pending];
    const seq = this.sessionSeq;
    const body: SyncRequest = {
      ws: this.ws,
      device: this.device.id,
      since: this.cursor,
      ops,
      session: seq !== this.sentSeq && this.session.updatedAt ? this.session : undefined,
      intents: this.outbox.filter((i) => i.status === 'pending'),
    };
    const t0 = performance.now();
    try {
      if (this.chaos.latency) await sleep(this.chaos.latency);
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as SyncResponse;
      if (!this.isOnline()) throw new Error('went offline during sync');
      this.metrics.syncMs.push(Math.round(performance.now() - t0));
      if (this.metrics.syncMs.length > 200) this.metrics.syncMs.shift();
      await this.receive(data, ops, seq);
    } catch (e) {
      this.setStatus(this.isOnline() && this.everSynced ? 'reconnecting' : 'offline');
      this.log('sync', `Sync failed: ${(e as Error).message}`);
    } finally {
      this.inflight = false;
      this.decideRestore();
      if (this.again) {
        this.again = false;
        this.requestSync(0);
      }
    }
  }

  private async receive(data: SyncResponse, sent: DocOp[], seq: number) {
    const sentIds = new Set(sent.map((o) => o.id));
    this.pending = this.pending.filter((o) => !sentIds.has(o.id));
    const fresh: DocOp[] = [];
    for (const op of data.ops) {
      this.clock.receive(op.hlc);
      if (applyOp(this.doc, op)) {
        fresh.push(op);
        this.allOps.push(op);
      }
    }
    if (fresh.length) {
      this.mat = null;
      await this.db.ops.bulkPut(fresh);
      this.broadcast({ type: 'ops', ops: fresh });
      const others = fresh.filter((o) => o.device !== 'seed' && o.device !== this.device.id);
      for (const o of others) if (o.target !== 'dash') this.highlights[o.target] = Date.now() + 1800;
      if (others.length) this.log('L1', `Merged ${others.length} change(s) from ${[...new Set(others.map((o) => this.label(o.device)))].join(', ')}`);
    }
    this.cursor = data.cursor;
    this.sentSeq = seq;

    let ownOnServer: SessionSnapshot | null = null;
    for (const s of data.sessions) {
      if (s.device === this.device.id) {
        ownOnServer = s;
        continue;
      }
      this.remote[s.device] = s;
      this.labels[s.device] = s.deviceLabel;
    }
    // Local data was wiped but the server still has this device's session → recover it.
    if (!this.bootSession && !this.decided && meaningful(ownOnServer)) {
      this.bootSession = ownOnServer;
      this.recoveredFromServer = true;
    }

    if (data.role !== this.role) this.log('L7', `Role changed: ${this.role} → ${data.role}`);
    this.role = data.role;
    this.roleChangedAt = data.roleChangedAt;

    for (const [key, r] of Object.entries(data.intentResults)) {
      const it = this.outbox.find((x) => x.key === key);
      if (!it) continue;
      if (r.status === 'done') {
        this.outbox = this.outbox.filter((x) => x.key !== key);
        this.log('L7', `${it.type} ran on the server (exactly once)${r.reason ? `: ${r.reason}` : ''}`);
      } else {
        it.status = r.status;
        it.reason = r.reason;
        this.log('L7', `${it.type} ${r.status}: ${r.reason ?? ''}`);
      }
    }

    await this.db.kv.bulkPut([
      { key: 'cursor', value: this.cursor },
      { key: 'pendingIds', value: this.pending.map((o) => o.id) },
      { key: 'remote', value: this.remote },
      { key: 'role', value: { role: this.role, changedAt: this.roleChangedAt } },
      { key: 'outbox', value: this.outbox },
    ]);
    this.everSynced = true;
    this.lastSyncAt = Date.now();
    this.status = this.pending.length || this.sessionSeq !== this.sentSeq ? 'saving' : 'synced';
    if (this.status === 'saving') this.requestSync(200);
    this.notify();
  }

  private recoveredFromServer = false;

  // ---------- restore (Resume Card) ----------

  /** Runs once, after the first sync attempt (online or not). */
  private decideRestore() {
    if (this.decided) return;
    this.decided = true;
    const own = this.bootSession;
    const candidates = Object.values(this.remote).filter((s) => meaningful(s) && s.hlc !== this.dismissed);
    const newest = candidates.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (newest && (!own || newest.updatedAt > own.updatedAt + 1500)) {
      this.offer = newest;
      this.log('restore', `Offer: resume from ${newest.deviceLabel}`);
      this.notify();
      return;
    }
    if (own && meaningful(own)) this.applyRestore(own, 'self');
    else this.notify();
  }

  /** Manually offer another device's session (Devices menu). */
  offerFrom(device: string) {
    const s = this.remote[device];
    if (s) {
      this.offer = s;
      this.notify();
    }
  }

  dismissOffer() {
    if (this.offer) {
      this.dismissed = this.offer.hlc;
      void this.db.kv.put({ key: 'dismissed', value: this.dismissed });
      this.log('restore', `Started fresh (ignored ${this.offer.deviceLabel})`);
    }
    this.offer = null;
    this.notify();
  }

  /** "Data only": keep the document, go to the dashboards list. */
  dataOnly() {
    this.dismissOffer();
    this.navRequest = { path: `/w/${this.ws}`, stack: [`/w/${this.ws}`] };
    this.notify();
  }

  applyRestore(snap: SessionSnapshot, mode: 'self' | 'remote') {
    const kind = this.kind;
    const { ui, notes } = translateUi(snap.ui ?? {}, snap.deviceKind, kind);
    let wfNote: string | null = null;
    this.updateSession(
      (s) => {
        if (mode === 'remote') {
          const wf = mergeWorkflow(s.workflow, snap.workflow);
          s.workflow = wf.branched ? snap.workflow : wf.result;
          if (snap.workflow) wfNote = wf.branched ? `Wizards differed (${wf.reason}); used ${snap.deviceLabel}'s` : `Wizard: ${wf.reason}`;
          s.drafts = { ...s.drafts, ...snap.drafts };
          s.compute = { ...s.compute, ...snap.compute };
          s.action = snap.action ?? s.action;
        } else {
          s.workflow = snap.workflow;
          s.drafts = snap.drafts;
          s.compute = snap.compute;
          s.action = snap.action;
        }
        s.ui = ui;
        s.nav = snap.nav;
      },
      'restore',
      `Restored ${mode === 'remote' ? `from ${snap.deviceLabel}` : 'this device'}`,
    );
    if (wfNote) notes.unshift(wfNote);

    // "Since you left": edits from other devices after this snapshot was taken.
    const byDevice = new Map<string, Set<string>>();
    for (const op of this.allOps) {
      if (op.hlc <= snap.hlc || op.device === snap.device || op.device === 'seed') continue;
      if (snap.ui?.dashId && op.dashId !== snap.ui.dashId) continue;
      if (op.target === 'dash') continue;
      if (!byDevice.has(op.device)) byDevice.set(op.device, new Set());
      byDevice.get(op.device)!.add(op.target);
    }
    const sinceYouLeft = [...byDevice].map(([device, w]) => ({ device, widgets: [...w] }));
    for (const s of sinceYouLeft) for (const w of s.widgets) this.highlights[w] = Date.now() + 4000;

    this.restore = {
      from: snap,
      mode,
      at: Date.now(),
      notes,
      sinceYouLeft,
      expected: structuredClone(this.session),
      recoveredFromServer: mode === 'self' && this.recoveredFromServer,
    };
    this.navRequest = snap.nav;
    this.offer = null;
    this.notify();
  }

  /** Navigate programmatically (used by the scripted /demo page). */
  goTo(path: string) {
    this.navRequest = { path, stack: [...(this.session.nav?.stack ?? []), path].slice(-8) };
    this.notify();
  }

  consumeNavRequest(): NavState | null {
    const n = this.navRequest;
    this.navRequest = null;
    return n;
  }

  setFidelity(rows: FidelityRow[]) {
    if (!this.restore) return;
    this.restore.fidelity = rows;
    const c = rows.reduce((a, r) => a + r.captured, 0);
    const r = rows.reduce((a, x) => a + x.restored, 0);
    this.log('restore', `Fidelity ${c ? Math.round((r / c) * 100) : 100}% (${r}/${c} fields)`);
    this.notify();
  }

  // ---------- chaos ----------

  setOffline(v: boolean) {
    this.chaos.offline = v;
    this.log('chaos', v ? 'Network cut (simulated)' : 'Network restored');
    if (v) this.setStatus('offline');
    else this.requestSync(0);
    this.notify();
  }
  setLatency(ms: number) {
    this.chaos.latency = ms;
    this.log('chaos', `Latency ${ms} ms`);
    this.notify();
  }
  /** Simulated crash: reload without the pagehide flush. */
  crash() {
    this.crashed = true;
    location.reload();
  }
  async wipeLocal() {
    this.crashed = true;
    this.dispose();
    this.db.close();
    await Dexie.delete(PROFILE ? `resume-${PROFILE}-${this.ws}` : `resume-${this.ws}`);
    location.reload();
  }
  async setRole(role: Role) {
    const res = await fetch('/api/role', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: this.ws, role }) });
    if (!res.ok) throw new Error('role change failed');
    this.log('chaos', `Server: role set to ${role}`);
    this.requestSync(0);
  }
}

const engines = new Map<string, Promise<Engine>>();
export function getEngine(ws: string): Promise<Engine> {
  let e = engines.get(ws);
  if (!e) {
    e = Engine.open(ws);
    engines.set(ws, e);
  }
  return e;
}
