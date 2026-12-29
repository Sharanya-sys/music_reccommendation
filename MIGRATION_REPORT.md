# Migration report

## Changes
| File | Change | Why |
|---|---|---|
| package.json | `start` is now `NODE_ENV=production tsx server.ts` | `node server.ts` failed with ERR_MODULE_NOT_FOUND (extensionless imports). Uses POSIX syntax; on Windows cmd set NODE_ENV separately |
| package.json, package-lock.json | `tsx` moved to dependencies; `engines` added; `typecheck` script added | production start needs tsx |
| src/firebase.ts | optional `VITE_FIREBASE_*` override | move Firebase projects without code edits; unchanged when unset |
| .env.example | added PORT, DEMUCS_ENABLED, VITE_FIREBASE_* (blank) | documentation |
| README.md | production command now `npm start` | old command failed |
| four new .md files | transfer documentation | |

Excluded: `.aistudio/` (an AI Studio system log containing a copy of a build prompt). It remains in your original ZIP.
No source data, algorithms, routes, pages or tests were changed.

## Verification
| Check | Result |
|---|---|
| npm install / npm ci | NOT RUN to completion: no package registry access |
| TypeScript check | FAILED to run: dependencies missing (`vite/client` types) |
| `npm run lint` (same tsc command) | not verified, same reason |
| Production build | not run |
| Tests (36 in 3 files, placeholder modules for express, dotenv, genai) | 30 run: 29 pass, 1 fail. 6 server/API tests skipped |
| Frontend render test | not run (dependencies missing) |
| Server modules resolve under tsx | yes, with placeholders; server not actually started |
| Firestore rules tests | none executable (specification file only) |

The failing test ("Phase 8: Female Hindi devotional...") also fails on the untouched original. It expects a song without a pitch profile to be flagged missing; the engine instead compares that song's recorded key/tonic. Left unchanged: decide which behaviour you intend.
