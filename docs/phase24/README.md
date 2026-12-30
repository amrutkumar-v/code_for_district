# Phase 24: evidence capture and visual reporting

Final feature phase. All demonstration data is synthetic.

## Architecture

| Area | Code | Notes |
| --- | --- | --- |
| Evidence capture | `src/components/field/EvidenceCapture.tsx`, `src/pages/InspectPage.tsx` | Both inspection modes |
| Upload | `src/lib/serverMedia.ts`, `server/src/media.ts` | Existing protected media store, with progress and safe retry |
| Report data | `src/lib/export/reportData.ts`, `model.ts` | One model feeds both formats |
| Excel | `src/lib/export/xlsx.ts` | Own writer for native Excel charts; no new dependency |
| PDF | `src/lib/export/pdf.ts` | Pages drawn on canvas, so the browser shapes Kannada |

Exports are built in the browser from the records the signed-in user may already read. No new
service, paid API, npm dependency or database migration. Inspections gain two optional fields
inside the existing record (`evidenceRemarks`, `evidenceNotes`), and evidence metadata a
`description`.

## Evidence rules

- A suspected violation shows a Violation Evidence section. Otherwise the same controls sit in a
  collapsed optional section. No attachment is required in either case.
- Photos up to 10 MB; videos up to 20 MB and 15 seconds.
- The server computes SHA-256 and ties each file to the officer, post, inspection and incident.
- A failed upload stays listed with Retry, and submission waits until it is retried or removed.
  The same file cannot be attached twice.
- Attachments stay when findings change.
- Files waiting to upload are held in memory only. Reloading the page loses them, and the screen
  says so.

## Exports

Reports and the District Briefing offer CSV, Excel, PDF and Print. The Excel and PDF files follow
the on-screen filters (date, station, taluk, shift, check post, category and search).

- Excel: Executive Summary with charts, detailed record sheets with filters and frozen headers,
  and a Chart Data sheet with the method.
- Cash that was not recorded stays blank and is counted as unknown.
- Reported, detained and authorised seized values are separate figures.
- Staffing shows the position at the time of export; the date filter does not apply to it.
- Driver personal details are left out of the exported tables.

## Feature inventory

| PS-04 module | What the application does |
| --- | --- |
| 1. GIS check post mapping and management | District map with offline layers, permanent and temporary posts, route estimates, taluk analytics |
| 2. Vehicle inspection and entry | Quick and Detailed inspection, local plate OCR, drafts, duplicate warning, journeys, history |
| 3. Driver, passenger and document verification | Driver and passenger details. Routine vehicle document verification was removed by the scope correction |
| 4. Cash, goods and prohibited material | Three-state cash record, findings, goods, seizure and custody workflow |
| 5. Violation and incident management | Suspected violations, evidence, supervisor review and closure, correction requests, audit trail |
| 6. Monitoring and coordination | Messages, congestion reports, reinforcement requests, deployments |
| 7. Command dashboard and analytics | KPI dashboard, notifications, operational insights, reports |

- **PS-02 staffing (complementary):** weekly rosters, shift requirements, shortage view,
  reinforcement requests.
- **Phase 23:** workload heatmap, district briefing, Kannada/English voice entry, journey replay
  ([details](../phase23/README.md)).
- **Phase 24:** photo and video evidence in both modes, Excel with native charts, visual PDF,
  taluk and shift report filters.

## Demonstration

1. As `off1`, New Inspection: submit a clear vehicle without media.
2. Inspect another vehicle and attach an optional photo and video.
3. Choose a problem finding. Attach evidence in the Violation Evidence section and submit.
4. As `sup1`, open the incident and view the evidence. `off2` cannot open it.
5. Reports: set filters, then download CSV, Excel and PDF. Switch to Kannada and repeat.
6. District briefing: download Excel or PDF.
7. Continue with the [Phase 23 demonstration](../phase23/README.md#demonstration).

## Limitations

- The PDF pages are images, so their text cannot be selected or searched. Long tables stop at
  600 rows; Excel and CSV carry every record.
- "Capture" opens the camera directly on phones; desktop browsers show a file picker.
- Phone videos can easily exceed 15 seconds or 20 MB and are then refused.
- A video whose duration the browser cannot read is refused.
- There is no offline storage of photos or video.
- Voice recognition accuracy has not been tested with a real voice.
- New Kannada wording needs review by a Kannada speaker.
- Exports carry no state emblem. Emblem use needs authorisation.

## Run

Setup and startup commands are in the [Phase 23 README](../phase23/README.md#run); they did not
change. Feature checks against a running sample server: `node server/tests/phase24.mjs` (needs
`ffmpeg` on the path for the test video).
