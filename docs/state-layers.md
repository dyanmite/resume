# How Resume works — study guide

Read this before demoing or answering judge questions. Every claim here points at a file.

## The idea in one paragraph
Most apps save *data*. Resume also saves *where you were*: the page, the wizard step, the
half-typed edits, the selected widget, a cached calculation, a half-filled Share dialog and
actions you queued offline. Each of these is a **layer**, and each layer gets its own
merge rule, because "what should happen when two devices disagree" is different for each.

## The seven layers

| Layer | What it holds | Where | Merge rule | Why that rule |
|---|---|---|---|---|
| L1 Document | dashboards, widgets, their fields | `src/shared/doc.ts` | per-field, newest HLC wins, **conflict recorded** if both devices edited from the same old value | values must converge everywhere, but a silent overwrite would lose work |
| L2 Drafts | text typed but not applied | `session.drafts` | never auto-overwritten; adopted on "Resume exactly" | it is unsaved work: only the user decides |
| L3 Workflow | Add-widget wizard step + inputs | `src/shared/workflow.ts` | furthest *valid* step wins; ask if branched | a step is only reachable if earlier steps are filled |
| L4 UI | selected widget, open panel, scroll anchor, focused field | `session.ui`, `src/core/translate.ts` | per device; translated on restore | a laptop side panel makes no sense on a phone |
| L5 Navigation | route + back stack | `RouteTracker` in `src/components/Shell.tsx` | restored with the stack so Back works | |
| L6 Computations | preview results + input hash | `Engine.cachedPreview/runPreview` | reused only if the input hash matches | a stale number is worse than no number |
| L7 Actions | half-done dialog (`session.action`) + outbox of intents | `Engine.queueIntent`, `server/handler.ts` | intents re-checked on the server: permission + preconditions, exactly once | the world may have changed while you were offline |

## Key mechanisms (be able to explain each)

**Hybrid Logical Clock** (`src/shared/hlc.ts`). Timestamp = wall time + counter + device id,
encoded as a sortable string. When we receive a remote timestamp we jump past it, so
"happened after I saw it" always sorts later, even if a device clock is wrong.

**Conflict detection** (`isConcurrent` in `doc.ts`). Every op stores `base` = the timestamp of
the value the device was looking at. Two ops conflict if they come from different devices
and neither one's base includes the other (`a.base < b.hlc && b.base < a.hlc`). Drafts
remember their base from when you *started typing* (`DraftEntry.base`), so applying an old
draft over a newer remote edit is caught too. Resolving writes a new op whose base is the
newer side: it "has seen both", which clears the conflict on every device.

**Local-first engine** (`src/core/engine.ts`). Every change goes to IndexedDB first (Dexie),
then a sync loop (`sync()`, every 2 s and on change) sends pending ops + the session
snapshot + pending intents to `POST /api/sync`, and receives everything new since its
cursor. Offline just means the loop fails; nothing is lost. The session snapshot is
written ≤100 ms after a change; the Inspector shows the measured write lag, which is the
most a crash can lose.

**Server** (`server/handler.ts`). A relay with an append-only op log per workspace
(cursor = list index), the latest session per device, the role, and one record per executed
intent. Intents: (1) already executed? return stored result (exactly-once); (2) role too
low now? **quarantined**; (3) delete, but another device edited the widget after this
device last saw it? **held** until the user confirms; (4) otherwise execute by appending
server ops, so the effect syncs like any edit.

**Resume Card** (`decideRestore`, `applyRestore`). After the first sync attempt: if another
device has a newer meaningful session, offer it; otherwise silently restore this device's
own session (crash/close). "Since you left" lists edits by other devices after the snapshot.

**Device translation** (`translate.ts`). UI state is stored as intent (panel=properties,
anchor=widget id), never pixels; CSS decides side panel vs sheet; phone skips focusing a
field so the keyboard doesn't pop up.

**Multi-tab** (`onTabMessage`, `checkOtherTab` in engine.ts). Tabs of one device share IndexedDB
and talk over a `BroadcastChannel`: document ops reach the other tabs instantly (even offline),
and each session change is announced. When you return to an older tab, it offers the newer
tab's place in the Resume Card instead of silently jumping.

**Adaptive sync** (`syncEvery`). Poll every 2 s while you are active, 10 s when idle for a
minute, 30 s when the tab is hidden; unsent work is always flushed within 2 s. This keeps the
free Redis quota safe when judges leave tabs open.

**Fidelity score** (`src/core/fidelity.ts`). After a restore, we check the *rendered page*
(route, wizard step attribute, input values, `aria-selected`, open panel, anchor in viewport,
focused element, cache hash) against what was captured. Score = restored ÷ captured.

**Privacy** (`src/shared/privacy.ts`). Before anything is stored or sent: keys named like
`apiKey/password/token` are dropped, values that look like keys/JWTs/Luhn-valid card numbers
become `[redacted]`. The server scrubs again. The wizard's API key lives only in React state.

## What is NOT novel (say it first)
Sync, offline caching, LWW registers, idempotency keys, HLCs are known techniques. The
contribution is applying a different, explicit rule per kind of working state, translating
UI intent across devices, validating queued intents on replay, and *measuring* restore fidelity.

## Known limits (be honest)
- If Laptop A goes offline, Tablet B sees A's state as of the last sync, not A's offline edits
  (those merge when A reconnects).
- Single user per workspace, no login: the workspace code is the access key (demo scope).
- Offline *page loads* need the production build (service worker); `npm run dev` has none.
- Two tabs that both stay offline and both edit keep separate unsent lists; each tab sends its own.
- The server re-reads the op log to check queued deletes and never compacts it: fine for demo
  workspaces (hundreds of ops), would need snapshots/compaction at real scale.
