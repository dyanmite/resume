# Resume — websites that resume themselves

**SNH'26 · Web Development track · Problem SNH-WD-01 (StateSync Web)**

> Other apps sync your data. Resume syncs your place.

**Live:** https://resume-dusky-nu-81.vercel.app · **Two-device demo:** https://resume-dusky-nu-81.vercel.app/demo

Start building a dashboard on a laptop, lose the connection, pick up a tablet: Resume
reconstructs the exact working state — the dashboard, the wizard step and its inputs,
the unsaved edits, the selected widget, a cached calculation, a half-filled Share dialog —
and tells you how faithfully it restored it.

## Problem
Web apps save data, not context. When a tab crashes, the network drops, the browser closes
or you switch device, you lose the wizard step, the half-typed edit, the selection and the
action you were about to take. Re-finding your place costs time and causes duplicated or
lost work.

## Target users
- People who work across a laptop, tablet and phone (analysts, ops, finance teams).
- Field and mobile workers with unreliable connections.
- Product teams who want "resume anywhere" without building it per app.

## Solution
A local-first engine that treats working state as **seven layers**, each with its own
capture, sync and conflict rule, plus a dashboard builder that uses it.

| Layer | Example | Rule on conflict |
|---|---|---|
| L1 Document | widget titles, metrics | per-field merge; a **Conflict Card** if both devices changed the same field while apart |
| L2 Drafts | typed but not applied | never overwritten; carried to the other device |
| L3 Workflow | Add-widget wizard, step 3/4 | furthest valid step wins |
| L4 UI | selected widget, open panel, scroll anchor, focus | translated to the new device (side panel → sheet) |
| L5 Navigation | route + back stack | restored with the stack |
| L6 Computations | preview totals, median, p90 | reused only if the input hash still matches |
| L7 Actions | half-filled Share dialog; offline Share/Publish/Delete | re-checked on the server: permission + preconditions, exactly once |

## Key features
- **Two-device demo at `/demo`**: a real laptop and a real tablet side by side in one browser window (each frame has its own device id and IndexedDB), with guided steps: work, cut the network, pick up the tablet, make a conflict.
- **Layer lights**: seven indicators in the top bar show which layers hold state and flash as each one is captured.
- **Resume Card** on any device: what you were doing, where, with what unsaved changes. *Resume exactly / Data only / Start fresh.*
- **Crash and close recovery** on the same device, automatically.
- **Offline editing** with a visible outbox; reconnect merges everything.
- **Multiple tabs** on one device stay live with each other (BroadcastChannel), even offline.
- **Conflict Card** for real concurrent edits: both values, both devices, you choose.
- **Intent outbox**: queued deletes are *held* if someone edited the widget meanwhile; actions are *quarantined* if your role was revoked; nothing runs twice.
- **Device translation**: state is stored as intent, not pixels.
- **Fidelity score**: after every restore the page is checked against what was captured.
- **Privacy-safe capture**: passwords, API keys, tokens and card numbers are never stored or sent.
- **State Inspector** (`Ctrl+.`) and **Chaos Panel** (`Ctrl+Shift+K`): cut the network, add latency, crash the tab, wipe local data, revoke permission.

## Architecture
```
 Browser (each device)                                    Vercel
┌──────────────────────────────────────────────┐        ┌──────────────────────────────┐
│ React UI  (dashboard builder, wizard, cards) │        │ POST /api/sync  (handler.ts) │
│    │ updateSession / edit / queueIntent       │  HTTP  │  1 seed workspace once       │
│ ┌──▼───────────── Engine (engine.ts) ──────┐ │ ─────► │  2 append ops                │
│ │ L1 ops + HLC + conflict detection        │ │        │  3 store session snapshot    │
│ │ L2–L7 session snapshot (privacy-scrubbed)│ │ ◄───── │  4 replay intents: role,     │
│ │ outbox · restore · fidelity · translate  │ │        │    preconditions, once       │
│ └──┬───────────────────────────────────────┘ │        │  5 return ops since cursor   │
│    │ IndexedDB (Dexie) = source of truth     │        ├──────────────────────────────┤
│ Service worker (Workbox): offline app shell  │        │ Upstash Redis: op log, sessions,│
└──────────────────────────────────────────────┘        │ roles, executed intents        │
                                                        └──────────────────────────────┘
```
Details and the reasoning behind each rule: [docs/state-layers.md](docs/state-layers.md).

## Tech stack
TypeScript · React 19 · Vite 8 · React Router 7 · Dexie (IndexedDB) · vite-plugin-pwa (Workbox) ·
Vercel serverless functions · Upstash Redis · Vitest · Playwright · Fontsource (Instrument Sans,
Instrument Serif, JetBrains Mono). Charts are hand-written SVG. The sync engine, merge rules,
HLC, outbox, translation and fidelity checker are written for this project.

## Run locally
```bash
npm install
npm run dev          # http://localhost:5173 — API runs in-process with an in-memory store
npm test             # unit tests
npx playwright install chromium
npm run e2e          # two-device browser scenarios
```
To try two devices locally, open the workspace link in two different browsers (or one normal
+ one private window). Add `?device=Tablet%20B` to the URL to name a device.

## Deploy (Vercel)
1. Import the GitHub repo in Vercel (framework: Vite). No build settings needed.
2. In the project, **Storage → Add → Upstash Redis** (free). This sets the env vars.
3. Redeploy. Without Redis the API falls back to memory, which does not persist on serverless.

## Results (from the test suites in this repo)
`npm test`: 21 unit tests (HLC, merge/conflict rules, privacy filter, workflow rules, server
intent replay). `npm run e2e`: 7 scenarios, each with two isolated browser contexts acting as
two devices (run in Microsoft Edge via Playwright; scenario 7 uses two tabs of one device):

| # | Scenario | Checks |
|---|---|---|
| 1 | Handoff | Laptop goes offline mid-wizard; tablet opens → Resume Card → same route, wizard step 3, inputs, draft, cached preview; fidelity shown as **100%** |
| 2 | Offline edit | edit while offline stays local; other device gets it after reconnect |
| 3 | Concurrent conflict | both offline rename the same widget → Conflict Card on both; resolving on one clears both |
| 4 | Crash mid-workflow | reload without save-on-exit → step and endpoint restored; API key absent from IndexedDB and from every request body |
| 5 | Revoked permission | Share queued offline, role revoked → **quarantined**, not executed |
| 6 | Stale intent | delete queued offline, widget edited on the other device → **held** for confirmation |
| 7 | Two tabs | with the network off, an edit in tab 1 appears in tab 2; returning to tab 2 offers tab 1's wizard step and draft |

Exactly-once execution of replayed intents is checked in `tests/server.test.ts` (same intent
sent 3× → one effect). Production bundle: 421 kB JS (133 kB gzipped). The Inspector's Metrics
tab shows live sync round-trip p50/p95 and the local write lag (the maximum a crash can lose).

## Third-party technology and AI disclosure
- **AI assistance:** built with Claude Code (Anthropic) as an AI pair programmer. Design,
  problem choice, the layer model and review of every module are mine; I can explain each part
  (see `docs/state-layers.md`).
- **Libraries:** React, React Router, Dexie, vite-plugin-pwa/Workbox, @upstash/redis, Vite,
  Vitest, Playwright, Fontsource fonts (SIL OFL). All open source.
- **Services:** Vercel (hosting), Upstash (Redis).
- **Data:** the sales ledger is synthetic, generated from a fixed seed (`src/shared/data.ts`).
  Team names are fictional.

## Known limits
See the end of [docs/state-layers.md](docs/state-layers.md).
