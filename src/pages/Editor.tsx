import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { WidgetChart } from '../components/WidgetChart';
import { PropertiesPanel, ShareDialog } from '../components/Panels';
import { Wizard } from '../components/Wizard';
import { useEngine, ago, useNow } from '../core/hooks';
import type { Widget } from '../shared/doc';
import { hlcTime } from '../shared/hlc';

export function Editor() {
  const { dashId = '' } = useParams();
  const engine = useEngine();
  const now = useNow(1000);
  const dash = engine.model.dashboards[dashId];
  const ui = engine.session.ui;
  const canvasRef = useRef<HTMLDivElement>(null);

  // L4: remember which dashboard this device is looking at.
  useEffect(() => {
    if (engine.session.ui.dashId !== dashId) engine.updateSession((s) => void (s.ui = { dashId }), 'L4', `Opened dashboard ${dashId}`);
  }, [dashId, engine]);

  // L4 semantic scroll anchor: the widget nearest the top of the viewport, not a pixel offset.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const cards = Array.from(document.querySelectorAll<HTMLElement>('.canvas [data-widget-id]'));
        const top = cards.find((c) => c.getBoundingClientRect().bottom > 120);
        const id = top?.dataset.widgetId ?? null;
        if (id && id !== engine.session.ui.anchor) engine.updateSession((s) => void (s.ui.anchor = id), 'L4', `Scroll anchor: ${id}`);
      }, 300);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    canvasRef.current?.addEventListener('scroll', onScroll, { passive: true });
    const el = canvasRef.current;
    return () => {
      window.removeEventListener('scroll', onScroll);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [engine]);

  if (!dash) {
    return (
      <main className="page narrow">
        <p className="muted">{engine.everSynced ? 'This dashboard does not exist.' : 'Loading… (connect once to load this workspace)'}</p>
        <Link to={`/w/${engine.ws}`}>All dashboards</Link>
      </main>
    );
  }

  const selected = dash.widgets.find((w) => w.id === ui.selectedWidget) ?? null;
  const conflicts = engine.conflictsFor(dashId);
  const drafts = Object.entries(engine.session.drafts);
  const wizardOpen = ui.panel === 'wizard' && engine.session.workflow?.dashId === dashId;
  const select = (w: Widget) =>
    engine.updateSession((s) => void (s.ui = { ...s.ui, selectedWidget: w.id, panel: 'properties', anchor: w.id, focusField: null }), 'L4', `Selected ${w.title}`);
  const closePanel = () => engine.updateSession((s) => void (s.ui = { ...s.ui, panel: null, focusField: null }), 'L4', 'Closed panel');
  const openWizard = () =>
    engine.updateSession(
      (s) => {
        if (!s.workflow || s.workflow.dashId !== dashId) s.workflow = { dashId, step: 1, data: {}, startedAt: Date.now(), updatedAt: Date.now() };
        s.ui = { ...s.ui, panel: 'wizard', focusField: null };
      },
      'L3',
      'Wizard opened',
    );
  const closeWizard = () => engine.updateSession((s) => void (s.ui = { ...s.ui, panel: null }), 'L4', 'Wizard hidden (progress kept)');
  const share = () =>
    engine.updateSession((s) => void (s.action = s.action?.dashId === dashId ? s.action : { type: 'share', dashId, recipients: [], message: '' }), 'L7', 'Share dialog opened');
  const publish = () => engine.queueIntent({ type: 'publish', dashId, needs: 'owner' });
  const lastShare = engine.allOps.filter((o) => o.dashId === dashId && o.field === 'lastShare').sort((a, b) => (a.hlc < b.hlc ? 1 : -1))[0];

  return (
    <div className={`editor ${ui.panel ? 'with-panel' : ''}`}>
      <nav className="layers" aria-label="Widgets">
        <div className="rail-head">
          <span className="eyebrow">Widgets</span>
          <span className="eyebrow">{String(dash.widgets.length).padStart(2, '0')}</span>
        </div>
        <ul>
          {dash.widgets.map((w, i) => (
            <li key={w.id}>
              <button className={w.id === ui.selectedWidget ? 'on' : ''} onClick={() => select(w)}>
                <span className="idx">{String(i + 1).padStart(2, '0')}</span>
                <span className="ellipsis">{w.title}</span>
                <span className="kind">{w.kind}</span>
              </button>
            </li>
          ))}
        </ul>
        {drafts.length > 0 && (
          <div className="drafts">
            <div className="rail-head">
              <span className="eyebrow warn-text">Unsaved</span>
              <span className="eyebrow warn-text">{String(drafts.length).padStart(2, '0')}</span>
            </div>
            <ul>
              {drafts.map(([k, d]) => (
                <li key={k} data-resume-key={`draft.${k}`} data-resume-value={d.value}>
                  <span className="muted small">{d.label}</span>
                  <span className="mono small ellipsis">“{d.value}”</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {engine.session.workflow?.dashId === dashId && !wizardOpen && (
          <button className="resume-chip" onClick={openWizard}>
            Wizard in progress · step {engine.session.workflow.step}/4
          </button>
        )}
      </nav>

      <main className="canvas" ref={canvasRef}>
        <header className="canvas-head">
          <div>
            <div className="eyebrow head-meta">
              Dashboard · {dash.widgets.length} widgets · last edit {engine.label(dash.lastDevice)}, {ago(hlcTime(dash.lastHlc), now)}
            </div>
            <h1>{dash.title}</h1>
            <p className="muted">
              {dash.description}
              {dash.publishedAt && <span className="tag ok">Published {ago(dash.publishedAt, now)}</span>}
              {lastShare && (
                <span className="tag">Shared with {((lastShare.value as { to: string[] }).to ?? []).join(', ')}</span>
              )}
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={share}>
              Share
            </button>
            <button className="btn" onClick={publish}>
              Publish
            </button>
            <button className="btn primary" onClick={openWizard}>
              Add widget
            </button>
          </div>
        </header>
        {conflicts.length > 0 && (
          <div className="banner danger" role="status">
            {conflicts.length} conflict{conflicts.length > 1 ? 's' : ''}: both devices changed the same field while apart.{' '}
            <button
              className="link"
              onClick={() => {
                const w = dash.widgets.find((x) => x.id === conflicts[0].target);
                if (w) select(w);
              }}
            >
              Review
            </button>
          </div>
        )}
        <div className="grid">
          {dash.widgets.map((w, i) => {
            const hasConflict = conflicts.some((c) => c.target === w.id);
            const del = engine.outbox.find((i) => i.type === 'deleteWidget' && i.widgetId === w.id);
            const lit = (engine.highlights[w.id] ?? 0) > now;
            return (
              <article
                key={w.id}
                data-widget-id={w.id}
                aria-selected={w.id === ui.selectedWidget}
                tabIndex={0}
                className={`card widget size-${w.size} ${w.id === ui.selectedWidget ? 'selected' : ''} ${hasConflict ? 'has-conflict' : ''} ${del ? 'pending-delete' : ''} ${lit ? 'lit' : ''}`}
                onClick={() => select(w)}
                onKeyDown={(e) => e.key === 'Enter' && select(w)}
              >
                <header>
                  <span className="idx">{String(i + 1).padStart(2, '0')}</span>
                  <span className="widget-title">{w.title}</span>
                  <span className="wtag">
                    {w.metric} · {w.groupBy} · {w.region}
                  </span>
                </header>
                <WidgetChart w={w} wide={w.size === 2 && engine.kind !== 'phone'} />
                {(hasConflict || del || lit) && (
                  <footer className="mono small">
                    {hasConflict && <span className="tag danger">conflict</span>}
                    {del && <span className="tag warn">delete {del.status}</span>}
                    {lit && <span className="tag info">changed on {engine.label(w.lastDevice)}</span>}
                  </footer>
                )}
              </article>
            );
          })}
          {dash.widgets.length === 0 && <p className="muted">No widgets yet. Add one to start.</p>}
        </div>
        <p className="mono small muted foot-note">Figures computed on this device from the built-in sales ledger, Jul–Sep 2026.</p>
      </main>

      {wizardOpen && <Wizard dashId={dashId} onClose={closeWizard} />}
      {ui.panel === 'properties' && selected && <PropertiesPanel w={selected} onClose={closePanel} />}
      <ShareDialog dashId={dashId} title={dash.title} />
    </div>
  );
}
