# Judging Demonstration Script — ECP Shivamogga (PS-04)

**Goal:** Show how manually collected checkpoint entries become connected, district-wide operational visibility across Shivamogga — while staying honest about what is verified geography vs. demonstration data.

**Pre-demo setup (30 seconds):**
1. Open `http://localhost:4173/login` (or your Vercel URL).
2. Click **Reset sample data** so all seeded records and timestamps are fresh.
3. Keep two tabs open in the same browser profile: **Tab 1 (Officer)** and **Tab 2 (Supervisor)**. *(Explicitly tell judges cross-tab sync is a browser-local DEMO adapter standing in for the Phase 5 SSE/WebSocket backend.)*

---

## Primary Demo — 4 Minutes (Journey Discrepancy → GIS → Report)

| Time | Tab / Route | Action | Talking Point |
| --- | --- | --- | --- |
| **0:00–0:45** | Tab 1 `/login` → `/inspect` | Sign in as **Raghavendra Kulkarni** (`cp-1`, Shivamogga). Show the inline OCR buttons (`Capture plate` / `Upload photo`). Enter `KA-14-DM-2026`, Driver `Demo Journey Driver`, Destination `Sagara Town`, Purpose `Commercial delivery`. | "Field officers can scan plates locally or enter manually — with auto-saved drafts if connectivity drops." |
| **0:45–1:25** | Tab 1 `/inspect` | Select **Expected Next Checkpost** = `Jog Road Entry Point (Demo), Sagar` (`cp-3`). Point to the **Road Network Estimate** card (`81.7 km`, `1h 25m`, `Cached road estimate`). Select **All clear** and submit. | "Road distance and ETA are calculated automatically from real OSRM road-network baselines — coordinates only, zero PII sent, and never straight-line guesses." |
| **1:25–2:25** | Tab 1 `/login` → `/inspect` | Sign out and sign in as **Manjula Shetty** (`cp-2`, Bhadravati — *simulating a second checkpoint*). Enter `KA-14-DM-2026`. Show the amber **Route Discrepancy Detected** (`cp-3` expected vs `cp-2` actual) and **Early Arrival** enquiry panel. Fill Driver Name, check acknowledgements, enter `"Diverted via Bhadravati due to highway maintenance"`, select `Road closure or diversion`, mark for supervisory review, pick **All clear**, and submit. | "Notice the language: a discrepancy is an **observation requiring verification, not proof of wrongdoing**. Mandatory officer enquiry records the driver's explanation immutably." |
| **2:25–3:15** | Tab 2 `/login` → `/dashboard` | Sign in as **Anand Rao** (Supervisor). Scroll to **District Vehicle Journey Monitoring** showing `Active`, `Route Disc.`, `Overdue`, `Early Arr.`, `Late Arr.`, and `Open TTAD`. Open **Review / Timeline** on `KA-14-DM-2026`, show the original `cp-3` declaration preserved beside `cp-2` arrival and driver note, resolve with `"Confirmed diversion with Bhadravati traffic unit"`. | "Supervisors receive a unified alert queue and full immutable history. Resolving an alert never overwrites the original declaration or timing record." |
| **3:15–3:50** | Tab 2 `/map?journey=...` | Click **Show on GIS Map**. Show real Shivamogga boundary, 7 taluks, roads, rivers, **`DEMO`** checkpost pins, non-GPS legend, and `Journeys` tab (`Declared est.` vs `Actual`). Click **Switch to Offline Vector** to prove connectivity resilience. | "Solid lines are recorded observations; dashed lines are estimated routes — never fake GPS tracks. If internet fails at a checkpost, the entire district GIS stays usable offline." |
| **3:50–4:15** | Tab 2 `/reports` | Show **Reports & Export**, outcome totals (`Cleared`, `Suspected violation`), charts, and **Export active CSV** / **Print / Save PDF**. | "Consolidated reports give district leadership clean aggregates in one click." |

---

## Secondary Demo — 90 Seconds (Early & Late Arrivals / TTAD)

*(Use existing seeded live-ready vehicles right after Reset sample data!)*

1. Sign in as **Prakash Naik** (`cp-3`, Sagar) and open `/inspect`.
2. **Late Arrival (`KA-14-TT-1100`):** Enter `KA-14-TT-1100` → departed `cp-1` ~3h 10m ago vs `1h 25m` expected (`+105 min late`, `Cached road estimate`). Try submitting without acknowledgement to show validation blocks submission; then acknowledge, choose `Traffic congestion`, add note, and submit.
3. **Early Arrival (`KA-14-TT-1012`):** Click **Start another inspection**, enter `KA-14-TT-1012` → triggers `Early Arrival Discrepancy` (`~50 min early`). Choose **`Driver unable to provide an explanation`** (proving officers are never forced to invent an excuse), acknowledge, and submit.
4. Switch to **Anand Rao** (`/dashboard`) to show `Early Arr.`, `Late Arr.`, and `Open TTAD` counters updated live, open **Review / Timeline**, and show permanent audit preservation after resolution.

