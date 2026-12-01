/**
 * Server storage. The server is only a relay + durable log:
 *  - an append-only list of document ops per workspace (cursor = list index)
 *  - the latest session snapshot per device
 *  - the workspace role (for permission checks on replayed intents)
 *  - one record per executed intent (idempotency: exactly-once execution)
 *
 * MemoryStore is used in local dev and tests. RedisStore (Upstash) is used on
 * Vercel, where serverless functions keep no memory between requests.
 */
import { Redis } from '@upstash/redis';
import type { DocOp, IntentResult, Role, SessionSnapshot } from '../src/shared/types.js';

export interface RoleRecord {
  role: Role;
  changedAt: number;
}

export interface Store {
  claimSeed(ws: string): Promise<boolean>;
  appendOps(ws: string, ops: DocOp[]): Promise<void>;
  readOps(ws: string, since: number): Promise<{ ops: DocOp[]; cursor: number }>;
  putSession(ws: string, s: SessionSnapshot): Promise<void>;
  getSessions(ws: string): Promise<SessionSnapshot[]>;
  getRole(ws: string): Promise<RoleRecord>;
  setRole(ws: string, role: Role): Promise<RoleRecord>;
  getIntent(ws: string, key: string): Promise<IntentResult | null>;
  /** Atomically record an intent as executed. False if it already was. */
  claimIntent(ws: string, key: string, result: IntentResult): Promise<boolean>;
}

const DEFAULT_ROLE: RoleRecord = { role: 'owner', changedAt: 0 };

export class MemoryStore implements Store {
  private ws = new Map<string, { seeded: boolean; ops: DocOp[]; sessions: Map<string, SessionSnapshot>; role: RoleRecord; intents: Map<string, IntentResult> }>();

  private get(ws: string) {
    let w = this.ws.get(ws);
    if (!w) {
      w = { seeded: false, ops: [], sessions: new Map(), role: { ...DEFAULT_ROLE }, intents: new Map() };
      this.ws.set(ws, w);
    }
    return w;
  }
  async claimSeed(ws: string) {
    const w = this.get(ws);
    if (w.seeded) return false;
    w.seeded = true;
    return true;
  }
  async appendOps(ws: string, ops: DocOp[]) {
    this.get(ws).ops.push(...structuredClone(ops));
  }
  async readOps(ws: string, since: number) {
    const all = this.get(ws).ops;
    return { ops: structuredClone(all.slice(since)), cursor: all.length };
  }
  async putSession(ws: string, s: SessionSnapshot) {
    this.get(ws).sessions.set(s.device, structuredClone(s));
  }
  async getSessions(ws: string) {
    return structuredClone([...this.get(ws).sessions.values()]);
  }
  async getRole(ws: string) {
    return { ...this.get(ws).role };
  }
  async setRole(ws: string, role: Role) {
    const w = this.get(ws);
    w.role = { role, changedAt: Date.now() };
    return { ...w.role };
  }
  async getIntent(ws: string, key: string) {
    return this.get(ws).intents.get(key) ?? null;
  }
  async claimIntent(ws: string, key: string, result: IntentResult) {
    const w = this.get(ws);
    if (w.intents.has(key)) return false;
    w.intents.set(key, result);
    return true;
  }
}

const TTL = 60 * 60 * 24 * 21; // demo workspaces expire after 21 days

export class RedisStore implements Store {
  constructor(private r: Redis) {}
  private k(ws: string, part: string) {
    return `resume:${ws}:${part}`;
  }
  async claimSeed(ws: string) {
    const ok = await this.r.set(this.k(ws, 'seeded'), 1, { nx: true, ex: TTL });
    return ok === 'OK';
  }
  async appendOps(ws: string, ops: DocOp[]) {
    if (!ops.length) return;
    const key = this.k(ws, 'ops');
    await this.r.rpush(key, ...ops.map((o) => JSON.stringify(o)));
    await this.r.expire(key, TTL);
  }
  async readOps(ws: string, since: number) {
    const key = this.k(ws, 'ops');
    const raw = await this.r.lrange<string | DocOp>(key, since, -1);
    const ops = raw.map((x) => (typeof x === 'string' ? (JSON.parse(x) as DocOp) : x));
    return { ops, cursor: since + ops.length };
  }
  async putSession(ws: string, s: SessionSnapshot) {
    const key = this.k(ws, 'sessions');
    await this.r.hset(key, { [s.device]: JSON.stringify(s) });
    await this.r.expire(key, TTL);
  }
  async getSessions(ws: string) {
    const all = await this.r.hgetall<Record<string, string | SessionSnapshot>>(this.k(ws, 'sessions'));
    return Object.values(all ?? {}).map((x) => (typeof x === 'string' ? (JSON.parse(x) as SessionSnapshot) : x));
  }
  async getRole(ws: string) {
    const v = await this.r.get<RoleRecord | string>(this.k(ws, 'role'));
    if (!v) return { ...DEFAULT_ROLE };
    return typeof v === 'string' ? (JSON.parse(v) as RoleRecord) : v;
  }
  async setRole(ws: string, role: Role) {
    const rec = { role, changedAt: Date.now() };
    await this.r.set(this.k(ws, 'role'), JSON.stringify(rec), { ex: TTL });
    return rec;
  }
  async getIntent(ws: string, key: string) {
    const v = await this.r.get<IntentResult | string>(this.k(ws, `intent:${key}`));
    if (!v) return null;
    return typeof v === 'string' ? (JSON.parse(v) as IntentResult) : v;
  }
  async claimIntent(ws: string, key: string, result: IntentResult) {
    const ok = await this.r.set(this.k(ws, `intent:${key}`), JSON.stringify(result), { nx: true, ex: TTL });
    return ok === 'OK';
  }
}

let shared: Store | null = null;
/** Redis when Upstash env vars are present (Vercel), else in-memory. */
export function getStore(env: Record<string, string | undefined> = process.env): Store {
  if (shared) return shared;
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  shared = url && token ? new RedisStore(new Redis({ url, token })) : new MemoryStore();
  return shared;
}
