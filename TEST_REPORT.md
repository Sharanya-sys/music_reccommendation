# PitchMatch — Test & Verification Report

**Date:** 2026-12-28  
**Runtime:** Node.js v22.24.0, TypeScript 7.0.2, React 19.0.1, Vite 8.4.2, esbuild 0.28.0, Express 4.21.2  
**Engines:** Recommendation `v2.0-weighted-cov`, Pitch Analysis `pyin-hmm-v2.0` (with `yin-acf-v1.1` baseline), Tempo `onset-acf-v1.0`

## Executed Checks & Actual Results

| Check | Command / Action | Result |
| --- | --- | --- |
| Automated unit, DSP, BPM, API, UI SSR, enrichment audit & scalability tests | `npm test` (`node scripts/run-tests.mjs` — cross-platform Windows PowerShell / Linux / macOS) | **PASS — 33/33 passed, 0 failed** (8.11 s) |
| Real human voice pitch benchmark (`scripts/benchmark-human-audio.ts`) | CC-BY-4.0 `vocadito_1` (33.2 s) + 4 `Dagstuhl ChoirSet` 1 s clips | **Completed — see `REAL_VOICE_BENCHMARK_REPORT.md`** (`pyin` 44.1 kHz: MAE 11.6¢, ≤50¢ 96.8%, 0% oct err, F1 0.944) |
| TypeScript type check | `npm run lint` (`tsc --noEmit`) | **PASS — 0 errors** (re-verified post-edit below) |
| Firestore security rules static lint | `npx eslint firestore.rules` | **PASS — 0 errors** |
| Firestore rules deployment | `DeployRules` RPC | **PASS** (synced with `DRAFT_firestore.rules`) |
| Production Vite build | `npm run build` / `compile_applet` | **PASS** (re-verified post-edit below) |
| Live backend health check | `GET /api/health` | **PASS** (re-verified after server restart) |
| Live YouTube oEmbed verifier | `GET /api/external/verify-youtube` | **PASS — search page rejected (`HTTP 400`), real direct video verified (`HTTP 200`, `youtube_oembed`)** |
| Live Cover Art Archive guard | `GET /api/external/cover-art?mbid=bad-id` | **PASS — malformed non-UUID rejected (`HTTP 400`)** |
| Live iTunes lookup guard | `GET /api/external/itunes` (missing `q`) | **PASS — returns `HTTP 400`** |
| Live WAV BPM + pitch analysis | `POST /api/audio/analyze-wav` (120 BPM pulsed WAV) | **PASS — `HTTP 200`, `medianHz: 220.05`, `tempoBpm: 120`, `tempoConfidence: 1`, `onset-acf-v1.0`** |

## Executable Test Suites Included in `npm test` (31 Tests)
1. `tests/frontend-render.test.tsx` (9 tests): SSR render assertions for all 7 pages, unconfirmed `"Not set"` pitch gating, Group exclusion, recent recommendations, admin audit counters, and `External Enrichment Lookup Audit` panel.
2. `tests/pitchmatch.test.ts` (9 tests): dataset integrity & honest nulls, filter coverage & Group preservation, completeness/duplicates/CSV round-trip, event taxonomy ID alignment & hard exclusions, YIN DSP checks, song vs singer pitch separation, recommendation engine multi-filter tests, Express backend API tests (including `/api/external/itunes` 400 validation), and **enrichment audit integrity + static `firestore.rules` helper check** (explicitly NOT emulator execution).
3. `tests/validation-and-pitch.test.ts` (13 tests): YouTube URL classifier, schema migration & quarantine, storage size guard, duplicate/batch import safety, pYIN HMM benchmark, recommendation v2 filters & zero-coverage guard, `/api/audio/benchmark` + pYIN WAV API, practical weight activation, synthetic male/female/quiet/vibrato checks, 1,000-song synthetic in-memory stress test, BPM estimator (`onset-acf-v1.0`), external verification API guards, and simultaneous multi-filter + Reset All audit.

## Unexecuted Specifications & Environment Limitations
- **Firebase Emulator Rules Suite (`firestore.rules.test.ts`):** **UNEXECUTED SPECIFICATION** — clearly labeled inside the file header and excluded from `npm test`. `@firebase/rules-unit-testing` and the Firebase Emulator are not installed in this container. Only static CEL linting (`npx eslint firestore.rules`) and a static helper presence check in `tests/pitchmatch.test.ts` were executed.
- **Real human vocal corpus (VocalSet / MIR-1K):** Dataset files are NOT present in this container. No real-world human singing accuracy claim is made.
- **Browser E2E automation (Playwright / Chromium):** Neither `playwright` nor `chromium`/`google-chrome` is installed in this container. Frontend verification used React `renderToStaticMarkup` SSR tests plus live HTTP API smoke tests.
- **Apple iTunes batch lookup throttling:** During live enrichment of the 64 seed songs, Apple iTunes returned `HTTP 403` rate limiting on the final batch (14 songs logged explicitly as `error` in `src/data/enrichmentAudit.ts`). Retry via the live `Find Artwork (iTunes)` control or `scripts/enrich-catalog.ts` once rate limits clear.
