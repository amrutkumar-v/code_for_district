# ECP Shivamogga — Stress, Performance & Bundle Results (Phase 20)

**Workspace:** `E:\cfd-field` | **Branch:** `feat/ps04-final-completion` | **Tool:** Vitest `v5.1.2` + Node `v24.19.0` + Vite `v8.4.6` + Playwright (`Chromium` & `WebKit`)

> All stress benchmarks below ran against **isolated synthetic datasets in local Node/browser environments**. Centralized backend load testing is **BLOCKED** pending an authorized isolated backend test environment.

---

## 1. Synthetic Engine Benchmarks (`tests/stress/performance.test.ts`)

| Inspection Count | Data Gen | Operational Insights (6 rules) | District GIS Analytics | Duplicate Window Lookup | Journey Intel Lookup | CSV Export (≤10k slice) | Heap Delta |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **100** | `1.0 ms` | `3.4 ms` | `1.8 ms` | `0.4 ms` | `0.8 ms` | `0.6 ms` (`6 KB`) | `+0.5 MB` |
| **1,000** | `1.9 ms` | `6.8 ms` | `3.5 ms` | `0.4 ms` | `1.5 ms` | `4.6 ms` (`60 KB`) | `+4.5 MB` |
| **10,000** | `13.0 ms` | `48.1 ms` | `17.0 ms` | `0.9 ms` | `2.9 ms` | `11.6 ms` (`610 KB`) | `+17.7 MB` |
| **50,000** | `55.2 ms` | `198.5 ms` | `54.6 ms` | `3.6 ms` | `15.7 ms` | `10.1 ms` (`610 KB`) | `+51.7 MB` |

### Multi-Week Roster Validation Stress
- **Dataset:** `12` check posts × `7` days × `3` shifts × `6` roles = **`1,512` shift assignments**
- **Validation runtime (`validateRosterForPublication`):** **`13.7 ms`** (`0` conflicts, `126/126` slots filled)

---

## 2. Browser Storage Quota & Persistence Finding

- **Measured `10,000` inspections serialized JSON:** **`4.10 MB`** (`JSON.stringify` UTF-8 bytes)
- **Typical browser `localStorage` quota:** `~5 MB` per origin
- **Conclusion:** Browser `localStorage` is strictly suitable for **DEMO mode** (< 1,000–5,000 records). At 10,000+ inspections + audit/roster/journey records, `QuotaExceededError` is guaranteed.
- **Remediation applied in Phase 20:** `writeSharedData` in `src/store.ts` now returns an explicit error message on `QuotaExceededError` and surfaces it in `lastSyncError` instead of silently swallowing write failures (verified via `storeIntegrity.test.ts`).

---

## 3. Navigation, UI Responsiveness & Offline Resilience

- **24-route cycle stress (`3` full cycles × `8` routes):**
  - Chromium: **`4.2 s`**, `0` page errors
  - WebKit: **`6.5 s`**, `0` page errors
- **Offline GIS Map rendering (external OSM tiles & OSRM aborted):**
  - Chromium: **`3.7 s`**, local GeoJSON SVG overlay paths rendered, `0` page errors
  - WebKit: **`3.9 s`**, local GeoJSON SVG overlay paths rendered, `0` page errors
- **Local asset serving (`/ocr/*`, `/branding/ksp-emblem.jpg`, `/geo/*.geojson`):** HTTP `200` in `557 ms` (Chromium) / `623 ms` (WebKit).
- **Performance optimization applied in Phase 20:** Fixed `AppLayout.tsx` so `computeOperationalInsights(...)` no longer executes on every state change for `station_roster_manager` (only `supervisor` / `admin`).

---

## 4. Production Bundle Sizes (`vite build`, `2994` modules, `865 ms`)

| Chunk | Size (Raw) | Size (Gzip) | Notes |
| --- | ---: | ---: | --- |
| `index-*.js` | `632.91 kB` | `176.65 kB` | >500 kB Vite warning — candidate for manual chunking if desired post-hackathon |
| `BarChart-*.js` (Recharts) | `428.07 kB` | `120.08 kB` | Lazy-loaded with Dashboard / Reports |
| `InspectPage-*.js` | `162.80 kB` | `41.06 kB` | Lazy-loaded on `/inspect` |
| `geoData-*.js` | `154.85 kB` | `45.47 kB` | Lazy-loaded on `/map` |
| `MapPage-*.js` | `72.36 kB` | `20.02 kB` | Leaflet + offline layers |
| `DashboardPage-*.js` | `71.76 kB` | `17.19 kB` | Lazy-loaded on `/dashboard` |
| `index-*.css` | `86.44 kB` | `19.20 kB` | Tailwind CSS v4 + self-hosted fonts |

---

## 5. Tests Not Executed / Blocked

| Test Category | Status | Reason |
| --- | --- | --- |
| Centralized Backend API Load Testing (RPS, p95/p99, DB contention) | **BLOCKED** | No isolated backend server / database has been supplied by backend team. |
| Sustained long-session heap profiling (>1h continuous OCR scans) | **PARTIAL** | Single-run Node heap deltas and 24-route browser navigation passed; extended 1h soak test requires dedicated hardware/CI. |
| Human Officer Stopwatch Field Trials (Quick vs Detailed) | **PARTIAL** | Automated Playwright timings measured (`2.67s–4.8s`); physical officer usability trials remain recommended. |
