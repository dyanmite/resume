import { useState } from 'react';
import { useEngine, ago } from '../core/hooks';
import { formatValue } from '../shared/data';
import type { GroupBy, Metric, Region, WidgetKind, WizardData, WizardStep } from '../shared/types';
import { STEPS, maxValidStep } from '../shared/workflow';
import { WidgetChart } from './WidgetChart';

const KINDS: { kind: WidgetKind; label: string; hint: string }[] = [
  { kind: 'line', label: 'Line', hint: 'Trend over time' },
  { kind: 'bar', label: 'Bar', hint: 'Compare groups' },
  { kind: 'kpi', label: 'KPI', hint: 'One number' },
  { kind: 'table', label: 'Table', hint: 'Exact values' },
];
const METRICS: Metric[] = ['revenue', 'orders', 'refunds'];
const GROUPS: GroupBy[] = ['month', 'region', 'product'];
const REGIONS: Region[] = ['All', 'APAC', 'EMEA', 'NA', 'LATAM'];

/** L3 workflow: the "Add widget" wizard. Every change is captured as it happens. */
export function Wizard({ dashId, onClose }: { dashId: string; onClose: () => void }) {
  const engine = useEngine();
  const wf = engine.session.workflow;
  // The API key lives only in component memory: never captured, never synced (N5).
  const [apiKey, setApiKey] = useState('');
  if (!wf || wf.dashId !== dashId) return null;
  const d = wf.data;
  const max = maxValidStep(d);

  const set = (patch: Partial<WizardData>, msg?: string) =>
    engine.updateSession((s) => {
      if (!s.workflow) return;
      s.workflow.data = { ...s.workflow.data, ...patch };
      s.workflow.updatedAt = Date.now();
    }, 'L3', msg);
  const go = (step: WizardStep) =>
    engine.updateSession((s) => {
      if (!s.workflow) return;
      s.workflow.step = step;
      s.workflow.updatedAt = Date.now();
    }, 'L3', `Wizard → step ${step}`);

  const cacheKey = `preview:${dashId}`;
  const cache = d.metric && d.groupBy ? engine.cachedPreview(cacheKey, d.metric, d.groupBy, d.region ?? 'All') : null;

  const finish = () => {
    if (!d.kind || !d.metric || !d.groupBy || !d.title) return;
    const id = engine.addWidget(dashId, { title: d.title.trim(), kind: d.kind, metric: d.metric, groupBy: d.groupBy, region: d.region ?? 'All' });
    engine.updateSession(
      (s) => {
        s.workflow = null;
        delete s.compute[cacheKey];
        s.ui = { ...s.ui, panel: 'properties', selectedWidget: id, anchor: id, focusField: null };
      },
      'L3',
      'Wizard finished: widget added',
    );
  };

  const summary = (step: WizardStep) => {
    if (step === 1) return d.kind ? <span data-resume-key="wf.kind" data-resume-value={d.kind}>{d.kind}</span> : null;
    if (step === 2)
      return d.source ? (
        <span data-resume-key="wf.source" data-resume-value={d.source}>
          {d.source === 'ledger' ? 'Sales ledger' : 'REST'}
          {d.endpoint && (
            <span data-resume-key="wf.endpoint" data-resume-value={d.endpoint} hidden>
              {d.endpoint}
            </span>
          )}
        </span>
      ) : null;
    if (step === 3)
      return d.title ? (
        <span>
          <span data-resume-key="wf.title" data-resume-value={d.title}>{d.title}</span>
          {d.metric && <span data-resume-key="wf.metric" data-resume-value={d.metric} hidden />}
          {d.groupBy && <span data-resume-key="wf.groupBy" data-resume-value={d.groupBy} hidden />}
          {d.region && <span data-resume-key="wf.region" data-resume-value={d.region} hidden />}
        </span>
      ) : null;
    return null;
  };

  return (
    <aside className="panel sheet wizard" data-panel="wizard" data-wizard-step={wf.step} aria-label="Add widget">
      <header className="panel-head">
        <div>
          <div className="eyebrow">Add widget</div>
          <div className="muted small mono">Step {wf.step} saved {ago(wf.updatedAt)}</div>
        </div>
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
      </header>
      <ol className="rail">
        {STEPS.map((s) => (
          <li key={s.step} className={s.step === wf.step ? 'on' : s.step < wf.step ? 'done' : ''}>
            <button disabled={s.step > max} onClick={() => go(s.step)}>
              <span className="mono">{s.step}</span> {s.label}
            </button>
            {s.step !== wf.step && <span className="rail-val mono">{summary(s.step)}</span>}
          </li>
        ))}
      </ol>

      <div className="panel-body">
        {wf.step === 1 && (
          <div className="choices" data-resume-key="wf.kind" data-resume-value={d.kind ?? ''}>
            {KINDS.map((k) => (
              <button key={k.kind} className={`choice ${d.kind === k.kind ? 'on' : ''}`} aria-pressed={d.kind === k.kind} onClick={() => set({ kind: k.kind }, `Type: ${k.kind}`)}>
                <strong>{k.label}</strong>
                <span className="muted small">{k.hint}</span>
              </button>
            ))}
          </div>
        )}

        {wf.step === 2 && (
          <div className="stack" data-resume-key="wf.source" data-resume-value={d.source ?? ''}>
            <label className="radio">
              <input type="radio" name="source" checked={d.source === 'ledger'} onChange={() => set({ source: 'ledger' }, 'Source: ledger')} />
              <span>
                <strong>Sales ledger</strong> <span className="muted small">Built-in · Jul–Sep 2026 · 1,472 rows</span>
              </span>
            </label>
            <label className="radio">
              <input type="radio" name="source" checked={d.source === 'rest'} onChange={() => set({ source: 'rest' }, 'Source: REST')} />
              <span>
                <strong>REST endpoint</strong> <span className="muted small">Your own JSON API</span>
              </span>
            </label>
            {d.source === 'rest' && (
              <>
                <label className="field">
                  <span>Endpoint URL</span>
                  <input data-resume-key="wf.endpoint" value={d.endpoint ?? ''} placeholder="https://api.example.com/sales" onChange={(e) => set({ endpoint: e.target.value })} />
                </label>
                <label className="field">
                  <span>API key</span>
                  <input type="password" data-resume="secret" autoComplete="off" value={apiKey} placeholder="sk_live_…" onChange={(e) => setApiKey(e.target.value)} />
                  <span className="hint">Never saved or synced. You re-enter it after a restore.</span>
                </label>
                <p className="hint">The demo still reads the built-in ledger; the endpoint is only stored.</p>
              </>
            )}
          </div>
        )}

        {wf.step === 3 && (
          <div className="stack">
            <label className="field">
              <span>Title</span>
              <input
                data-resume-key="wf.title"
                value={d.title ?? ''}
                placeholder="e.g. APAC revenue by product"
                onFocus={() => engine.updateSession((s) => void (s.ui.focusField = 'wf.title'))}
                onChange={(e) => set({ title: e.target.value })}
              />
            </label>
            <div className="row3">
              <label className="field">
                <span>Metric</span>
                <select data-resume-key="wf.metric" value={d.metric ?? ''} onChange={(e) => set({ metric: e.target.value as Metric })}>
                  <option value="" disabled>
                    Choose
                  </option>
                  {METRICS.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Group by</span>
                <select data-resume-key="wf.groupBy" value={d.groupBy ?? ''} onChange={(e) => set({ groupBy: e.target.value as GroupBy })}>
                  <option value="" disabled>
                    Choose
                  </option>
                  {GROUPS.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Region</span>
                <select data-resume-key="wf.region" value={d.region ?? 'All'} onChange={(e) => set({ region: e.target.value as Region })}>
                  {REGIONS.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            </div>
            {cache && (
              <div className="preview" data-cache-key={cache.fresh ? cacheKey : undefined} data-cache-hash={cache.fresh ? cache.entry!.inputHash : undefined}>
                <div className="preview-head">
                  <span className="eyebrow">Preview</span>
                  <button className="btn" onClick={() => engine.runPreview(cacheKey, d.metric!, d.groupBy!, d.region ?? 'All')}>
                    {cache.entry ? 'Recompute' : 'Run preview'}
                  </button>
                </div>
                {cache.fresh && cache.entry ? (
                  <>
                    <div className="mono small muted">
                      Cached · inputs {cache.hash} unchanged · computed in {cache.entry.computeMs} ms, {ago(cache.entry.computedAt)}
                    </div>
                    <div className="stats mono">
                      <span>Total {formatValue(d.metric!, cache.entry.stats.total)}</span>
                      <span>Median/order {formatValue(d.metric!, cache.entry.stats.median)}</span>
                      <span>P90/order {formatValue(d.metric!, cache.entry.stats.p90)}</span>
                    </div>
                  </>
                ) : (
                  <div className="mono small muted">{cache.entry ? 'Inputs changed since the last run. Result is stale.' : 'Not computed yet.'}</div>
                )}
              </div>
            )}
          </div>
        )}

        {wf.step === 4 && d.kind && d.metric && d.groupBy && (
          <div className="stack">
            <div className="review card">
              <div className="widget-title">{d.title}</div>
              <WidgetChart w={{ kind: d.kind, metric: d.metric, groupBy: d.groupBy, region: d.region ?? 'All' }} />
            </div>
            <dl className="kv mono small">
              <dt>Type</dt>
              <dd>{d.kind}</dd>
              <dt>Source</dt>
              <dd>{d.source}</dd>
              <dt>Metric</dt>
              <dd>
                {d.metric} by {d.groupBy}
              </dd>
              <dt>Region</dt>
              <dd>{d.region ?? 'All'}</dd>
            </dl>
          </div>
        )}
      </div>

      <footer className="panel-foot">
        <button className="btn ghost" disabled={wf.step === 1} onClick={() => go((wf.step - 1) as WizardStep)}>
          Back
        </button>
        {wf.step < 4 ? (
          <button className="btn primary" disabled={wf.step >= max} onClick={() => go((wf.step + 1) as WizardStep)}>
            Next
          </button>
        ) : (
          <button className="btn primary" onClick={finish}>
            Add widget
          </button>
        )}
      </footer>
    </aside>
  );
}
