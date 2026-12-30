# Phase 23: intelligent field operations and district analytics

Four features on top of Phase 22. All data in the demonstrations is synthetic.

## Architecture

The calculations are pure functions that run in the browser over the records the signed-in user is
already allowed to read. In BACKEND mode those come from `/api/workspace` (filtered by row-level
security) and refresh over the existing realtime channel; in DEMO mode they come from the local
sample records. No new API, service or paid dependency was added.

| Feature | Logic | Screens |
| --- | --- | --- |
| Workload heatmap | `src/lib/workload.ts` | Dashboard, Check Post Map ("Workload" tab) |
| District briefing | `src/lib/briefing.ts` | `/briefing` (supervisor, administrator) |
| Voice entry | `src/components/voice/VoiceInput.tsx` | Inspection, journey explanations, incident review and closure, coordination, reinforcement |
| Journey replay | `src/lib/replay.ts` | Check Post Map ("Journeys" tab), Inspection History |

Reporting days and hours are India Standard Time (`src/lib/ist.ts`).

The only server change is the response header `Permissions-Policy: microphone=(self)`.
`vercel.json` (DEMO hosting) has the same change.

## Database

No migration. One optional field, `congestionLevel` (`none`, `moderate`, `heavy`), is stored inside
the existing coordination-message record. The store sets it only for an officer assigned to a post,
and always against that officer's own post. It is shown for two hours.

## Rules

- **Intensity** compares inspection counts between the posts and hours on screen. It is not a risk score.
- **Staffing** uses the published roster for the last day of the range and the chosen shift. Without
  one, it uses current officer assignments, and the screen says which.
- **Needs support:** a staffing shortage together with high workload, an open incident or heavy
  reported congestion.
- **Priority incident:** open, and either weapons or drugs, or older than 24 hours.
- **Confirmed incident:** acknowledged or taken further by a supervisor. Not a legal finding.
- A cash amount that was not recorded is counted as unknown, never as zero.

## Voice entry and privacy

The browser's speech recognition is used. If the browser reports on-device recognition for the
chosen language, audio stays on the device. Otherwise the browser sends audio to its own external
speech service: the screen says so, requires a "made-up data only" confirmation, and in BACKEND mode
allows it only when the server reports the `sample` environment. Transcripts are previewed, edited
and added by hand, and never submitted automatically.

## Demonstration

1. **Workload.** As `off1`, open New Inspection, Send message, choose "Heavy" under "Report
   congestion at your post" and send. As `sup1`, the dashboard shows the report without reloading.
   Open the post and request additional personnel.
2. **Briefing.** As `sup1`, open District briefing, choose Weekly, expand a follow-up action and
   follow it to the record. Switch to Kannada, then Print / PDF and Export CSV.
3. **Voice.** On any supported field press Dictate, choose ಕನ್ನಡ or English, confirm the
   synthetic-data notice if shown, record, correct the preview and press "Add to field". Use a
   microphone in Chrome or Edge.
4. **Replay.** `off1` starts a journey declaring the next check post; `off2` records its arrival.
   Open Journey replay, search the registration, then step or play.

## Limitations

- Recognition accuracy in Kannada and English has **not** been tested with a real voice. The
  automated check replaces the recogniser with a stand-in and covers only the screen behaviour.
- Offline voice recognition is not claimed.
- Congestion is what an officer typed in; there is no traffic data.
- Replay joins checkpoint records with straight lines. It does not show the road taken.
- The sample database has no inspections or journeys until the demonstration creates them.
- New Kannada wording needs review by a Kannada speaker.

## Run

```powershell
npm run server:setup
```
```powershell
npm run server:build
```
```powershell
npm run server:seed
```
```powershell
npm run build:backend
```
```powershell
npm run server:start
```

Then open http://127.0.0.1:8797. DEMO mode: `npm run dev`. Feature checks against a running sample
server: `node server/tests/phase23.mjs` (also part of `npm run server:accept`).

## Verification

See [VERIFICATION.md](VERIFICATION.md).
