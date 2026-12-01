/** Seed content for a new workspace, written as ordinary document ops. */
import { encodeHlc } from './hlc.js';
import type { DocOp } from './types.js';

export const TEAM = [
  { id: 'priya', name: 'Priya Raman', role: 'Finance lead' },
  { id: 'arjun', name: 'Arjun Mehta', role: 'Sales ops' },
  { id: 'lena', name: 'Lena Fischer', role: 'EMEA manager' },
  { id: 'tom', name: 'Tom Okafor', role: 'CFO' },
];

type W = { id: string; title: string; kind: string; metric: string; groupBy: string; region: string; size: 1 | 2 };

const DASHBOARDS: { id: string; title: string; description: string; widgets: W[] }[] = [
  {
    id: 'd_q3apac',
    title: 'Q3 Revenue — APAC',
    description: 'Quarterly revenue review for the APAC board call.',
    widgets: [
      { id: 'w_rev_month', title: 'Revenue by month', kind: 'line', metric: 'revenue', groupBy: 'month', region: 'APAC', size: 2 },
      { id: 'w_orders_prod', title: 'Orders by product', kind: 'bar', metric: 'orders', groupBy: 'product', region: 'APAC', size: 1 },
      { id: 'w_refunds', title: 'Refunds this quarter', kind: 'kpi', metric: 'refunds', groupBy: 'month', region: 'APAC', size: 1 },
      { id: 'w_rev_prod', title: 'Revenue by product', kind: 'table', metric: 'revenue', groupBy: 'product', region: 'APAC', size: 1 },
      { id: 'w_rev_region', title: 'APAC vs other regions', kind: 'bar', metric: 'revenue', groupBy: 'region', region: 'All', size: 1 },
    ],
  },
  {
    id: 'd_emea_ops',
    title: 'EMEA Ops Weekly',
    description: 'Order volume and refunds for the Monday ops sync.',
    widgets: [
      { id: 'w_emea_orders', title: 'EMEA orders by month', kind: 'bar', metric: 'orders', groupBy: 'month', region: 'EMEA', size: 2 },
      { id: 'w_emea_refunds', title: 'EMEA refunds', kind: 'kpi', metric: 'refunds', groupBy: 'month', region: 'EMEA', size: 1 },
      { id: 'w_emea_prod', title: 'Revenue by product', kind: 'table', metric: 'revenue', groupBy: 'product', region: 'EMEA', size: 1 },
    ],
  },
  {
    id: 'd_board_sep',
    title: 'Board pack — Sept 2026',
    description: 'Company-wide numbers for the September board pack.',
    widgets: [
      { id: 'w_board_rev', title: 'Revenue by region', kind: 'bar', metric: 'revenue', groupBy: 'region', region: 'All', size: 2 },
      { id: 'w_board_orders', title: 'Total orders', kind: 'kpi', metric: 'orders', groupBy: 'month', region: 'All', size: 1 },
    ],
  },
];

/** Seed ops use a fixed time (1 Oct 2026) and node "seed", so they are identical everywhere. */
export function seedOps(): DocOp[] {
  const ops: DocOp[] = [];
  let n = 0;
  const base = Date.UTC(2026, 9, 1, 9, 0, 0);
  const push = (dashId: string, target: string, field: string, value: unknown) => {
    n += 1;
    ops.push({ id: `seed-${n}`, dashId, target, field, value, hlc: encodeHlc(base, n, 'seed'), base: null, device: 'seed' });
  };
  for (const d of DASHBOARDS) {
    push(d.id, 'dash', 'exists', true);
    push(d.id, 'dash', 'title', d.title);
    push(d.id, 'dash', 'description', d.description);
    d.widgets.forEach((w, i) => {
      push(d.id, w.id, 'exists', true);
      push(d.id, w.id, 'title', w.title);
      push(d.id, w.id, 'kind', w.kind);
      push(d.id, w.id, 'metric', w.metric);
      push(d.id, w.id, 'groupBy', w.groupBy);
      push(d.id, w.id, 'region', w.region);
      push(d.id, w.id, 'size', w.size);
      push(d.id, w.id, 'order', i);
    });
  }
  return ops;
}
