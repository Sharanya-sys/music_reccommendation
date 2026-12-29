# Needs attention
1. **No song has a pitch profile** (all 250 are null). Only 6-7 have a tonic or key recorded, so pitch-based filtering has very little song data to work with. Fill it by analysing audio you are authorised to use; do not type in guessed values.
2. Only 6 songs have a YouTube URL.
3. One existing test fails (see MIGRATION_REPORT.md).
4. Run install, typecheck, tests and build where npm is reachable.
5. TypeScript 7 is outside the range `@typescript-eslint` accepts (<6.1). npm may warn, and ESLint on the rules file may not run. Do not add it to your build without testing.
6. `bun.lock` is out of date compared with package.json. If the importer uses Bun, delete it or regenerate it.
7. New Firebase project, admin email, rules deployment, authorized domain, old data export.
8. GEMINI_API_KEY (and optionally YOUTUBE_API_KEY); ffmpeg for non-WAV audio.
9. `DRAFT_firestore.rules` is identical to `firestore.rules`; kept.
