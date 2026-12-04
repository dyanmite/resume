# Demo video script — about 4:10

The app is called **Resume**, as in *resume where you left off* (not a CV). Say that in the first
line so nobody mistakes it for a résumé builder.

Everything shown is the live app at https://resume-dusky-nu-81.vercel.app. Record each scene as
its own clip and join them; cuts are fine, but never fake or speed up what the app does.

## Before you record (10 min)
- **Recorder:** Clipchamp (built into Windows 11: Start → "Clipchamp" → Record → Screen + mic),
  or OBS Studio. 1920×1080, 30 fps.
- **Browser:** Chrome, full screen (F11), zoom 100%, bookmarks bar hidden, one window.
- **Quiet:** Windows Focus / Do not disturb on, phone on silent, close WhatsApp/Discord.
- **Theme:** light mode reads best on video (Windows Settings → Personalisation → Colours → Light),
  or keep dark: both are designed.
- **Tabs ready, in this order:**
  1. https://resume-dusky-nu-81.vercel.app (landing)
  2. https://resume-dusky-nu-81.vercel.app/demo (fresh: press **Reset** right before recording)
  3. A fresh workspace: on the landing page click **Open a workspace**, then open **Q3 Revenue — APAC**
  4. The architecture PDF: drag `resume/docs/Resume-Architecture.pdf` into Chrome, page 1
- **Optional, for scene 6:** a terminal in the `resume` folder with `npm test` typed, not run.
- Do one silent practice run of scene 3. Speak slowly; pauses are fine.

---

## Scene 1 — Hook (0:00–0:25) · tab 1, landing
**Do:** start on the hero. Slowly move the mouse toward the spec sheet.
**Say:**
> "This is Resume, as in *resume where you left off*. It's my entry for SNH-WD-01, StateSync Web.
> Web apps save your data, but not your place: the wizard step you were on, the edit you hadn't
> applied, the thing you were halfway through sending. Change device, lose the Wi-Fi, close the
> browser or crash, and that context is gone. Resume rebuilds it."

## Scene 2 — The idea (0:25–0:50) · tab 1
**Do:** point the mouse down the spec sheet rows L1 → L7.
**Say:**
> "The problem lists the state to keep: UI position, unsaved work, workflow stage, selected
> components, temporary calculations, navigation, permissions and partly finished actions.
> Resume captures all of it as seven layers: the document, drafts, workflow step, selection,
> navigation, cached calculations and pending actions. Each one has its own rule for what
> happens when two devices disagree."

## Scene 3 — The handoff (0:50–2:00) · tab 2, /demo
**Do:** press **Reset** first if you haven't. Then:
1. Click **Do it for me**. While it runs, point at the laptop.
   > "On the left is a real laptop session, on the right a tablet. Each has its own storage, so
   > they're two real devices. On the laptop I select a widget, type a new title without applying
   > it, and go to step 3 of the Add-widget wizard. I run a preview calculation."
   Point at the **seven lights in the laptop's top bar** as they flash.
   > "Those lights are the layers being saved as I work."
2. Click **Cut network**.
   > "Now the laptop loses its connection, like closing the lid on a train."
3. Click **Turn on tablet**. Wait for the card. Read the headline out loud.
   > "The tablet has never seen this workspace. It says: *You were editing Q3 Revenue, at step 3
   > of 4, with 1 unsaved change.* It lists each layer it will bring back."
4. Click **Resume exactly** inside the tablet.
   > "Same dashboard, same wizard step with my inputs, my unsaved title, my cached preview.
   > And it checks the page itself: fidelity 100 percent, every captured field found on screen."

## Scene 4 — Conflict (2:00–2:35) · tab 2
**Do:** click **Make a conflict**. Wait ~8 seconds until both top bars say **1 conflict — review**.
Click **Review** in the tablet's red banner (or the widget), then **Keep this** on one side.
**Say:**
> "Now both devices rename the same widget while the laptop is offline. When it reconnects,
> Resume doesn't silently pick a winner. Both versions stay on screen until I choose.
> I keep one, and the conflict clears on both devices."

## Scene 5 — Trust (2:35–3:15) · tab 3, a NEW full-size workspace
**Do (blocked action):** press **Ctrl+Shift+K** (or the **Chaos** button). Tick **Cut network**.
Click **Share**, tick **Priya Raman**, **Send to 1**. In Chaos click **Revoke edit role**, then
untick **Cut network**. Click the red pill ("1 action needs you").
**Say:**
> "Actions taken offline are queued, not trusted. I share this dashboard while offline, and
> meanwhile my access is revoked. When I reconnect, the server checks again and blocks it,
> and tells me why. Nothing runs twice, and nothing runs that shouldn't."

**Do (crash):** click **Add widget** → **KPI** → **Next** → **REST endpoint**. Type
`https://api.example.com/sales` and any fake key in **API key**. In Chaos click **Crash tab**.
**Say:**
> "Now I crash the tab mid-wizard, with an API key typed in. It comes back on step 2 with my
> endpoint, but the key field is empty. Passwords and keys are never stored or sent."

## Scene 6 — Under the hood (3:15–3:50) · tab 3, then tab 4
**Do:** press **Ctrl+.** to open the Inspector. Click **L1**, then **L3**, then the **fidelity** tab.
Switch to tab 4 (the PDF): show the diagram on page 1, then scroll to the results table on page 3. Optional: run `npm test` in the terminal.
**Say:**
> "The Inspector shows every layer live. Under the hood: hybrid logical clocks so edits order
> correctly across devices, a per-field merge that detects real conflicts, a local-first engine
> on IndexedDB, and a serverless sync API on Vercel with Redis. Twenty-one unit tests and seven
> browser tests, each running two devices or two tabs, cover every scenario you just saw.
> It also keeps two open tabs in step, even offline, and your place is kept for 21 days, so it's
> still there when you come back days later."

## Scene 7 — Close (3:50–4:10) · tab 1
**Do:** back to the landing page.
**Say:**
> "That's every expected output from the problem: state capture, synchronisation, conflict
> resolution, cross-device recovery, offline-to-online, and unfinished workflows, each one tested.
> Other apps sync your data. Resume syncs your place. It's live at the link below, with the
> two-device demo and the full source on GitHub. Thanks for watching."

---

## Upload
- YouTube → **Unlisted** (or Google Drive → "Anyone with the link can view").
- Title: `Resume — Websites That Resume Themselves (SNH'26 · SNH-WD-01)`
- Description: live link, /demo link, GitHub link, one line: "Built with Claude Code as an AI pair
  programmer; all demo footage is the real deployed app."
- Watch it once before submitting: audio audible, text readable at 1080p.

## If something goes wrong while recording
- Card doesn't appear on the tablet: wait 3 s. Still nothing → **Reset** and redo scene 3.
- Conflict doesn't show: wait 10 s (the laptop syncs every 2 s once back online).
- Anything else: stop, Reset, record that scene again. That's why scenes are separate clips.
