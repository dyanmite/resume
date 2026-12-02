import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { renameDevice } from '../core/device';
import { fidelityTotal, verifyRestore } from '../core/fidelity';
import { ago, clock, useEngine, useNow } from '../core/hooks';
import { translateUi } from '../core/translate';
import { STEPS } from '../shared/workflow';
import type { SessionSnapshot } from '../shared/types';

/** L5: records route + back stack on every navigation. */
export function RouteTracker() {
  const engine = useEngine();
  const loc = useLocation();
  useEffect(() => {
    const path = loc.pathname;
    if (engine.session.nav?.path === path) return;
    engine.updateSession(
      (s) => {
        const prev = s.nav?.stack ?? [];
        const stack = prev[prev.length - 2] === path ? prev.slice(0, -1) : prev[prev.length - 1] === path ? prev : [...prev, path].slice(-8);
        s.nav = { path, stack };
      },
      'L5',
      `Route ${path}`,
    );
  }, [loc.pathname, engine]);
  return null;
}

/** Performs a restore's navigation, scrolls to the anchor, focuses the field, then measures fidelity. */
export function RestoreDriver() {
  const engine = useEngine();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const req = engine.navRequest;
  useEffect(() => {
    if (!req) return;
    engine.consumeNavRequest();
    if (location.pathname !== req.path) {
      const stack = req.stack.length && req.stack[req.stack.length - 1] === req.path ? req.stack : [req.path];
      navRef.current(stack[0], { replace: true });
      for (const p of stack.slice(1)) navRef.current(p);
    }
  }, [req, engine]);

  // Separate effect keyed on the restore itself, so route changes don't cancel the check.
  const restore = engine.restore;
  const at = restore?.at;
  useEffect(() => {
    if (!restore || restore.fidelity) return;
    const place = () => {
      const ui = restore.expected.ui;
      if (ui.anchor) document.querySelector(`[data-widget-id="${ui.anchor}"]`)?.scrollIntoView({ block: 'center' });
      if (ui.focusField) document.querySelector<HTMLElement>(`[data-resume-key="${ui.focusField}"]`)?.focus({ preventScroll: true });
    };
    const t1 = setTimeout(place, 250);
    const t3 = setTimeout(place, 600);
    const t2 = setTimeout(() => {
      engine.setFidelity(verifyRestore(restore.expected, (k, h) => engine.session.compute[k]?.inputHash === h));
    }, 1000);
    return () => {
      clearTimeout(t3);
      clearTimeout(t1);
      clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, engine]);
  return null;
}

export const LAYERS: [string, string][] = [
  ['L1', 'Document'],
  ['L2', 'Drafts'],
  ['L3', 'Workflow'],
  ['L4', 'UI / selection'],
  ['L5', 'Navigation'],
  ['L6', 'Computations'],
  ['L7', 'Actions'],
];

/** Seven indicator lights: which layers hold state, and a flash each time one is captured. */
export function LayerStrip({ onOpen }: { onOpen: (layer: string) => void }) {
  const engine = useEngine();
  useNow(5000);
  const s = engine.session;
  const has: Record<string, boolean> = {
    L1: engine.allOps.length > 0,
    L2: Object.keys(s.drafts).length > 0,
    L3: !!s.workflow,
    L4: !!(s.ui.selectedWidget || s.ui.panel),
    L5: !!s.nav,
    L6: Object.keys(s.compute).length > 0,
    L7: !!s.action || engine.outbox.length > 0,
  };
  return (
    <div className="strip" role="group" aria-label="State layers">
      <span className="strip-label">Capture</span>
      {LAYERS.map(([k, name]) => {
        const t = engine.pulses[k];
        return (
          <button
            key={`${k}-${t ?? 0}`}
            className={`led ${has[k] ? 'has' : ''} ${t ? 'fired' : ''}`}
            onClick={() => onOpen(k)}
            title={`${k} ${name}${t ? ` · captured ${ago(t)}` : ''}`}
            aria-label={`${k} ${name}${has[k] ? ', holds state' : ''}`}
          >
            {k.slice(1)}
          </button>
        );
      })}
    </div>
  );
}

function describe(s: SessionSnapshot, dashTitle: (id: string) => string | null, widgetTitle: (id: string) => string) {
  const rows: { layer: string; k: string; v: string }[] = [];
  const dashId = s.ui?.dashId ?? s.workflow?.dashId ?? s.action?.dashId;
  if (s.nav) rows.push({ layer: 'L5', k: 'Page', v: dashId ? (dashTitle(dashId) ?? s.nav.path) : 'Dashboards list' });
  if (s.workflow) rows.push({ layer: 'L3', k: 'Workflow', v: `Add widget · step ${s.workflow.step}/4 ${STEPS[s.workflow.step - 1].label}` });
  const drafts = Object.values(s.drafts);
  if (drafts.length) rows.push({ layer: 'L2', k: 'Unsaved', v: drafts.map((d) => `“${d.value}”`).join(', ').slice(0, 80) });
  if (s.ui?.selectedWidget) rows.push({ layer: 'L4', k: 'Selected', v: widgetTitle(s.ui.selectedWidget) });
  const nc = Object.keys(s.compute).length;
  if (nc) rows.push({ layer: 'L6', k: 'Cached', v: `${nc} computation${nc > 1 ? 's' : ''}, reused if inputs match` });
  if (s.action) rows.push({ layer: 'L7', k: 'Half-done', v: `Share to ${s.action.recipients.length} people, not sent` });
  return rows;
}

/** The Resume Card, styled as a transfer slip: from which device, to this one, carrying what. */
export function ResumeCard() {
  const engine = useEngine();
  const now = useNow(5000);
  const s = engine.offer;
  if (!s) return null;
  const model = engine.model;
  const title = (id: string) => model.dashboards[id]?.title ?? null;
  const widgetTitle = (id: string) => Object.values(model.dashboards).flatMap((d) => d.widgets).find((w) => w.id === id)?.title ?? id;
  const rows = describe(s, title, widgetTitle);
  const { notes } = translateUi(s.ui ?? {}, s.deviceKind, engine.kind);
  const sameDevice = s.device === engine.device.id;

  // The sentence the problem statement asks for: "You were editing this dashboard,
  // at this exact workflow stage, with these unsaved changes."
  const dashId = s.ui?.dashId ?? s.workflow?.dashId ?? s.action?.dashId;
  const dash = dashId ? title(dashId) : null;
  const nDrafts = Object.keys(s.drafts).length;
  const parts: string[] = [];
  if (s.workflow) parts.push(`at step ${s.workflow.step} of 4 (${STEPS[s.workflow.step - 1].label}) of adding a widget`);
  else if (s.action) parts.push('halfway through sharing it');
  if (nDrafts) parts.push(`with ${nDrafts} unsaved change${nDrafts > 1 ? 's' : ''}`);
  const headline = dash ? `You were editing ${dash}${parts.length ? ', ' + parts.join(', ') : ''}.` : 'You were working on another device.';

  return (
    <section className="slip" role="dialog" aria-label="Resume where you left off">
      <header className="slip-head">
        <span>Resume</span>
        <span>
          {clock(s.updatedAt)} · {ago(s.updatedAt, now)}
        </span>
      </header>
      <div className="slip-route">
        <div className="end">
          <span className="cap">From</span>
          <strong>{s.deviceLabel}</strong>
          <span className="cap">{sameDevice ? 'same device' : s.deviceKind}</span>
        </div>
        <div className="wire" aria-hidden="true">
          <span />
        </div>
        <div className="end to">
          <span className="cap">To</span>
          <strong>{sameDevice ? 'this tab' : engine.device.label}</strong>
          <span className="cap">this {engine.kind}</span>
        </div>
      </div>
      <h2 className="slip-title">{headline}</h2>
      <ol className="slip-rows">
        {rows.map((r) => (
          <li key={r.k}>
            <span className="lcode">{r.layer}</span>
            <span className="k">{r.k}</span>
            <span className="v">{r.v}</span>
          </li>
        ))}
      </ol>
      {notes.length > 0 && <p className="slip-note">Adapts to this {engine.kind}: {notes.join(' · ')}</p>}
      <footer className="slip-actions">
        <button className="btn primary" autoFocus onClick={() => engine.applyRestore(s, 'remote')}>
          Resume exactly
        </button>
        <button className="btn" onClick={() => engine.dataOnly()}>
          Data only
        </button>
        <button className="btn ghost" onClick={() => engine.dismissOffer()}>
          Start fresh
        </button>
      </footer>
    </section>
  );
}

/** After a restore: a report of what came back, checked on screen, field by field. */
export function RestoreNotice({ onDetails }: { onDetails: () => void }) {
  const engine = useEngine();
  const [hidden, setHidden] = useState<number | null>(null);
  const r = engine.restore;
  if (!r || hidden === r.at) return null;
  const total = fidelityTotal(r.fidelity);
  const head =
    r.mode === 'remote'
      ? `from ${r.from.deviceLabel}`
      : r.recoveredFromServer
        ? 'from the server (local data was cleared)'
        : engine.uncleanShutdown
          ? 'after an unexpected close'
          : 'where you left off';
  const segments: boolean[] = (r.fidelity ?? []).flatMap((row) => [...Array(row.restored).fill(true), ...Array(row.captured - row.restored).fill(false)]);
  return (
    <section className="report" role="status" aria-live="polite">
      <header className="report-head">
        <div>
          <span className="cap">Restored</span> <strong>{head}</strong>
        </div>
        <button className="btn ghost small" onClick={() => setHidden(r.at)}>
          Dismiss
        </button>
      </header>
      {total ? (
        <>
          <div className="meter" aria-hidden="true">
            {segments.map((ok, i) => (
              <i key={i} className={ok ? 'ok' : 'miss'} style={{ animationDelay: `${i * 45}ms` }} />
            ))}
          </div>
          <div className="score">
            <span>
              Fidelity <b className={total.pct === 100 ? 'ok-text' : 'warn-text'}>{total.pct}%</b>
            </span>
            <span className="muted">
              {total.restored}/{total.captured} fields checked on screen
            </span>
          </div>
          <ul className="report-rows">
            {r.fidelity!.map((row, i) => {
              const [code, ...rest] = row.layer.split(' ');
              return (
                <li key={row.layer} style={{ animationDelay: `${i * 70}ms` }}>
                  <span className="lcode">{code}</span>
                  <span>{rest.join(' ')}</span>
                  <span className="mono">
                    {row.restored}/{row.captured}
                  </span>
                  <span className={row.missing.length ? 'warn-text mono' : 'ok-text mono'}>{row.missing.length ? `missing ${row.missing.join(', ')}` : '✓'}</span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <div className="score muted">Checking the page against what was captured…</div>
      )}
      {r.notes.length > 0 && <p className="report-note">{r.notes.join(' · ')}</p>}
      {r.sinceYouLeft.length > 0 && (
        <p className="report-note since">
          Since you left: {r.sinceYouLeft.map((x) => `${engine.label(x.device)} changed ${x.widgets.length} widget${x.widgets.length > 1 ? 's' : ''}`).join('; ')}. Highlighted on the canvas.
        </p>
      )}
      <button className="link small" onClick={onDetails}>
        Open the full report in the Inspector
      </button>
    </section>
  );
}


export function SyncPill() {
  const engine = useEngine();
  const now = useNow(2000);
  const [open, setOpen] = useState(false);
  const conflicts = engine.model.conflicts.length;
  const blocked = engine.outbox.filter((i) => i.status === 'held' || i.status === 'quarantined');
  const n = engine.unsyncedCount;
  let state: string = engine.status;
  let text = 'Synced';
  if (engine.status === 'offline') text = `Offline · ${n} change${n === 1 ? '' : 's'} saved on this device`;
  else if (engine.status === 'reconnecting') text = 'Reconnecting…';
  else if (engine.status === 'saving') text = 'Saving…';
  if (blocked.length) {
    state = 'alert';
    text = `${blocked.length} action${blocked.length > 1 ? 's' : ''} need${blocked.length > 1 ? '' : 's'} you`;
  }
  if (conflicts) {
    state = 'alert';
    text = `${conflicts} conflict${conflicts > 1 ? 's' : ''} — review`;
  }
  return (
    <div className="pill-wrap">
      <button className={`pill ${state}`} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="sync-pill">
        <span className="dot" />
        {text}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Sync details">
          <dl className="kv mono small">
            <dt>Last sync</dt>
            <dd>{engine.lastSyncAt ? ago(engine.lastSyncAt, now) : 'never'}</dd>
            <dt>Unsynced</dt>
            <dd>{engine.pending.length} edits</dd>
            <dt>Role</dt>
            <dd>{engine.role}</dd>
          </dl>
          <div className="eyebrow">Outbox</div>
          {engine.outbox.length === 0 && <p className="muted small">Empty. Actions run as soon as you are online.</p>}
          <ul className="outbox">
            {engine.outbox.map((i) => (
              <li key={i.key} className={i.status}>
                <div className="row between">
                  <strong>{i.type === 'deleteWidget' ? 'Delete widget' : i.type === 'share' ? 'Share' : 'Publish'}</strong>
                  <span className={`tag ${i.status === 'pending' ? 'warn' : 'danger'}`}>{i.status}</span>
                </div>
                {i.reason && <div className="small muted">{i.reason}{i.status === 'quarantined' && engine.roleChangedAt ? ` Changed at ${clock(engine.roleChangedAt)}.` : ''}</div>}
                <div className="mono tiny muted">key {i.key} · queued {ago(i.createdAt, now)}</div>
                {i.status === 'held' && (
                  <div className="row">
                    <button className="btn small primary" onClick={() => engine.confirmIntent(i.key)}>
                      Delete anyway
                    </button>
                    <button className="btn small" onClick={() => engine.discardIntent(i.key)}>
                      Keep widget
                    </button>
                  </div>
                )}
                {i.status === 'quarantined' && (
                  <div className="row">
                    <button className="btn small" onClick={() => engine.retryIntent(i.key)}>
                      Retry
                    </button>
                    <button className="btn small" onClick={() => engine.discardIntent(i.key)}>
                      Discard
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function DevicesMenu() {
  const engine = useEngine();
  const now = useNow(5000);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(engine.device.label);
  const others = Object.values(engine.remote).sort((a, b) => b.updatedAt - a.updatedAt);
  const link = `${location.origin}/w/${engine.ws}`;
  return (
    <div className="pill-wrap">
      <button className="btn ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="mono small dev-label">{engine.device.label} ·</span>
        <span className="muted small dev-count">{others.length} other</span>
      </button>
      {open && (
        <div className="popover right" role="dialog" aria-label="Devices">
          <label className="field">
            <span>This device</span>
            <div className="row">
              <input value={name} onChange={(e) => setName(e.target.value)} />
              <button
                className="btn"
                onClick={() => {
                  renameDevice(name);
                  location.reload();
                }}
              >
                Rename
              </button>
            </div>
          </label>
          <div className="eyebrow">Open on another device</div>
          <div className="row">
            <code className="mono small ellipsis">{link}</code>
            <button className="btn small" onClick={() => void navigator.clipboard?.writeText(link)}>
              Copy
            </button>
          </div>
          <div className="eyebrow">Other devices</div>
          {others.length === 0 && <p className="muted small">None yet. Open the link above on a tablet or another browser.</p>}
          <ul className="devices">
            {others.map((s) => (
              <li key={s.device}>
                <div>
                  <strong>{s.deviceLabel}</strong> <span className="muted small">{s.deviceKind}</span>
                  <div className="mono tiny muted">
                    {ago(s.updatedAt, now)} · {s.nav?.path.replace(`/w/${engine.ws}`, '') || '/'}
                    {s.workflow ? ` · wizard step ${s.workflow.step}` : ''}
                  </div>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    engine.offerFrom(s.device);
                    setOpen(false);
                  }}
                >
                  Resume here
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ChaosPanel({ onClose }: { onClose: () => void }) {
  const engine = useEngine();
  const [err, setErr] = useState('');
  const role = (r: 'viewer' | 'owner') => engine.setRole(r).then(() => setErr(''), () => setErr('Needs a connection.'));
  return (
    <section className="chaos" aria-label="Chaos panel">
      <div className="row between">
        <span className="eyebrow">Chaos panel</span>
        <button className="btn ghost small" onClick={onClose}>
          Close
        </button>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={engine.chaos.offline} onChange={(e) => engine.setOffline(e.target.checked)} data-testid="chaos-offline" />
        <span>Cut network</span>
      </label>
      <label className="field">
        <span>Latency</span>
        <select value={engine.chaos.latency} onChange={(e) => engine.setLatency(Number(e.target.value))}>
          <option value={0}>0 ms</option>
          <option value={300}>300 ms</option>
          <option value={2000}>2000 ms</option>
        </select>
      </label>
      <div className="grid2">
        <button className="btn" onClick={() => engine.crash()} title="Reload without the normal save-on-exit">
          Crash tab
        </button>
        <button className="btn" onClick={() => void engine.wipeLocal()} title="Delete this device's IndexedDB, then reload">
          Wipe local data
        </button>
        <button className="btn" onClick={() => void role('viewer')}>
          Revoke edit role
        </button>
        <button className="btn" onClick={() => void role('owner')}>
          Restore role
        </button>
      </div>
      {err && <p className="small danger-text">{err}</p>}
      <ol className="log mono tiny">
        {engine.events
          .filter((e) => e.layer === 'chaos' || e.layer === 'sync' || e.layer === 'L7')
          .slice(0, 6)
          .map((e, i) => (
            <li key={i}>
              {clock(e.t)} {e.msg}
            </li>
          ))}
      </ol>
    </section>
  );
}

type Tab = 'layers' | 'events' | 'fidelity' | 'metrics';
export function Inspector({ tab, setTab, onClose, layer, setLayer }: { tab: Tab; setTab: (t: Tab) => void; onClose: () => void; layer: string; setLayer: (l: string) => void }) {
  const engine = useEngine();
  const s = engine.session;
  const ref = useRef<HTMLDivElement>(null);
  const layers: Record<string, unknown> = {
    L1: {
      ops: engine.allOps.length,
      unsynced: engine.pending.length,
      cursor: engine.cursor,
      conflicts: engine.model.conflicts.map((c) => ({ field: `${c.target}.${c.field}`, a: c.older.value, b: c.newer.value })),
      latest: engine.allOps.slice(-8).reverse().map((o) => ({ hlc: o.hlc, base: o.base, set: `${o.target}.${o.field}`, value: o.value, device: engine.label(o.device) })),
    },
    L2: s.drafts,
    L3: s.workflow,
    L4: s.ui,
    L5: s.nav,
    L6: Object.fromEntries(Object.entries(s.compute).map(([k, v]) => [k, { inputHash: v.inputHash, computeMs: v.computeMs, computedAt: new Date(v.computedAt).toISOString(), stats: v.stats }])),
    L7: { action: s.action, outbox: engine.outbox, role: engine.role },
  };
  const names: Record<string, string> = { L1: 'Document', L2: 'Drafts', L3: 'Workflow', L4: 'UI', L5: 'Navigation', L6: 'Computations', L7: 'Actions' };
  const sm = [...engine.metrics.syncMs].sort((a, b) => a - b);
  const pct = (p: number) => (sm.length ? sm[Math.min(sm.length - 1, Math.floor(p * sm.length))] : 0);
  const f = engine.restore?.fidelity;
  return (
    <section className="inspector" ref={ref} aria-label="State inspector">
      <header className="row between">
        <div className="row">
          <span className="eyebrow">State inspector</span>
          {(['layers', 'events', 'fidelity', 'metrics'] as Tab[]).map((t) => (
            <button key={t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="row mono tiny">
          <span>hlc {s.hlc.split(':').slice(0, 2).join(':')}</span>
          <button className="tab" onClick={onClose}>
            close
          </button>
        </div>
      </header>
      {tab === 'layers' && (
        <div className="insp-body">
          <ul className="insp-tabs">
            {Object.keys(layers).map((k) => (
              <li key={k}>
                <button className={layer === k ? 'on' : ''} onClick={() => setLayer(k)}>
                  {k} {names[k]}
                </button>
              </li>
            ))}
          </ul>
          <pre>{JSON.stringify(layers[layer], null, 2)}</pre>
        </div>
      )}
      {tab === 'events' && (
        <ol className="insp-log">
          {engine.events.map((e, i) => (
            <li key={i}>
              <span className="t">{new Date(e.t).toLocaleTimeString()}</span> <span className="l">{e.layer}</span> {e.msg}
            </li>
          ))}
        </ol>
      )}
      {tab === 'fidelity' && (
        <div className="insp-pad">
          {!f && <p>No restore in this session yet. Reload, crash the tab, or open this workspace on another device.</p>}
          {f && (
            <table className="insp-table">
              <thead>
                <tr>
                  <th>Layer</th>
                  <th>Captured</th>
                  <th>Restored on screen</th>
                  <th>Missing</th>
                </tr>
              </thead>
              <tbody>
                {f.map((r) => (
                  <tr key={r.layer}>
                    <td>{r.layer}</td>
                    <td>{r.captured}</td>
                    <td>{r.restored}</td>
                    <td>{r.missing.join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {engine.restore && <p>Source: {engine.restore.mode === 'remote' ? engine.restore.from.deviceLabel : 'this device'} · snapshot {engine.restore.from.hlc.split(':').slice(0, 2).join(':')}</p>}
        </div>
      )}
      {tab === 'metrics' && (
        <div className="insp-pad">
          <table className="insp-table">
            <tbody>
              <tr><td>Sync round trip p50 / p95</td><td>{pct(0.5)} ms / {pct(0.95)} ms ({sm.length} samples)</td></tr>
              <tr><td>Local write lag (last / max)</td><td>{engine.metrics.lastWriteLagMs} ms / {engine.metrics.maxWriteLagMs} ms — the most work a crash can lose</td></tr>
              <tr><td>Ops in log</td><td>{engine.allOps.length}</td></tr>
              <tr><td>Session snapshot size</td><td>{new Blob([JSON.stringify(s)]).size} bytes</td></tr>
              <tr><td>Device</td><td>{engine.device.id} · {engine.kind}</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function TopBar({ onInspector, onChaos, onLayer }: { onInspector: () => void; onChaos: () => void; onLayer: (l: string) => void }) {
  const engine = useEngine();
  const loc = useLocation();
  const dashId = loc.pathname.split('/d/')[1];
  const dash = dashId ? engine.model.dashboards[dashId] : null;
  return (
    <header className="topbar">
      <div className="row crumbs">
        <Link to="/" className="brand">
          Resume
        </Link>
        <span className="crumb mono">/</span>
        <Link to={`/w/${engine.ws}`} className="crumb mono">
          {engine.ws}
        </Link>
        {dash && (
          <>
            <span className="crumb mono">/</span>
            <span className="crumb ellipsis">{dash.title}</span>
          </>
        )}
      </div>
      <LayerStrip onOpen={onLayer} />
      <div className="row tools">
        <SyncPill />
        <DevicesMenu />
        <button className="tool" onClick={onInspector} title="Inspector (Ctrl+.)">
          Inspector <kbd>Ctrl .</kbd>
        </button>
        <button className="tool" onClick={onChaos} title="Chaos panel (Ctrl+Shift+K)">
          Chaos <kbd>Ctrl ⇧ K</kbd>
        </button>
      </div>
    </header>
  );
}
