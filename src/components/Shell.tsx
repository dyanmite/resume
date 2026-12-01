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

function describe(s: SessionSnapshot, dashTitle: (id: string) => string | null) {
  const lines: { k: string; v: string }[] = [];
  const dashId = s.ui?.dashId ?? s.workflow?.dashId ?? s.action?.dashId;
  if (s.nav) lines.push({ k: 'Page', v: dashId ? (dashTitle(dashId) ?? s.nav.path) : 'Dashboards list' });
  if (s.workflow) lines.push({ k: 'Workflow', v: `Add widget · step ${s.workflow.step}/4 ${STEPS[s.workflow.step - 1].label}` });
  const nd = Object.keys(s.drafts).length;
  if (nd) lines.push({ k: 'Unsaved', v: `${nd} change${nd > 1 ? 's' : ''}: ${Object.values(s.drafts).map((d) => `“${d.value}”`).join(', ')}`.slice(0, 90) });
  if (s.ui?.selectedWidget) lines.push({ k: 'Selected', v: s.ui.selectedWidget });
  const nc = Object.keys(s.compute).length;
  if (nc) lines.push({ k: 'Cached', v: `${nc} computation${nc > 1 ? 's' : ''} (reused if inputs match)` });
  if (s.action) lines.push({ k: 'Half-done', v: `Share · ${s.action.recipients.length} recipient(s), not sent` });
  return lines;
}

/** The Resume Card: shown when another device has a newer working state. */
export function ResumeCard() {
  const engine = useEngine();
  const now = useNow(5000);
  const s = engine.offer;
  if (!s) return null;
  const model = engine.model;
  const title = (id: string) => model.dashboards[id]?.title ?? null;
  const widgetTitle = (id: string) => Object.values(model.dashboards).flatMap((d) => d.widgets).find((w) => w.id === id)?.title ?? id;
  const lines = describe(s, title).map((l) => (l.k === 'Selected' ? { ...l, v: widgetTitle(l.v) } : l));
  const { notes } = translateUi(s.ui ?? {}, s.deviceKind, engine.kind);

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
    <section className="resume-card" role="dialog" aria-label="Resume where you left off">
      <div className="mono small muted">
        From {s.deviceLabel}
        {s.device === engine.device.id ? '' : ` (${s.deviceKind})`} ·{ago(s.updatedAt, now)} · {clock(s.updatedAt)}
      </div>
      <h2>{headline}</h2>
      <ul className="checklist mono">
        {lines.map((l) => (
          <li key={l.k}>
            <span className="k">{l.k}</span>
            <span>{l.v}</span>
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <p className="muted small">
          Adapted for this {engine.kind}: {notes.join(' · ')}
        </p>
      )}
      <div className="row">
        <button className="btn primary" autoFocus onClick={() => engine.applyRestore(s, 'remote')}>
          Resume exactly
        </button>
        <button className="btn" onClick={() => engine.dataOnly()}>
          Data only
        </button>
        <button className="btn ghost" onClick={() => engine.dismissOffer()}>
          Start fresh
        </button>
      </div>
    </section>
  );
}

/** After a restore: what came back, from where, how faithfully, and what changed meanwhile. */
export function RestoreNotice({ onDetails }: { onDetails: () => void }) {
  const engine = useEngine();
  const [hidden, setHidden] = useState<number | null>(null);
  const r = engine.restore;
  if (!r || hidden === r.at) return null;
  const total = fidelityTotal(r.fidelity);
  const head =
    r.mode === 'remote'
      ? `Resumed from ${r.from.deviceLabel}`
      : r.recoveredFromServer
        ? 'Local data was cleared. Recovered this device’s session from the server'
        : engine.uncleanShutdown
          ? 'Recovered after an unexpected close'
          : 'Resumed where you left off';
  return (
    <section className="notice" role="status" aria-live="polite">
      <div className="row between">
        <strong>{head}</strong>
        <button className="btn ghost small" onClick={() => setHidden(r.at)}>
          Dismiss
        </button>
      </div>
      <div className="mono small">
        {total ? (
          <>
            Fidelity <b className={total.pct === 100 ? 'ok-text' : 'warn-text'}>{total.pct}%</b> ({total.restored}/{total.captured} fields checked on screen)
          </>
        ) : (
          'Checking what was restored…'
        )}
      </div>
      {r.notes.length > 0 && <div className="small muted">{r.notes.join(' · ')}</div>}
      {r.sinceYouLeft.length > 0 && (
        <div className="small">
          Since you left:{' '}
          {r.sinceYouLeft.map((x) => `${engine.label(x.device)} changed ${x.widgets.length} widget${x.widgets.length > 1 ? 's' : ''}`).join('; ')} (highlighted).
        </div>
      )}
      <button className="link small" onClick={onDetails}>
        Show details in the Inspector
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
    state = 'conflict';
    text = `${blocked.length} action${blocked.length > 1 ? 's' : ''} need${blocked.length > 1 ? '' : 's'} you`;
  }
  if (conflicts) {
    state = 'conflict';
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
        <span className="mono small">{engine.device.label}</span>
        <span className="muted small"> · {others.length} other</span>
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
export function Inspector({ tab, setTab, onClose }: { tab: Tab; setTab: (t: Tab) => void; onClose: () => void }) {
  const engine = useEngine();
  const [layer, setLayer] = useState('L1');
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

export function TopBar({ onInspector, onChaos }: { onInspector: () => void; onChaos: () => void }) {
  const engine = useEngine();
  const loc = useLocation();
  const dashId = loc.pathname.split('/d/')[1];
  const dash = dashId ? engine.model.dashboards[dashId] : null;
  return (
    <header className="topbar">
      <div className="row">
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
      <div className="row">
        <SyncPill />
        <DevicesMenu />
        <button className="btn ghost" onClick={onInspector} title="Ctrl+.">
          Inspector
        </button>
        <button className="btn ghost" onClick={onChaos} title="Ctrl+Shift+K">
          Chaos
        </button>
      </div>
    </header>
  );
}