---

## Pre-Seeded Reference Plates (Instant Walkthrough Without Creating Records)
- `KA-14-JR-1001` — Normal matched arrival (`cp-1 → cp-3`)
- `KA-14-JR-2002` — Open route discrepancy (`cp-1` declared `cp-3`, observed `cp-2`)
- `KA-14-JR-3003` — Overdue arrival (`cp-2 → cp-4`)
- `KA-14-JR-4004` — Legitimate route change preserving original declaration
- `KA-14-JR-6006` — Completed journey
- `KA-14-JR-7007` — Supervisor-resolved alert
- `KA-14-TT-1045` — Seeded late arrival (`+105 min late`)
- `KA-14-TT-1015` — Seeded early arrival (explanation recorded)

## Offline Contingency Checklist
- Start `npx vite preview --port 4173 --strictPort` locally before entering the judging room (no external runtime dependency needed).
- On `/map`, click **Switch to Offline Vector** if venue Wi-Fi drops.
- Skip external OCR CDN fetches during offline demos — use manual registration entry.

---

## Final PS-04 Features Walkthrough (90 Seconds)

1. **Kannada / English toggle (`EN | ಕನ್ನಡ`):** Click **ಕನ್ನಡ** in the top header or `/login`. Point out crisp self-hosted **Noto Sans Kannada** typography across navigation, KPIs, alerts, and reports while officer-entered remarks, plates (`KA-14-MC-4821`), and identifiers stay verbatim. Switch back to `EN` (or stay in Kannada) and note preference persists across reload.
2. **Evidence SHA-256 & Inspection Corrections (`/inspect` → `/incidents/inc-02`):**
   - Attach a photo or PDF on `/inspect` → note local SHA-256 digest and duplicate-attachment detection if re-uploaded.
   - Open `/incidents/inc-02` as Supervisor **Anand Rao** → inspect **Inspection Correction History** (`cor-01`: original `"18 unmarked boxes resembling liquor cartons..."` preserved beside proposed clarification) and approve/reject with note. Point out legal disclaimer: hashing alone does not prove authenticity or legal admissibility.
3. **Digital Seizure & Custody (`/incidents/inc-01`, `/incidents/inc-04`):**
   - Compare `inc-01` (`sz-01`: **Reported / Pending human authorization** — suspected cash is NOT automatically seized) vs `inc-04` (`sz-03`: **Seized / Authorized by Meenakshi Iyer**). Mention configurable prototype disclaimer requiring police approval.
4. **Operational Coordination & Notification Bell (`/dashboard`, header bell, `/inspect`):**
   - Open the header **Notifications** bell showing pending coordination messages + unacknowledged incidents + open journey alerts.
   - In Dashboard **Operational Coordination & Communications**, acknowledge urgent `msg-01` (excise liaison request) and note browser-local DEMO sync vs separate-device backend requirement.
5. **Daily Consolidated Reports (`/reports`):**
   - Show the **Daily Consolidated** tab, **Police Station-wise**, **Seizures & Custody**, and **Supervisory & Journeys** tabs. Highlight reported cash vs authorized seized value vs confirmed violations separation, unique incident deduplication note, **Single Day** picker, **Consolidated CSV**, and **Print / Save PDF** with zero text truncation.
6. **Module 3 Optional Relevant Document Verification (`/inspect` Section 2 → `/history` / `/incidents/inc-03`):**
   - Show the **Relevant Document Verification** panel is **collapsed by default** (routine checks do not slow down field officers).
   - Expand it to show all 7 document types, default **`Not Checked`** status, non-violation disclaimer, no-Vahan disclaimer, privacy masking notice, and optional Photo/PDF attachment with SHA-256 checksum.
   - Open `/incidents/inc-03` (or `ins-03` in `/history`) to show officer-recorded document entries with masked number (`••••••••••1004`), **Show/Hide** toggle, **`Officer-recorded (not govt-verified)`** badge, and recording officer attribution.
