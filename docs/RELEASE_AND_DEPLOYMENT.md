# ECP Shivamogga — Release & Deployment Guide (`v1.0.0-rc.1`)

**Project:** Election Check Post Management System (ECP Shivamogga)  
**Hackathon Track:** Code for District — PS-04  
**Branch / Release Candidate:** `feat/vehicle-journeys` (`v1.0.0-rc.1`)  
**Status:** Phases 1–7 **frontend complete & feature-frozen**; ready for hackathon demonstration in **DEMO mode**. Live centralized backend integration is **BLOCKED** pending backend server delivery.

---

## 1. Project Overview & Operational Goal

ECP Shivamogga converts manually collected vehicle-inspection records across checkposts into structured, district-wide operational visibility:

- **Field inspection capture (`/inspect`)** — Manual plate entry or client-side OCR assist, driver/passenger/document/goods/cash capture, local evidence attachments, auto-saved drafts, and instant repeat-vehicle & active-journey lookup.
- **Cross-checkpost journey monitoring (`/dashboard`, `/inspect`)** — Links declared destinations and expected next checkposts to subsequent arrivals; flags route discrepancies and overdue journeys as observations requiring human review.
- **Travel time anomaly detection (TTAD)** — Compares recorded arrival timestamps against cached OSRM road-network driving durations with configurable tolerances (`late = 30 min`, `early = max(5 min, 25%)`), requiring officer acknowledgement and explanation (including `Driver unable to provide an explanation`).
- **Real Shivamogga district GIS (`/map`, `/checkposts`)** — Verified WGS84 OpenStreetMap boundaries (district, all 7 taluks, 5 neighbouring districts), road network (NH/SH/MDR), rivers/reservoirs, major towns/villages, checkpost registry, journey overlays, route estimator, aggregate taluk analytics, and **automatic offline vector fallback**.
- **Incidents, History, Reports & Admin (`/incidents`, `/incidents/:id`, `/history`, `/reports`, `/admin`)** — Role-scoped inspection history, evidence gallery, supervisory assignment/closure workflow, CSV & print-PDF exports, and admin checkpost/user management.

---

## 2. Frontend Technology Stack & Architecture

- **Framework:** React 19, TypeScript 7, Vite 8 (Rolldown), Tailwind CSS v4
- **Routing & State:** React Router v7 (route-level lazy loading), Zustand v5
- **Mapping & Charts:** Leaflet 1.9 + React-Leaflet 5 (local GeoJSON offline vector fallback), Recharts 3
- **Client-side OCR:** Tesseract.js v7 (lazy-loaded on scan; manual fallback always available)
- **Local Demo Persistence:** `localStorage` (structured state + cross-tab `storage` sync), `sessionStorage` (tab-isolated demo session), `IndexedDB` (uploaded media blobs)
- **Integration Adapters (ready for Phase 5 backend):** `src/config/env.ts`, `src/lib/apiClient.ts`, `src/lib/dataProvider.ts`, `src/lib/realtimeAdapter.ts`, `src/lib/evidenceAdapter.ts` — see [FRONTEND_INTEGRATION_GUIDE.md](FRONTEND_INTEGRATION_GUIDE.md) and [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md).

---

## 3. Fictional Demo Accounts (DEMO Mode Only — No Passwords)

| Role | Demo Account | Checkpost / Scope | Landing Route |
| --- | --- | --- | --- |
| **Check Post Officer** | Raghavendra Kulkarni | `cp-1` — NH-69 Bypass Check Post (Demo), Shivamogga | `/inspect` |
| **Check Post Officer** | Manjula Shetty | `cp-2` — Paper Town Junction (Demo), Bhadravati | `/inspect` |
| **Check Post Officer** | Prakash Naik | `cp-3` — Jog Road Entry Point (Demo), Sagar | `/inspect` |
| **Senior Officer (Supervisor)** | Anand Rao | District-wide monitoring & review | `/dashboard` |
| **Administrator** | Vikram Deshpande | District-wide administration & checkpost coordinates | `/admin` |

