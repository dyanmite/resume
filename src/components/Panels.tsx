import { useEngine, ago } from '../core/hooks';
import type { Conflict, Widget } from '../shared/doc';
import { TEAM } from '../shared/seed';
import type { DocOp } from '../shared/types';
import { hlcTime } from '../shared/hlc';

const FIELDS: { field: 'title' | 'kind' | 'metric' | 'groupBy' | 'region'; label: string; options?: string[] }[] = [
  { field: 'title', label: 'Title' },
  { field: 'kind', label: 'Chart', options: ['line', 'bar', 'kpi', 'table'] },
  { field: 'metric', label: 'Metric', options: ['revenue', 'orders', 'refunds'] },
  { field: 'groupBy', label: 'Group by', options: ['month', 'region', 'product'] },
  { field: 'region', label: 'Region', options: ['All', 'APAC', 'EMEA', 'NA', 'LATAM'] },
];

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

/** Conflict Card: both values side by side, the user picks. Nothing is lost silently. */
export function ConflictCard({ c }: { c: Conflict }) {
  const engine = useEngine();
  const side = (op: DocOp, tag: string) => (
    <div className="conflict-side">
      <div className="mono small muted">
        {tag} · {engine.label(op.device)} · {ago(hlcTime(op.hlc))}
      </div>
      <div className="conflict-val">{show(op.value)}</div>
      <button className="btn" onClick={() => engine.resolveConflict(c, op)}>
        Keep this
      </button>
    </div>
  );
  return (
    <div className="conflict" role="group" aria-label={`Conflict on ${c.field}`}>
      <div className="conflict-head">
        <strong>Conflict · {c.field}</strong>
        <span className="muted small">Both devices changed this while apart. Showing the newer one until you choose.</span>
      </div>
      <div className="conflict-cols">
        {side(c.older, 'A')}
        {side(c.newer, 'B')}
      </div>
    </div>
  );
}

