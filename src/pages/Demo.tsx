/**
 * Two-device demo in one browser window. Each frame gets its own "profile"
 * (window.name), so it has its own device id and IndexedDB: the laptop and the
 * tablet really are two separate clients talking through the server.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Engine } from '../core/engine';

const LAPTOP = { w: 1440, h: 900 };
const TABLET = { w: 834, h: 1112 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newCode = () => 'demo' + Math.random().toString(36).slice(2, 8);

function engineOf(frame: HTMLIFrameElement | null): Engine | null {
  try {
    return (frame?.contentWindow as unknown as { __resume?: Engine })?.__resume ?? null;
  } catch {
    return null;
  }
}

async function waitFor(get: () => Engine | null, ms = 8000): Promise<Engine> {
  const t0 = Date.now();
  for (;;) {
    const e = get();
    if (e) return e;
    if (Date.now() - t0 > ms) throw new Error('frame did not load');
    await sleep(100);
  }
}

type Status = { online: boolean; status: string; unsynced: number } | null;

export function Demo() {
  const [ws, setWs] = useState(newCode);
  const [tabletOn, setTabletOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [scale, setScale] = useState(0.4);
  const [lap, setLap] = useState<Status>(null);
  const [tab, setTab] = useState<Status>(null);
  const stage = useRef<HTMLDivElement>(null);
  const laptopFrame = useRef<HTMLIFrameElement>(null);
  const tabletFrame = useRef<HTMLIFrameElement>(null);

  // One scale for both devices, so their sizes stay true to each other.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const gap = 40;
      const capH = 34;
      const byW = (el.clientWidth - gap - 32) / (LAPTOP.w + TABLET.w);
      const byH = (el.clientHeight - capH - 24) / TABLET.h;
      setScale(Math.max(0.2, Math.min(byW, byH, 0.75)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Read each frame's engine twice a second for the status captions.
  useEffect(() => {
    const t = setInterval(() => {
      const read = (f: HTMLIFrameElement | null): Status => {
        const e = engineOf(f);
        return e ? { online: e.isOnline(), status: e.status, unsynced: e.unsyncedCount } : null;
      };
      setLap(read(laptopFrame.current));
      setTab(read(tabletFrame.current));
    }, 500);
    return () => clearInterval(t);
  }, []);

  const run = useCallback(async (step: number, fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setDone((d) => ({ ...d, [step]: true }));
    } finally {
      setBusy(false);
    }
  }, []);

  const fillIn = () =>
    run(1, async () => {
      const e = await waitFor(() => engineOf(laptopFrame.current));
      const dash = 'd_q3apac';
      e.goTo(`/w/${ws}/d/${dash}`);
      await sleep(700);
      e.updateSession((s) => void (s.ui = { ...s.ui, dashId: dash, selectedWidget: 'w_orders_prod', panel: 'properties', anchor: 'w_orders_prod' }), 'L4', 'Selected Orders by product');
      await sleep(600);
      const base = e.currentHlc(dash, 'w_orders_prod', 'title');
      const text = 'Orders by product (Q3, APAC)';
      for (let i = 1; i <= text.length; i++) {
        e.updateSession((s) => void (s.drafts['w_orders_prod:title'] = { value: text.slice(0, i), label: 'Orders by product · Title', updatedAt: Date.now(), base }), 'L2');
        await sleep(28);
      }
      await sleep(500);
      e.updateSession(
        (s) => {
          s.workflow = { dashId: dash, step: 1, data: {}, startedAt: Date.now(), updatedAt: Date.now() };
          s.ui = { ...s.ui, panel: 'wizard' };
        },
        'L3',
        'Wizard opened',
      );
      for (const [step, data] of [
        [1, { kind: 'bar' }],
        [2, { kind: 'bar', source: 'ledger' }],
        [3, { kind: 'bar', source: 'ledger', title: 'Refunds by region', metric: 'refunds', groupBy: 'region', region: 'All' }],
      ] as const) {
        await sleep(550);
        e.updateSession((s) => {
          if (!s.workflow) return;
          s.workflow.data = { ...data };
          s.workflow.step = step;
          s.workflow.updatedAt = Date.now();
        }, 'L3', `Wizard → step ${step}`);
      }
      await sleep(500);
      e.runPreview(`preview:${dash}`, 'refunds', 'region', 'All');
      await sleep(1200); // let the last change reach the server
    });

  const cut = () =>
    run(2, async () => {
      const e = await waitFor(() => engineOf(laptopFrame.current));
      e.setOffline(!e.chaos.offline);
    });

  const openTablet = () =>
    run(3, async () => {
      setTabletOn(true);
    });

  const conflict = () =>
    run(4, async () => {
      const l = await waitFor(() => engineOf(laptopFrame.current));
      const t = await waitFor(() => engineOf(tabletFrame.current));
      l.setOffline(true);
      await sleep(300);
      l.edit('d_q3apac', 'w_rev_month', 'title', 'Revenue by month (USD)');
      t.edit('d_q3apac', 'w_rev_month', 'title', 'Monthly revenue, APAC');
      await sleep(2500);
      l.setOffline(false);
    });

  const reset = () => {
    setWs(newCode());
    setTabletOn(false);
    setDone({});
  };

  const laptopOffline = lap ? !lap.online : false;
  const steps = [
    { n: 1, title: 'Work on the laptop', text: 'Select a widget, type an edit without applying it, walk the Add-widget wizard to step 3, run a preview.', action: 'Do it for me', fn: fillIn, enabled: true },
    { n: 2, title: laptopOffline ? 'Laptop is offline' : 'Cut the laptop’s network', text: 'Same as closing the lid on a train. Its last state is already on the server.', action: laptopOffline ? 'Reconnect laptop' : 'Cut network', fn: cut, enabled: !!lap },
    { n: 3, title: 'Pick up the tablet', text: 'A fresh device with nothing stored. It should know exactly where you were.', action: tabletOn ? 'Tablet is on' : 'Turn on tablet', fn: openTablet, enabled: !tabletOn },
    { n: 4, title: 'Disagree on purpose', text: 'Both rename the same widget while the laptop is offline, then it reconnects.', action: 'Make a conflict', fn: conflict, enabled: tabletOn && !!tab },
  ];

  const caption = (name: string, size: { w: number; h: number }, s: Status, on = true) => (
    <figcaption>
      <span className={`state-led ${!on ? 'off' : !s ? 'boot' : s.online ? (s.status === 'synced' ? 'ok' : 'busy') : 'down'}`} />
      <strong>{name}</strong>
      <span className="muted">
        {size.w} × {size.h}
      </span>
      <span className="cap-status">{!on ? 'off' : !s ? 'starting' : !s.online ? `offline · ${s.unsynced} kept on device` : s.status}</span>
    </figcaption>
  );

  return (
    <div className="demo">
      <header className="demo-top">
        <div className="row">
          <Link to="/" className="brand">
            Resume
          </Link>
          <span className="crumb mono">/</span>
          <span className="crumb">Two-device demo</span>
        </div>
        <div className="row">
          <span className="mono small muted">
            workspace <b className="ink">{ws}</b>
          </span>
          <button className="tool" onClick={reset}>
            Reset
          </button>
        </div>
      </header>

      <ol className="steps">
        {steps.map((s) => (
          <li key={s.n} className={done[s.n] ? 'done' : ''}>
            <span className="num">{String(s.n).padStart(2, '0')}</span>
            <div className="step-text">
              <strong>{s.title}</strong>
              <p>{s.text}</p>
            </div>
            <button className={`btn ${s.n === nextStep(done) ? 'primary' : ''}`} disabled={busy || !s.enabled} onClick={() => void s.fn()}>
              {s.action}
            </button>
          </li>
        ))}
      </ol>

      <div className="stage" ref={stage}>
        <figure className="device laptop">
          {caption('Laptop A', LAPTOP, lap)}
          <div className="bezel" style={{ width: LAPTOP.w * scale + 20, height: LAPTOP.h * scale + 20 }}>
            <div className="screen" style={{ width: LAPTOP.w * scale, height: LAPTOP.h * scale }}>
              <iframe
                key={`l-${ws}`}
                ref={laptopFrame}
                name="resume-profile-laptop"
                title="Laptop A"
                src={`/w/${ws}?device=${encodeURIComponent('Laptop A')}`}
                style={{ width: LAPTOP.w, height: LAPTOP.h, transform: `scale(${scale})` }}
              />
            </div>
          </div>
          <div className="hinge" style={{ width: LAPTOP.w * scale + 64 }} />
        </figure>

        <figure className="device tablet">
          {caption('Tablet B', TABLET, tab, tabletOn)}
          <div className="bezel round" style={{ width: TABLET.w * scale + 28, height: TABLET.h * scale + 28 }}>
            <div className="screen" style={{ width: TABLET.w * scale, height: TABLET.h * scale }}>
              {tabletOn ? (
                <iframe
                  key={`t-${ws}`}
                  ref={tabletFrame}
                  name="resume-profile-tablet"
                  title="Tablet B"
                  src={`/w/${ws}?device=${encodeURIComponent('Tablet B')}`}
                  style={{ width: TABLET.w, height: TABLET.h, transform: `scale(${scale})` }}
                />
              ) : (
                <div className="screen-off">
                  <span className="mono">Tablet is off</span>
                  <span className="muted small">Step 03 turns it on</span>
                </div>
              )}
            </div>
          </div>
        </figure>
      </div>
      <p className="demo-foot mono">
        Both screens are the real app, each with its own storage, syncing through the same server. Click inside either one.
      </p>
    </div>
  );
}

function nextStep(done: Record<number, boolean>) {
  for (const n of [1, 2, 3, 4]) if (!done[n]) return n;
  return 0;
}
