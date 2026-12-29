# PitchMatch

**Context-Aware Personalized Song Recommendation System for Event-Based Performances**

PitchMatch helps singers and performers choose suitable songs for live events using multi-dimensional criteria (event/sub-event, language, category/genre/form, singer combination, mood, theme, audience, difficulty, tempo, duration, season, occasion, raga, tala, lyrics/karaoke availability) and optional vocal pitch compatibility (`pyin-hmm-v2.0` + `yin-acf-v1.1` baseline).

## Quick Start (Local)

```bash
npm install
npm test          # Cross-platform runner (scripts/run-tests.mjs): 31 unit, DSP, BPM, API, UI SSR & scalability tests
npm run lint      # TypeScript check (tsc --noEmit)
npm run build     # Production Vite client build
npm run dev       # Starts full-stack Express + Vite server on port 3000
```

For production Cloud Run / Node deployment:

```bash
npm run build
npm start
```

## Environment Variables
- `PORT` (defaults to `3000`)
- `GEMINI_API_KEY` (optional, server-side only — enables `/api/nlp/analyze-lyrics` and `/api/recommendations/explain-set`)
- Firebase client config is loaded from `firebase-applet-config.json`.

## Architecture
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4 (`src/pages/` — Dashboard, Recommendations, Song Catalogue, Song Details, Audio & Pitch Lab, Lyrics Intelligence, Admin & Review).
- **Backend:** Express 4 (`server.ts`) providing health/catalog summary, WAV pitch & BPM analysis (22 MB route limit, 15 MB decoded WAV cap), synthetic DSP benchmark, MusicBrainz/Cover Art Archive/iTunes/YouTube oEmbed/Wikidata/LRCLIB allowlisted routes, and server-side Gemini Interactions API routes.
- **Database & Auth:** Firebase Authentication (Google Sign-In) + Cloud Firestore (`firebase-blueprint.json`, `firestore.rules`, `src/services/firestoreService.ts`).

## Key Honesty & Quality Notes
- Unconfirmed default singer pitch profiles show **"Not set"** and do not filter recommendations until confirmed via microphone, file upload, or manual selection.
- Missing metadata is never counted as a positive match, and zero-coverage records receive `rankingScore = 0`.
- Legacy `'group'` records (17) are preserved in the catalogue while excluded from user-facing recommendation dropdowns.
- Synthetic pitch benchmarks measure controlled DSP waveforms only — not real-world VocalSet/MIR-1K human singing accuracy.
- Personal likes/dislikes apply deterministic bounded score adjustments (`[-8, +8]`); no automatic ML retraining is run.

- `firestore.rules.test.ts` is an **unexecuted Firebase Emulator security specification** (excluded from `npm test` because `@firebase/rules-unit-testing` is not installed here).

See `RECOMMENDATION_ALGORITHM.md`, `TEST_REPORT.md`, `AUDIO_ANALYSIS_REPORT.md`, `DATASET_QUALITY_REPORT.md`, and `DEVELOPMENT_STATUS.md` for full measured details.
