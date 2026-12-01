/**
 * Built-in demo dataset: a deterministic sales ledger for Jul–Sep 2026.
 * Generated from a fixed seed so every device computes identical numbers.
 */
import type { GroupBy, Metric, Region } from './types.js';

export const REGIONS: Exclude<Region, 'All'>[] = ['APAC', 'EMEA', 'NA', 'LATAM'];
export const PRODUCTS = ['Ledger Pro', 'Ledger Lite', 'Payroll Add-on', 'Audit Pack'] as const;
export const MONTHS = ['Jul', 'Aug', 'Sep'] as const;
export const DATASET_VERSION = 'ledger-2026q3-v1';

export interface Row {
  day: number; // 0..91
  month: (typeof MONTHS)[number];
  region: Exclude<Region, 'All'>;
  product: (typeof PRODUCTS)[number];
  orders: number;
  revenue: number;
  refunds: number;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGION_WEIGHT: Record<string, number> = { APAC: 1.15, EMEA: 1.0, NA: 1.35, LATAM: 0.55 };
const PRODUCT_PRICE: Record<string, number> = { 'Ledger Pro': 1240, 'Ledger Lite': 310, 'Payroll Add-on': 520, 'Audit Pack': 1890 };

let cached: Row[] | null = null;
export function ledger(): Row[] {
  if (cached) return cached;
  const rand = mulberry32(20260701);
  const rows: Row[] = [];
  for (let day = 0; day < 92; day++) {
    const month = day < 31 ? 'Jul' : day < 62 ? 'Aug' : 'Sep';
    const growth = 1 + day * 0.004;
    for (const region of REGIONS) {
      for (const product of PRODUCTS) {
        const orders = Math.max(0, Math.round((2 + rand() * 6) * REGION_WEIGHT[region] * growth));
        const revenue = Math.round(orders * PRODUCT_PRICE[product] * (0.85 + rand() * 0.3));
        const refunds = rand() < 0.08 ? Math.round(revenue * (0.1 + rand() * 0.4)) : 0;
        rows.push({ day, month, region, product, orders, revenue, refunds });
      }
    }
  }
  cached = rows;
  return rows;
}

export interface Series {
  label: string;
  value: number;
}

export function aggregate(metric: Metric, groupBy: GroupBy, region: Region): Series[] {
  const keys: readonly string[] = groupBy === 'month' ? MONTHS : groupBy === 'region' ? REGIONS : PRODUCTS;
  const sums = new Map<string, number>(keys.map((k) => [k, 0]));
  for (const r of ledger()) {
    if (region !== 'All' && r.region !== region) continue;
    const k = groupBy === 'month' ? r.month : groupBy === 'region' ? r.region : r.product;
    sums.set(k, (sums.get(k) ?? 0) + r[metric]);
  }
  return keys.map((k) => ({ label: k, value: sums.get(k) ?? 0 }));
}

/**
 * The wizard's "Run preview": aggregate plus order-value distribution
 * (median and p90 need a full sort, so this is the costly computation that
 * the L6 cache avoids repeating).
 */
export function preview(metric: Metric, groupBy: GroupBy, region: Region) {
  const series = aggregate(metric, groupBy, region);
  const values: number[] = [];
  for (const r of ledger()) {
    if (region !== 'All' && r.region !== region) continue;
    if (r.orders === 0 || r[metric] === 0) continue; // e.g. median refund per order, over orders that had refunds
    const per = r[metric] / r.orders;
    for (let i = 0; i < r.orders; i++) values.push(per * (0.7 + ((i * 7919) % 61) / 100));
  }
  values.sort((a, b) => a - b);
  const total = series.reduce((s, x) => s + x.value, 0);
  const at = (q: number) => (values.length ? values[Math.min(values.length - 1, Math.floor(q * values.length))] : 0);
  return { series, stats: { total, median: Math.round(at(0.5)), p90: Math.round(at(0.9)) } };
}

/** Stable hash of computation inputs (FNV-1a). */
export function hashInputs(parts: unknown[]): string {
  const s = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function formatValue(metric: Metric, v: number): string {
  if (metric === 'orders') return v.toLocaleString('en-US');
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(1)}k`;
  return `$${v.toLocaleString('en-US')}`;
}

/** Weekly series (13 weeks of Q3) for line charts: same data, finer grain. */
export function weekly(metric: Metric, region: Region): number[] {
  const weeks = new Array(14).fill(0);
  for (const r of ledger()) {
    if (region !== 'All' && r.region !== region) continue;
    weeks[Math.floor(r.day / 7)] += r[metric];
  }
  return weeks.slice(0, 13); // week 14 is a 1-day stub
}