7. **Dynamic Checkposts, Weekly Deployments & Reinforcement (Phase 15 — `/checkposts` & `/dashboard`):**
   - As Admin (**Vikram Deshpande**), open `/checkposts` → show Permanent/Temporary badges, jurisdiction, operational dates, and `assigned / required` staffing ratios; extend dates on a temporary post (`cp-6` or `cp-7`) with a mandatory reason.
   - Switch to **Weekly Deployments** tab → show expiring (`asg-02`), expired-needs-renewal (`asg-04` — coverage NOT auto-terminated), upcoming, and completed cycles. Attempt an overlapping assignment to show rejection, then demonstrate **Authorized early reassignment** with reason, and **Renew 7d** on `asg-04`.
   - Switch to **Admin Audit History** tab to inspect immutable local audit entries.
   - As Officer (**Raghavendra Kulkarni**) on `/inspect`, open **Operational Coordination → Reinforcement Requests** and submit an urgent `+1` request; verify personnel summary is hidden from officers.
   - As Supervisor (**Anand Rao**) on `/dashboard`, show **Personnel Allocation & Staffing Summary** and the Notification Bell count, then acknowledge the request.
   - As Admin on `/dashboard`, approve & assign a temporary officer — verifying original weekly cycle remains preserved.
8. **Intelligent Inspection Assistant & Operational Insights (Phases 16 & 17):**
   - On `/inspect`, expand **Relevant Document Verification** (still collapsed by default), add a Driving Licence or RC row, click **Scan image** / **Capture & scan** to run **100% local WASM OCR** (`public/ocr/`), inspect source image + honest confidence badge (`Needs review`), confirm/edit/reject individual fields, view **Explainable Consistency Checks**, and apply.
   - Re-submit the same plate at the same checkpost within 30 minutes to demonstrate accidental repeat (`≤ 5 min`) vs legitimate subsequent inspection (`5..30 min`) acknowledgement.
   - As Supervisor (**Anand Rao**) on `/dashboard`, scroll to **Operational Insights (Explainable Aggregate Analytics)**, toggle **Rules & thresholds**, inspect supporting period-comparison chart, open **Filtered report →**, and **Mark reviewed / Dismiss (mandatory reason) / Resolve** — verifying persistence across reload and audit history.
9. **Multi-Department Shifts & Weekly Rosters (Phase 18 — `/checkposts?tab=rosters`):**
   - Sign in as Station Roster Manager **Shankar Murthy** (`Shivamogga Rural PS`, `Bhadravathi Old Town PS`). Verify he lands on `/checkposts?tab=rosters`, sees live current/upcoming shift clock (midnight-safe overnight Shift C `22:00–06:00`), and **cannot** access `/admin` or stations outside scope (`Sagara Town PS`).
   - Switch between **Day View** (6 positions across 4 departments) and **Week Grid**, inspect `rst-draft-cp2` showing unfilled position & missing department warnings, attempt publishing without exception reason (blocked), test assigning an `on_leave` or already-assigned officer (conflict rejected!), then publish with an approved exception reason and click **Prepare next rotation** (preserving prior history).
   - Switch to **Reports → Rosters & Shifts** for CSV/print export.
   - Sign in as Officer **Raghavendra Kulkarni** (`/inspect`) to show **My Deployment** card (strictly own shift info) and submit a reinforcement request specifying a required role (`Excise`).
10. **Rapid Quick Inspection Workflow (Phase 19 — `/inspect`):**
    - Sign in as Officer → note **`Quick Inspection`** is the default 5-stage workflow (Vehicle, Findings, Cash, Docs/Media, Review) with live progress strip, target indicator (`≤ 60s`), and expandable **Add Details** drawer.
    - Enter `KA-14-QK-1001`, pick `Nothing found` (verify toggling `Commercial goods` clears `Nothing found` mutually exclusively), keep Cash at **`Not checked`**, check confirmation, submit → check `/history` shows **`Not checked`** (not `₹0`!) and **`Quick Inspection`** mode badge.
    - Toggle between **Quick** and **Detailed Inspection** mid-entry to confirm zero data loss across modes.

11. **Phase 21 Operational Reliability & Security Highlights:**
    - Demonstrate offline GIS resilience (disable network / block OSM tiles — Shivamogga GeoJSON vector layers remain interactive) and live online/offline header freshness badge.
    - Note that in `BACKEND` mode (demo hidden), `POST /api/auth/login` supports MFA TOTP challenges, CSRF tokens, session-expiration pause, and explicit human-controlled conflict resolution (no silent overwrites).
    - Highlight the `Asia/Kolkata` (IST) reporting alignment, incomplete-roster publication block, WCAG contrast upgrade, and static-only service worker caching (never caches `/api/*`).
