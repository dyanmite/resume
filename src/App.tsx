import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ChaosPanel, Inspector, RestoreDriver, RestoreNotice, ResumeCard, RouteTracker, TopBar } from './components/Shell';
import { getEngine, type Engine } from './core/engine';
import { EngineContext, ago, useEngine, useNow } from './core/hooks';
import { hlcTime } from './shared/hlc';
import { Editor } from './pages/Editor';

const LAST_WS = 'resume.lastWs';

function newCode() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => a[b % a.length]).join('');
}

function Landing() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const last = localStorage.getItem(LAST_WS);
  return (
    <main className="landing">
      <header className="landing-top">
        <span className="brand">Resume</span>
        <span className="mono small muted">SNH'26 · Web Development · SNH-WD-01</span>
      </header>
      <section className="hero">
        <h1 className="serif">
          Close the laptop.
          <br />
          Keep going on the tablet.
        </h1>
        <p className="lede">Other apps sync your data. Resume syncs your place: the wizard step, the unsaved edits, the selected widget, the half-sent share.</p>
        <div className="row">
          <button className="btn primary big" onClick={() => navigate(`/w/${newCode()}`)}>
            Open a demo workspace
          </button>
          {last && (
            <Link className="btn big" to={`/w/${last}`}>
              Continue {last}
            </Link>
          )}
        </div>
        <form
          className="row join"
          onSubmit={(e) => {
            e.preventDefault();
            const c = code.trim().toLowerCase();
            if (/^[a-z0-9]{4,16}$/.test(c)) navigate(`/w/${c}`);
          }}
        >
          <input aria-label="Workspace code" placeholder="Workspace code from your other device" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn">Join</button>
        </form>
      </section>
      <section className="numbered">
        <div>
          <span className="mono num">01</span>
          <h3>Capture</h3>
          <p>Seven kinds of state, each saved to this device within a fraction of a second. Passwords and API keys are never captured.</p>
        </div>
        <div>
          <span className="mono num">02</span>
          <h3>Sync</h3>
          <p>Works offline. On reconnect each kind merges by its own rule: documents by field, drafts never overwritten, queued actions re-checked.</p>
        </div>
        <div>
          <span className="mono num">03</span>
          <h3>Resume</h3>
          <p>Open any device and get the exact working state back, adapted to its screen, with a measured fidelity score.</p>
        </div>
      </section>
      <footer className="mono small muted landing-foot">Demo data is fictional. Workspaces expire after 21 days.</footer>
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
    getEngine(ws).then(setEngine, (e) => setError(String(e)));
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
      <TopBar onInspector={() => setInspector((v) => !v)} onChaos={() => setChaos((v) => !v)} />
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
      {inspector && <Inspector tab={tab} setTab={setTab} onClose={() => setInspector(false)} />}
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/w/:ws/*" element={<Workspace />} />
    </Routes>
  );
}
