import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ChaosPanel, Inspector, RestoreDriver, RestoreNotice, ResumeCard, RouteTracker, TopBar } from './components/Shell';
import { pkey } from './core/device';
import { getEngine, type Engine } from './core/engine';
import { EngineContext, ago, useEngine, useNow } from './core/hooks';
import { hlcTime } from './shared/hlc';
import { Demo } from './pages/Demo';
import { Editor } from './pages/Editor';

const LAST_WS = pkey('resume.lastWs');

function newCode() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => a[b % a.length]).join('');
}

const SPEC: { code: string; layer: string; example: string; rule: string }[] = [
  { code: 'L1', layer: 'Document', example: 'widget titles, metrics', rule: 'per-field merge; conflicts shown' },
  { code: 'L2', layer: 'Drafts', example: 'typed, not applied', rule: 'never overwritten' },
  { code: 'L3', layer: 'Workflow', example: 'wizard step 3 of 4', rule: 'furthest valid step' },
  { code: 'L4', layer: 'UI', example: 'selection, panel, focus', rule: 'translated per device' },
  { code: 'L5', layer: 'Navigation', example: 'route + back stack', rule: 'restored with history' },
  { code: 'L6', layer: 'Computations', example: 'preview totals, p90', rule: 'reused if inputs match' },
  { code: 'L7', layer: 'Actions', example: 'half-sent share, outbox', rule: 're-checked on replay' },
];

const LOG: { t: string; dev: string; code: string; text: string; tone?: 'warn' | 'ok' }[] = [
  { t: '14:02:07', dev: 'Laptop A', code: 'L5', text: 'Opened Q3 Revenue — APAC' },
  { t: '14:02:15', dev: 'Laptop A', code: 'L4', text: 'Selected “Orders by product”' },
  { t: '14:02:21', dev: 'Laptop A', code: 'L2', text: 'Typed “Orders by product (Q3)”, not applied' },
  { t: '14:02:40', dev: 'Laptop A', code: 'L3', text: 'Add widget → step 3, Configure' },
  { t: '14:02:44', dev: 'Laptop A', code: 'L6', text: 'Preview computed, inputs 56cb0abf' },
  { t: '14:02:51', dev: 'Laptop A', code: '—', text: 'Network lost. Edits keep landing in IndexedDB.', tone: 'warn' },
  { t: '14:04:02', dev: 'Tablet B', code: 'L2–L7', text: 'Resume exactly: route, step 3, draft, selection, cached preview' },
  { t: '14:04:03', dev: 'Tablet B', code: 'N4', text: 'Fidelity 100% — 9 of 9 fields found on screen', tone: 'ok' },
  { t: '14:06:30', dev: 'Laptop A', code: 'L1', text: 'Back online. Offline edits merged; nothing lost or run twice.', tone: 'ok' },
];

const RULES = [
  { n: '01', title: 'Unsaved work is never overwritten.', text: 'A half-typed title stays yours until you apply or discard it, whatever arrives from other devices.', spec: 'L2 · drafts carry the version they started from' },
  { n: '02', title: 'Conflicts are shown, not hidden.', text: 'If two devices change the same field while apart, both values stay on screen until you pick one.', spec: 'L1 · hybrid logical clocks, per-field registers' },
  { n: '03', title: 'Queued actions are checked again.', text: 'A delete queued offline waits for you if someone edited the widget meanwhile. A share is blocked if your role changed. Nothing runs twice.', spec: 'L7 · preconditions + permission + idempotency key' },
  { n: '04', title: 'Secrets never leave the field.', text: 'Passwords, API keys, tokens and card numbers are dropped before anything is stored or sent. You type them again.', spec: 'N5 · scrubbed on the device and again on the server' },
];

const PROOF = [
  ['Handoff', 'Laptop offline mid-wizard; tablet restores step, inputs, draft, cached preview at 100% fidelity'],
  ['Offline edit', 'Edit stays on the device; reaches the other device after reconnect'],
  ['Conflict', 'Both offline rename one widget; Conflict Card on both; resolving on one clears both'],
  ['Crash', 'Reload without save-on-exit; step and endpoint back; API key absent from storage and requests'],
  ['Revoked role', 'Share queued offline, role revoked; quarantined, not executed'],
  ['Stale delete', 'Delete queued offline, widget edited elsewhere; held for confirmation'],
  ['Two tabs', 'Network off; edit in one tab appears in the other; older tab offers the newer place'],
];

