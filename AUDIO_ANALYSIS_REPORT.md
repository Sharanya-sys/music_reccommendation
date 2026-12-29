# PitchMatch — Audio & Pitch Analysis Report

**Active Pitch Engine:** `pyin-hmm-v2.0` (Probabilistic YIN with HMM Viterbi smoothing)  
**Baseline Comparison Engine:** `yin-acf-v1.1` (single-threshold YIN autocorrelation)  
**Active Tempo/BPM Engine:** `onset-acf-v1.0` (log-compressed RMS onset strength envelope + normalized autocorrelation, 55–190 BPM; returns `null` below 3.0 s, on unpulsed audio, or confidence < 0.45)  
**Runtime:** Pure TypeScript in both browser (Web Audio API) and Express server (`POST /api/audio/analyze-wav`, 22 MB route-specific JSON limit enforcing 15 MB decoded WAV cap).

## Three Supported Singer Input Methods
1. **Live Microphone Recording** (`MediaRecorder` + `AnalyserNode` live meter, auto-stops at 30 s, analyzes immediately in-browser without requiring save-and-upload).
2. **Audio File Upload** (WAV via `/api/audio/analyze-wav` first with browser decode fallback; MP3, OGG, FLAC, M4A, WebM via Web Audio `decodeAudioData` up to 15 MB / first 60 s).
3. **Manual Pitch Selection** (simple pitch class `C`–`B` without octave numbers, or optional advanced Hz range + Sa editor).

## Separation of Singer Pitch vs. Song Pitch Profile
- Unconfirmed placeholder defaults are explicitly marked `pitchSource: 'default'` and displayed as **"Not set"**. They are **never** silently applied as pitch filters during recommendation scoring.
- Confirmed singer pitch (`microphone`, `uploaded_audio`, `manual_pitch_class`, `manual_range`) is persisted to `localStorage` and synced to Firestore `users/{uid}` (`preferredPitchClass`, `pitchSource`, `pitchConfirmedAt`).
- Synthetic DSP calibration signals (`synthetic_reference`) are blocked from being attached as song pitch profiles or confirmed as singer pitch.

## Measured Benchmark Results (Controlled Synthetic Waveforms Only)
Source: live `GET /api/audio/benchmark` (`scope: "controlled_synthetic_dsp_only"`):

| Synthetic Signal | Engine | Frames | MAE (¢) | 50¢ Acc % | Octave Err % | Voiced F1 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Steady A3 (220 Hz) | pYIN / YIN | 45 | 0.1 | 100.0% | 0.0% | 1.000 |
| C4 (261.6 Hz) + 5 Hz Vibrato | pYIN / YIN | 61 | 17.5 | 100.0% | 0.0% | 1.000 |
| Bhupali Scale Phrase (C4–C5) | pYIN / YIN | 83 | 16.1 | 94.0% | 0.0% | 1.000 |
| Harmonic D4→E4 + Noise | pYIN / YIN | 61 | 4.1 | 98.4% | 0.0% | 1.000 |
| **Stress: F4 Lead + C3/G3 Drone Mix** | pYIN / YIN | 61 | **2794.7** | **0.0%** | 0.0% | 0.957 |

## Honest Limitations
- **Not validated on VocalSet / MIR-1K:** No real annotated human singing corpus is bundled in this environment. Real-world accuracy on expressive Indian classical gamakas, breathy vocals, or studio mixes is not benchmarked here.
- **Monophonic tracker:** As the drone-mix stress test honestly demonstrates (2794.7¢ MAE, 0% accuracy), accompanied/polyphonic recordings severely degrade single-voice YIN/pYIN tracking. Users are advised to record or upload unaccompanied solo vocals.
- **Browser codec decoding:** Some browsers may fail to decode recorded WebM/Opus or MP4 containers via `decodeAudioData`; clear error guidance directs users to upload PCM WAV/MP3 or pick pitch manually.
- **Neural models not bundled:** CREPE/TorchCrepe and RMVPE require Python/PyTorch/GPU sidecars and are not integrated into this pure Node/Vite runtime.
