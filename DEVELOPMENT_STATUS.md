# PitchMatch — Development Status

**Last Verified:** 2026-12-28

## Fully Implemented & Verified (Automated + Live API)
- Multi-dimensional recommendation engine (`v2.0-weighted-cov`) documented accurately in `RECOMMENDATION_ALGORITHM.md` (all 15 active dimension weights summing to `1.00`, hard-filter exclusion, deduplication, rejected exclusion, Explore All fallback, and zero-coverage `rankingScore = 0` guard).
- Honest singer pitch confirmation workflow: `pitchSource: 'default'` displays as **"Not set"** and never silently filters recommendations; confirmed pitch persists in `localStorage` and syncs to Firestore `users/{uid}` (`preferredPitchClass`, `pitchSource`, `pitchConfirmedAt`).
- Pitch & Tempo Analysis engine (`pyin-hmm-v2.0` + `yin-acf-v1.1` baseline + `onset-acf-v1.0` BPM estimator) supporting live mic recording, file upload (WAV via server 22 MB route limit, plus Web Audio decode), manual pitch class `C`–`B`, advanced Hz range editor, processing-time readout, measured BPM attachment when confidence ≥ 0.45, and honest quality warnings.
- Real Recent Recommendations history persisted in `localStorage` and rendered on `DashboardPage` (honest empty state when unused).
- Cross-platform test runner (`scripts/run-tests.mjs`) wired to `npm test` — works on Windows PowerShell, cmd.exe, Linux, and macOS (**33/33 passing**).
- Phase 6 pitch & review upgrade: DC removal + 4th-order 70 Hz Butterworth HPF, adaptive noise-floor gate, confidence-weighted modal pitch class, full-resolution benchmark metrics (`medianAbsErrorCents`, `noteAccuracy25CentsPct`, `voicedAccuracyPct`), Admin Review queue for song pitch profiles (never auto-verified), and real human singing benchmark documented in `REAL_VOICE_BENCHMARK_REPORT.md` (`vocadito_1` 33.2 s + 4 Dagstuhl ChoirSet 1 s clips).
- Hardened Firestore security rules (`firestore.rules`, synced to `DRAFT_firestore.rules`, linted clean via `npx eslint firestore.rules`, deployed via `DeployRules`): validates every element of lists capped at 12 (`isBoundedStringList12`), 16 (`isBoundedStringList16`), and 25 (`isBoundedStringList25`); validates size ≤ 200, indices `0..9`, and the last element for `likedSongIds`/`dislikedSongIds` (`isBoundedIdList200`) due to Firestore Rules CEL loop/complexity caps (interior elements `10..198` are additionally validated client-side in `src/services/firestoreService.ts`).
- Admin governance page with candidate approval, feedback review, immutable correction history, custom events, pending event-association verification queue (with truncation notice), live completeness/duplicate/media audit counts, and the filterable **External Enrichment Lookup Audit** (`src/data/enrichmentAudit.ts`) showing missing/failed iTunes, BPM, and YouTube lookups.
- External discovery, verification, media, and lyrics proxy routes (`/api/external/musicbrainz`, `/api/external/cover-art`, `/api/external/itunes`, `/api/external/verify-youtube`, `/api/external/wikidata`, `/api/external/lrclib`) plus UI **Verify YouTube URL**, **Find Cover Art** (MusicBrainz), and **Find Artwork (iTunes)** helpers, and Gemini Interactions API routes (`/api/nlp/analyze-lyrics`, `/api/recommendations/explain-set`).

## Implemented But Not Fully Validated
- **Firestore rules emulator execution:** `firestore.rules.test.ts` is explicitly marked as an **UNEXECUTED SPECIFICATION** because `@firebase/rules-unit-testing` / Firebase Emulator is not installed in this container.
- **Real-world human vocal accuracy:** Verified on controlled synthetic DSP signals only (VocalSet / MIR-1K not available here).
- **Interactive browser E2E flows:** Playwright/Chromium are not installed in this container; UI was verified via SSR `renderToStaticMarkup` tests and live Express API checks.

## Incomplete / External Data Still Needed
- Real song catalog expansion beyond the 64 honest seed records.
- Measured solo-vocal `pitchProfile` (`0/64` — studio mixes are intentionally rejected as polyphonic).
- Remaining `tempoBpm` (`1/64` measured; `26` low-confidence `<0.45`, `37` skipped/rate-limited), direct verified `youtubeUrl` (`5/64`), and song-specific `imageUrl` (`29/64` — `35` missing, including `14` songs hit by temporary Apple iTunes HTTP 403 throttling during batch enrichment).
- Human review & citation of the 160 pending song–event suitability associations (untouched by enrichment).
- Automatic ML retraining pipeline (intentionally not claimed — likes/dislikes apply deterministic bounded weights `[-8, +8]`).
- Multi-band spectral-flux tempo tracking and neural pitch trackers (CREPE / RMVPE) / vocal stem separation.