> Tip: Open Officer and Supervisor views in separate tabs of the same browser profile to demonstrate **browser-local cross-tab synchronization** (`DEMO` mode only). Use **Reset sample data** on `/login` or `/admin` before each run.

---

## 4. Local Startup & Production Build

```bash
npm install
npm run dev          # Local development (DEMO mode default)
npm run typecheck    # Strict TypeScript check
npm run build        # Production bundle -> dist/ (includes dist/geo/*.geojson)
npx vite preview --port 4173 --strictPort
```

---

## 5. Vercel Deployment Configuration

[vercel.json](../vercel.json) is preconfigured for Vite SPA hosting:

- **Build command:** `npm run build` | **Output directory:** `dist`
- **SPA rewrites:** Non-asset routes (`/dashboard`, `/incidents/inc-01`, `/map`, etc.) rewrite cleanly to `/index.html`, supporting direct URL navigation and browser refresh.
- **Static GeoJSON assets:** `/geo/*.geojson` serve directly with `Content-Type: application/geo+json` and cache headers (`max-age=86400`).
- **Security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Environment variables:** Leave `VITE_DATA_MODE=demo` for public hackathon judging with **fictional data only**. Never deploy real police data publicly and never store secrets in `VITE_*` variables.

---

## 6. Connecting the Centralized Backend (When Available)

Copy [.env.example](../.env.example) to `.env.local` (or Vercel project env vars):

```env
VITE_DATA_MODE=backend
VITE_API_BASE_URL=https://api.your-backend.example
VITE_REALTIME_URL=https://api.your-backend.example/api/events/stream
VITE_REALTIME_PROTOCOL=sse
VITE_API_TIMEOUT_MS=12000
```

In `backend` mode, demo login buttons, `resetDemoData()`, and `localStorage` cross-tab sync are disabled, and API failures **never** fall back silently to fictional records. See [FRONTEND_INTEGRATION_GUIDE.md](FRONTEND_INTEGRATION_GUIDE.md) for the exact unwired integration points and 3 pending contract items.

---

## 7. Offline & Connectivity Resilience

- **DEMO mode:** Runs 100% locally in the browser with no backend required.
- **Offline GIS fallback:** All 6 verified Shivamogga GeoJSON layers (`~797 KB`) and 16 OSRM road-network estimates are bundled locally. If `tile.openstreetmap.org` fails or the browser goes offline, `/map` switches automatically to **Offline Vector Mode** (also manually toggleable).
- **OCR fallback:** Manual plate entry is always available if CDN-hosted Tesseract.js assets cannot be fetched.
- **Draft preservation:** Unsubmitted `/inspect` forms auto-save locally and restore across page reloads.

---

## 8. Explicit Limitations & Non-Claims

- **Data provenance:** District/taluk boundaries, roads, rivers, and towns are **real WGS84 OpenStreetMap data** (`ODbL 1.0`, `rel/2020649`, slightly simplified for fast offline rendering — not legal cadastral survey boundaries). Checkpost pins labelled **`DEMO`** are placed on verified real roads for demonstration — **not** official police installations. All people, plates, inspections, incidents, and journeys are **fictional**.
- **Not GPS tracking:** Solid map lines link recorded checkpoint observations; dashed lines show declared/estimated routes. No continuous live GPS tracking is performed.
- **No AI criminality prediction or confirmed violations:** Route discrepancies, overdue statuses, and early/late arrivals are **observations requiring human verification**, never proof of speeding, evasion, or criminal activity.
- **No government verification:** Client-side OCR reads plate text locally for officer review; it does not verify registrations against Vahan or any government registry.
- **Cross-tab demo sync ≠ cross-device sync:** Real-time multi-device sync requires Phase 5 backend SSE/WebSocket deployment.
- **Public OSRM demo server:** Used only for baseline cached road estimates (coordinates only, zero PII) and opt-in manual refresh; production must use a self-hosted OSRM/Valhalla or authorized routing proxy.
- **Media persistence:** In DEMO mode, uploaded photos/PDFs/videos stay in the uploader's browser `IndexedDB`.