function Landing() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const last = localStorage.getItem(LAST_WS);
  return (
    <main className="landing">
      <nav className="l-nav">
        <span className="brand">Resume</span>
        <div className="l-links">
          <a href="#how">How it works</a>
          <a href="#proof">Proof</a>
          <a href="https://github.com/dyanmite/resume" target="_blank" rel="noreferrer">
            Source
          </a>
          <Link className="btn primary" to="/demo">
            Try the demo
          </Link>
        </div>
      </nav>

      <section className="l-hero">
        <div className="l-hero-text">
          <div className="eyebrow">SNH'26 · Web Development · SNH-WD-01</div>
          <h1 className="serif">
            Close the laptop.
            <br />
            Keep going on
            <br />
            the tablet.
          </h1>
          <p className="define">
            <span className="serif">re·sume</span> <span className="mono">/rɪˈzjuːm/ · verb</span> — to continue after a pause, from where you left off.
          </p>
          <p className="lede">
            Other apps sync your data. Resume syncs your <em>place</em>: the wizard step, the edit you hadn’t applied, the widget you had selected, the share you were
            halfway through.
          </p>
          <div className="row">
            <Link className="btn primary big" to="/demo">
              Try it with two devices
            </Link>
            <button className="btn big" onClick={() => navigate(`/w/${newCode()}`)}>
              Open a workspace
            </button>
          </div>
          <form
            className="join"
            onSubmit={(e) => {
              e.preventDefault();
              const c = code.trim().toLowerCase();
              if (/^[a-z0-9]{4,16}$/.test(c)) navigate(`/w/${c}`);
            }}
          >
            <input aria-label="Workspace code" placeholder="Have a code from another device?" value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn">Join</button>
            {last && (
              <Link className="link small" to={`/w/${last}`}>
                Continue {last}
              </Link>
            )}
          </form>
        </div>

        <aside className="spec" aria-label="What Resume captures">
          <header>
            <span>Spec sheet</span>
            <span>Capture · 7 layers</span>
          </header>
          <table>
            <tbody>
              {SPEC.map((r, i) => (
                <tr key={r.code}>
                  <td>
                    <span className="led has demo-led" style={{ animationDelay: `${i * 0.45}s` }}>
                      {r.code.slice(1)}
                    </span>
                  </td>
                  <td>
                    <strong>{r.layer}</strong>
                    <span className="muted">{r.example}</span>
                  </td>
                  <td className="rule">{r.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <footer>One merge rule per kind of state. Nothing is last-write-wins by accident.</footer>
        </aside>
      </section>

      <section id="how" className="l-log">
        <div className="l-section-head">
          <span className="eyebrow">01 — How it works</span>
          <h2 className="serif">What happens when the Wi-Fi drops.</h2>
          <p className="muted">An example session, written the way the State Inspector logs it.</p>
        </div>
        <ol className="log-sheet">
          {LOG.map((e) => (
            <li key={e.t} className={e.tone ?? ''}>
              <span className="t">{e.t}</span>
              <span className="dev">{e.dev}</span>
              <span className="lcode">{e.code}</span>
              <span className="text">{e.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="l-rules">
        <div className="l-section-head">
          <span className="eyebrow">02 — Rules it keeps</span>
          <h2 className="serif">Four ways it refuses to lose your work.</h2>
        </div>
        <ol className="rules">
          {RULES.map((r) => (
            <li key={r.n}>
              <span className="num">{r.n}</span>
              <div>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
              </div>
              <span className="rule-spec">{r.spec}</span>
            </li>
          ))}
        </ol>
      </section>

      <section id="proof" className="l-proof">
        <div className="l-section-head">
          <span className="eyebrow">03 — Proof</span>
          <h2 className="serif">Measured, not claimed.</h2>
          <p className="muted">
            Seven browser scenarios, each with two isolated devices, plus 21 unit tests. Run them with <code>npm run e2e</code> and <code>npm test</code>.
          </p>
        </div>
        <table className="proof">
          <tbody>
            {PROOF.map(([name, what], i) => (
              <tr key={name}>
                <td className="mono">{String(i + 1).padStart(2, '0')}</td>
                <td>
                  <strong>{name}</strong>
                </td>
                <td className="muted">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <footer className="l-foot">
        <span>Resume · built for SNH'26 by Jash Trehan, with Claude Code as an AI pair programmer.</span>
        <span>Demo data is fictional. Workspaces expire after 21 days.</span>
      </footer>
    </main>
  );
}

function DashboardList() {
  const engine = useEngine();
  const navigate = useNavigate();
  const now = useNow(5000);
  const dashes = Object.values(engine.model.dashboards).sort((a, b) => (a.lastHlc ?? '') < (b.lastHlc ?? '') ? 1 : -1);
  const create = () => {
    const id = `d_${newCode()}`;
    engine.edit(id, 'dash', 'exists', true, null);
    engine.edit(id, 'dash', 'title', 'Untitled dashboard', null);
    engine.edit(id, 'dash', 'description', 'New dashboard.', null);
    navigate(`/w/${engine.ws}/d/${id}`);
  };
  return (
    <main className="page">
      <header className="row between page-head">
        <div>
          <h1>Dashboards</h1>
          <p className="muted small">
            Workspace <span className="mono">{engine.ws}</span>. Open this link on another device to continue there.
          </p>
        </div>
        <button className="btn primary" onClick={create}>
          New dashboard
        </button>
      </header>
      {dashes.length === 0 ? (
        <p className="muted">{engine.status === 'offline' ? 'Offline. Connect once to load this workspace.' : 'Loading workspace…'}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Widgets</th>
              <th>Last edited</th>
              <th>By</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {dashes.map((d) => {
              const unsynced = engine.pending.some((o) => o.dashId === d.id);
              return (
                <tr key={d.id} onClick={() => navigate(`/w/${engine.ws}/d/${d.id}`)}>
                  <td>
                    <Link to={`/w/${engine.ws}/d/${d.id}`}>{d.title}</Link>
                  </td>
                  <td className="mono">{d.widgets.length}</td>
                  <td className="mono">{ago(hlcTime(d.lastHlc), now)}</td>
                  <td>{engine.label(d.lastDevice)}</td>
                  <td>
                    <span className={`state-dot ${unsynced ? 'warn' : 'ok'}`} /> {unsynced ? 'On this device only' : 'Synced'}
                    {d.publishedAt ? <span className="tag ok">Published</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}

function Workspace() {
  const { ws = '' } = useParams();
  const [engine, setEngine] = useState<Engine | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!/^[a-z0-9]{4,16}$/.test(ws)) {
      setError('That workspace code is not valid.');
      return;
    }
    localStorage.setItem(LAST_WS, ws);
    getEngine(ws).then((e) => {
      // Exposed so the /demo page can drive each frame (same origin only).
      (window as unknown as { __resume?: Engine }).__resume = e;
      setEngine(e);
    }, (e) => setError(String(e)));
  }, [ws]);
  if (error)
    return (
      <main className="page narrow">
        <p>{error}</p>
        <Link to="/">Back</Link>
      </main>
    );
  if (!engine) return <main className="page narrow mono muted">Opening workspace…</main>;
  return (
    <EngineContext.Provider value={engine}>
      <WorkspaceChrome />
    </EngineContext.Provider>
  );
}

function WorkspaceChrome() {
  const [inspector, setInspector] = useState(false);
  const [tab, setTab] = useState<'layers' | 'events' | 'fidelity' | 'metrics'>('layers');
  const [chaos, setChaos] = useState(false);
  const [layer, setLayer] = useState('L1');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') setInspector((v) => !v);
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setChaos((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className={`app ${inspector ? 'with-inspector' : ''}`}>
      <RouteTracker />
      <RestoreDriver />
      <TopBar
        onInspector={() => setInspector((v) => !v)}
        onChaos={() => setChaos((v) => !v)}
        onLayer={(l) => {
          setLayer(l);
          setTab('layers');
          setInspector(true);
        }}
      />
      <Routes>
        <Route index element={<DashboardList />} />
        <Route path="d/:dashId" element={<Editor />} />
      </Routes>
      <div className="floating">
        <ResumeCard />
        <RestoreNotice
          onDetails={() => {
            setTab('fidelity');
            setInspector(true);
          }}
        />
      </div>
      {chaos && <ChaosPanel onClose={() => setChaos(false)} />}
      {inspector && <Inspector tab={tab} setTab={setTab} layer={layer} setLayer={setLayer} onClose={() => setInspector(false)} />}
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/demo" element={<Demo />} />
      <Route path="/w/:ws/*" element={<Workspace />} />
    </Routes>
  );
}