/** L2 drafts: edits are kept as drafts until "Apply". They are never overwritten by sync. */
export function PropertiesPanel({ w, onClose }: { w: Widget; onClose: () => void }) {
  const engine = useEngine();
  const drafts = engine.session.drafts;
  const conflicts = engine.conflictsFor(w.dashId).filter((c) => c.target === w.id);
  const pendingDelete = engine.outbox.find((i) => i.type === 'deleteWidget' && i.widgetId === w.id);
  const myDrafts = Object.entries(drafts).filter(([k]) => k.startsWith(`${w.id}:`));

  const setDraft = (field: string, label: string, value: string) => {
    const key = `${w.id}:${field}`;
    const committed = String((w as unknown as Record<string, unknown>)[field] ?? '');
    engine.updateSession((s) => {
      if (value === committed) delete s.drafts[key];
      else s.drafts[key] = { value, label: `${w.title} · ${label}`, updatedAt: Date.now(), base: s.drafts[key]?.base ?? engine.currentHlc(w.dashId, w.id, field) };
    }, 'L2');
  };

  const apply = () => {
    for (const [key, d] of myDrafts) engine.edit(w.dashId, w.id, key.split(':')[1], d.value, d.base);
    engine.updateSession((s) => {
      for (const [key] of myDrafts) delete s.drafts[key];
    }, 'L2', `Applied ${myDrafts.length} draft(s)`);
  };
  const discard = () =>
    engine.updateSession((s) => {
      for (const [key] of myDrafts) delete s.drafts[key];
    }, 'L2', 'Discarded drafts');

  return (
    <aside className="panel sheet" data-panel="properties" aria-label="Widget properties">
      <header className="panel-head">
        <div>
          <div className="eyebrow">Properties</div>
          <div className="mono small muted">
            Last edit {engine.label(w.lastDevice)} · {ago(hlcTime(w.lastHlc))}
          </div>
        </div>
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="panel-body stack">
        {conflicts.map((c) => (
          <ConflictCard key={`${c.target}.${c.field}`} c={c} />
        ))}
        {FIELDS.map(({ field, label, options }) => {
          const key = `${w.id}:${field}`;
          const draft = drafts[key];
          const value = draft?.value ?? String(w[field]);
          const common = {
            'data-resume-key': `draft.${key}`,
            value,
            onFocus: () => engine.updateSession((s) => void (s.ui.focusField = `draft.${key}`)),
          };
          return (
            <label className={`field ${draft ? 'dirty' : ''}`} key={field}>
              <span>
                {label} {draft && <em className="tag warn">unsaved</em>}
              </span>
              {options ? (
                <select {...common} onChange={(e) => setDraft(field, label, e.target.value)}>
                  {options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input {...common} onChange={(e) => setDraft(field, label, e.target.value)} />
              )}
            </label>
          );
        })}
        <div className="row">
          <button className="btn primary" disabled={!myDrafts.length} onClick={apply}>
            Apply {myDrafts.length ? `(${myDrafts.length})` : ''}
          </button>
          <button className="btn ghost" disabled={!myDrafts.length} onClick={discard}>
            Discard
          </button>
        </div>
        <hr />
        <button
          className="btn danger-outline"
          disabled={!!pendingDelete}
          onClick={() =>
            engine.queueIntent({ type: 'deleteWidget', dashId: w.dashId, widgetId: w.id, assumes: { widgetHlc: w.lastHlc }, needs: 'editor' })
          }
        >
          {pendingDelete ? `Delete ${pendingDelete.status}` : 'Delete widget'}
        </button>
        <p className="hint">Deletes are queued as intents. If someone edits this widget before the delete runs, it is held for your confirmation.</p>
      </div>
    </aside>
  );
}

/** L7a: a half-done action. The dialog's state is captured, so it reopens on another device. */
export function ShareDialog({ dashId, title }: { dashId: string; title: string }) {
  const engine = useEngine();
  const a = engine.session.action;
  if (!a || a.dashId !== dashId) return null;
  const toggle = (id: string) =>
    engine.updateSession((s) => {
      if (!s.action) return;
      s.action.recipients = s.action.recipients.includes(id) ? s.action.recipients.filter((x) => x !== id) : [...s.action.recipients, id];
    }, 'L7', 'Share: recipients changed');
  const close = () => engine.updateSession((s) => void (s.action = null), 'L7', 'Share cancelled');
  const send = () => {
    engine.queueIntent({ type: 'share', dashId, payload: { recipients: a.recipients.map((r) => TEAM.find((t) => t.id === r)?.name ?? r), message: a.message }, needs: 'editor' });
    engine.updateSession((s) => void (s.action = null), 'L7', 'Share sent to outbox');
  };
  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Share dashboard">
      <div className="modal" data-panel="share">
        <header className="panel-head">
          <div>
            <div className="eyebrow">Share</div>
            <strong>{title}</strong>
          </div>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
        </header>
        <div className="panel-body stack">
          <span data-resume-key="action.recipients" data-resume-value={a.recipients.join(',')} hidden />
          <div className="people">
            {TEAM.map((p) => (
              <label key={p.id} className="person">
                <input type="checkbox" checked={a.recipients.includes(p.id)} onChange={() => toggle(p.id)} />
                <span>
                  {p.name} <span className="muted small">{p.role}</span>
                </span>
              </label>
            ))}
          </div>
          <label className="field">
            <span>Message</span>
            <textarea
              data-resume-key="action.message"
              rows={3}
              value={a.message}
              placeholder="Numbers for Thursday's call."
              onChange={(e) => {
                const v = e.target.value;
                engine.updateSession((s) => void (s.action && (s.action.message = v)), 'L7');
              }}
            />
          </label>
        </div>
        <footer className="panel-foot">
          <span className="muted small">{engine.isOnline() ? 'Sends now.' : 'Offline: will send when you reconnect.'}</span>
          <button className="btn primary" disabled={!a.recipients.length} onClick={send}>
            Send to {a.recipients.length || '…'}
          </button>
        </footer>
      </div>
    </div>
  );
}
