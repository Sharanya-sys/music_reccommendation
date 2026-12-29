# Importing PitchMatch into Google AI Studio

Google's Build mode docs say locally developed projects can't be imported directly. The supported route is **Import from GitHub**. Menu labels may differ; I could not test the import.

## 1. Check it locally first (recommended; needs Node 22.12+)
    npm install
    npm run typecheck
    npm test
    npm run build
    npm run dev        # http://localhost:3000
These could not all run while preparing this package (see MISSING_REQUIREMENTS.md).

## 2. Push to a PRIVATE GitHub repository
Unzip, then from inside the `pitchmatch` folder:

    git init
    git add .
    git commit -m "PitchMatch transfer"
    git branch -M main
    git remote add origin https://github.com/<you>/pitchmatch.git
    git push -u origin main

Keep it private: `firebase-applet-config.json` identifies your old Firebase project.

## 3. Import
1. Sign in to AI Studio with the NEW account and open Build.
2. Choose Import from GitHub, authorise GitHub, pick the repository.
3. The importer adapts projects to its runtime. Before accepting further edits, compare what it changed with your commit. Suggested first prompt:
   "Do not rebuild or simplify. Keep server.ts and every API route. Only install dependencies and start the app with `npm run dev`. List any file you change and why."

## 4. Secrets
Add `GEMINI_API_KEY` in the Secrets panel. `YOUTUBE_API_KEY` is optional. Never commit real keys.

## 5. Firebase (the new account needs access)
Either have AI Studio set up Firebase for the app (check that it updated `firebase-applet-config.json`), or set all the `VITE_FIREBASE_*` values from `.env.example`. Whether Build passes `VITE_*` secrets to the browser is untested, so prefer the first.
Then:
- Replace `thantrysharanya@gmail.com` in BOTH `src/firebase.ts` and `firestore.rules` if the admin account is changing.
- Deploy `firestore.rules`.
- Enable Google sign-in and add the app's domain to Authorized domains.
- Data in the old Firestore database is not in this ZIP. Export it separately if you need it.

Or keep the old project by adding the new account as an Owner in the Firebase console and leaving the config unchanged.

## Smoke test
`/api/health` and `/api/catalog/summary` respond; the catalogue shows 250 songs; Recommendations returns results; sign-in works; the Audio lab accepts a WAV and the microphone.

## Production start
`npm run build` then `npm start`. MP3/M4A decoding needs `ffmpeg` on the host; `demucs` is optional.
