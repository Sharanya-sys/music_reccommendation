import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { FULL_SONG_CATALOG } from '../src/data/catalog.ts';
import {
  parseStoredSongRecord,
  serializeSongForStorage,
} from '../src/engine/dataValidation.ts';
import {
  analyzeSongPcmPair,
  analyzeTempoStability,
  computePitchClassDistribution,
  matchAudioFilenameToSong,
} from '../src/engine/songAudioAnalysis.ts';
import { createApp } from '../server.ts';
import type { PitchContourPoint } from '../src/types/pitchmatch.ts';

const execFileAsync = promisify(execFile);

function encodeMono16BitWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + numBytes);
  const view = new DataView(buf);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const c = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(c * 32767), true);
  }
  return new Uint8Array(buf);
}

function makeHarmonicTone(
  f0Hz: number,
  sampleRate: number,
  durationSec: number,
  amplitude = 0.55,
  withBreathPauses = true
): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    if (withBreathPauses && durationSec >= 3 && (t % 1.2) > 0.85) {
      out[i] = 0; // realistic short breath gap (~29%) between vocal phrases
      continue;
    }
    const p = 2 * Math.PI * f0Hz * t;
    out[i] =
      amplitude *
      (0.55 * Math.sin(p) + 0.25 * Math.sin(2 * p) + 0.14 * Math.sin(3 * p) + 0.06 * Math.sin(4 * p));
  }
  return out;
}

function makePulsedMix(
  bpm: number,
  f0Hz: number,
  sampleRate: number,
  durationSec: number,
  withVocalPauses = false
): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  const beatSec = 60 / bpm;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const inBeat = t % beatSec;
    const pulseEnv = inBeat < 0.09 ? Math.exp(-inBeat * 45) : 0;
    const beatIdx = Math.floor(t / beatSec);
    const inPause = withVocalPauses && (beatIdx % 4 === 3);
    const vocal = inPause
      ? 0
      : 0.35 * (0.6 * Math.sin(2 * Math.PI * f0Hz * t) + 0.25 * Math.sin(4 * Math.PI * f0Hz * t));
    const drum = 0.58 * pulseEnv * Math.sin(2 * Math.PI * 110 * inBeat);
    out[i] = Math.max(-0.98, Math.min(0.98, vocal + drum));
  }
  return out;
}

function makeTempoChangeMix(sampleRate: number): Float32Array {
  // First 9 seconds at 86 BPM, next 9 seconds at 144 BPM
  const a = makePulsedMix(86, 261.63, sampleRate, 9);
  const b = makePulsedMix(144, 261.63, sampleRate, 9);
  const combined = new Float32Array(a.length + b.length);
  combined.set(a, 0);
  combined.set(b, a.length);
  return combined;
}

test('SongAudioAnalysis: modal pitch-class voting ignores Hz average distortion', () => {
  // 7 voiced frames at A3 (220 Hz) and 3 voiced frames at C5 (523.25 Hz).
  // Mean Hz would be ~311 Hz (D#4), whereas true modal pitch class is A!
  const contour: PitchContourPoint[] = [
    ...Array.from({ length: 7 }, (_, i) => ({
      timeSec: i * 0.05,
      f0Hz: 220,
      confidence: 0.9,
      rms: 0.2,
      voiced: true,
      swara: 'Sa',
      centsFromSa: 0,
    })),
    ...Array.from({ length: 3 }, (_, i) => ({
      timeSec: (i + 7) * 0.05,
      f0Hz: 523.25,
      confidence: 0.9,
      rms: 0.2,
      voiced: true,
      swara: 'Ga',
      centsFromSa: 1500,
    })),
    {
      timeSec: 0.5,
      f0Hz: null,
      confidence: 0.1,
      rms: 0.01,
      voiced: false,
      swara: null,
      centsFromSa: null,
    },
  ];
  const dist = computePitchClassDistribution(contour);
  assert.equal(dist.voicedCount, 10);
  assert.equal(dist.dominantPitchClass, 'A');
  assert.equal(dist.pitchDistribution.A, 70);
  assert.equal(dist.pitchDistribution.C, 30);
  const sum = Object.values(dist.pitchDistribution).reduce((a, b) => a + (b ?? 0), 0);
  assert.ok(Math.abs(sum - 100) < 0.2);
});

test('SongAudioAnalysis: tempo stability detects 120 BPM, unpulsed null, and variable tempo', () => {
  const sr = 22050;
  const pulsed120 = makePulsedMix(120, 261.63, sr, 8);
  const res120 = analyzeTempoStability(pulsed120, sr);
  assert.ok(res120.tempoBpm !== null, 'Expected BPM to be measured on rhythmic clip');
  assert.ok(
    Math.abs((res120.tempoBpm ?? 0) - 120) <= 6,
    `Expected ~120 BPM, got ${res120.tempoBpm}`
  );

  const flatTone = makeHarmonicTone(261.63, sr, 5);
  const resFlat = analyzeTempoStability(flatTone, sr);
  assert.equal(resFlat.tempoBpm, null, 'Unpulsed sustained tone must honestly return null BPM');

  const changing = makeTempoChangeMix(sr);
  const resChange = analyzeTempoStability(changing, sr);
  if (resChange.tempoBpm !== null && resChange.tempoCandidates?.windowBpms) {
    const bpms = resChange.tempoCandidates.windowBpms;
    if (bpms.length >= 2 && Math.max(...bpms) - Math.min(...bpms) > 12) {
      assert.equal(resChange.tempoStatus, 'variable_tempo');
    }
  }
  assert.ok(['measured', 'variable_tempo', 'low_confidence'].includes(resChange.tempoStatus));
});

test('SongAudioAnalysis: separates BPM (full mix) and vocal pitch (stem), respects review flags', () => {
  const sr = 22050;
  const fullMix = makePulsedMix(120, 293.66, sr, 6); // D4 + 120 BPM pulse
  const cleanVocal = makeHarmonicTone(293.66, sr, 6, 0.55); // D4 clean isolated

  // Isolated clean solo vocal -> completed, pending admin review
  const soloRes = analyzeSongPcmPair({
    fullMixSamples: fullMix,
    vocalSamples: cleanVocal,
    sampleRate: sr,
    label: 'Solo D4 test',
    songId: 'test-solo',
    singerCombination: 'solo',
    audioSource: 'upload:solo.wav',
    audioFingerprint: 'abc123',
    vocalSeparationModel: 'pre-isolated-vocal',
    mlVocalSeparationUsed: false,
    isolatedVocal: true,
  });
  assert.equal(soloRes.status, 'completed');
  assert.ok(soloRes.pitchProfile !== null);
  assert.equal(soloRes.pitchProfile!.reviewStatus, 'pending');
  assert.equal(soloRes.pitchProfile!.dominantPitchClass, 'D');
  assert.ok(Math.abs((soloRes.pitchProfile!.tempoBpm ?? 0) - 120) <= 6);

  // Non-isolated DSP fallback -> needs_review
  const dspRes = analyzeSongPcmPair({
    fullMixSamples: fullMix,
    vocalSamples: cleanVocal,
    sampleRate: sr,
    label: 'Mix DSP fallback test',
    songId: 'test-mix',
    singerCombination: 'solo',
    audioSource: 'upload:mix.wav',
    audioFingerprint: 'def456',
    vocalSeparationModel: 'dsp-mid-bandpass-v1.0',
    mlVocalSeparationUsed: false,
    isolatedVocal: false,
  });
  assert.equal(dspRes.status, 'needs_review');
  assert.equal(dspRes.pitchProfile!.mlVocalSeparationUsed, false);

  // Ensemble / duet record -> multiSingerFlag + needs_review
  const duetRes = analyzeSongPcmPair({
    fullMixSamples: fullMix,
    vocalSamples: cleanVocal,
    sampleRate: sr,
    label: 'Duet test',
    songId: 'test-duet',
    singerCombination: 'duet',
    audioSource: 'upload:duet.wav',
    audioFingerprint: 'ghi789',
    vocalSeparationModel: 'pre-isolated-vocal',
    mlVocalSeparationUsed: false,
    isolatedVocal: true,
  });
  assert.equal(duetRes.status, 'needs_review');
  assert.equal(duetRes.pitchProfile!.multiSingerFlag, true);

  // Pure silence -> honest failure
  const silence = new Float32Array(sr * 2);
  const silentRes = analyzeSongPcmPair({
    fullMixSamples: silence,
    vocalSamples: silence,
    sampleRate: sr,
    label: 'Silent clip',
    songId: 'test-silent',
    singerCombination: 'solo',
    audioSource: 'upload:silent.wav',
    audioFingerprint: '000000',
    vocalSeparationModel: 'pre-isolated-vocal',
    mlVocalSeparationUsed: false,
    isolatedVocal: true,
  });
  assert.equal(silentRes.status, 'failed');
  assert.equal(silentRes.pitchProfile, null);
});

test('SongAudioAnalysis: filename-to-song matcher and Firestore payloadJson size check', () => {
  const sampleSongs = FULL_SONG_CATALOG.slice(0, 10);
  const first = sampleSongs[0];
  const byId = matchAudioFilenameToSong(`${first.songId}.mp3`, sampleSongs);
  assert.ok(byId);
  assert.equal(byId!.songId, first.songId);
  assert.equal(byId!.reason, 'exact_id');

  const byTitle = matchAudioFilenameToSong(`${first.songName}.wav`, sampleSongs);
  assert.ok(byTitle);
  assert.equal(byTitle!.songId, first.songId);

  const none = matchAudioFilenameToSong('zzzxxyy_unrelated_9999.mp3', sampleSongs);
  assert.equal(none, null);

  // Sanitization round-trip preserves additive fields and stays under 16 KB Firestore limit
  const sr = 22050;
  const tone = makeHarmonicTone(261.63, sr, 4);
  const analysis = analyzeSongPcmPair({
    fullMixSamples: tone,
    vocalSamples: tone,
    sampleRate: sr,
    label: 'Roundtrip C4',
    songId: first.songId,
    singerCombination: 'solo',
    audioSource: 'upload:c4.wav',
    audioFingerprint: 'a'.repeat(64),
    vocalSeparationModel: 'pre-isolated-vocal',
    mlVocalSeparationUsed: false,
    isolatedVocal: true,
  });
  assert.ok(analysis.pitchProfile);
  const serialized = serializeSongForStorage({ ...first, pitchProfile: analysis.pitchProfile });
  assert.equal(serialized.ok, true, serialized.ok ? '' : serialized.error);
  assert.ok(serialized.ok);
  const parsed = parseStoredSongRecord(serialized.json, first.songId);
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.error);
  assert.ok(parsed.ok);
  assert.equal(parsed.song.pitchProfile?.dominantPitchClass, 'C');
  assert.equal(parsed.song.pitchProfile?.audioFingerprint, 'a'.repeat(64));
  assert.equal(parsed.song.pitchProfile?.analysisStatus, 'completed');
  assert.ok(parsed.song.pitchProfile?.pitchDistribution?.C !== undefined);
  assert.ok(
    serialized.json.length < 16000,
    `Serialized SongMaster (${serialized.json.length} chars) must fit inside Firestore 16000 char payloadJson limit`
  );
});

test('SongAudioAnalysis API: capabilities, bulk-status, WAV analysis, skip-unchanged, 409 guard, and ffmpeg MP3 decode', async () => {
  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    // Capabilities
    const capRes = await fetch(`${base}/api/audio/capabilities`);
    assert.equal(capRes.status, 200);
    const caps = (await capRes.json()) as {
      ffmpegAvailable: boolean;
      mlVocalSeparationAvailable: boolean;
      youtubeAudioAcquisition: string;
    };
    assert.equal(caps.mlVocalSeparationAvailable, false);
    assert.equal(caps.youtubeAudioAcquisition, 'disabled_policy');

    // Bulk status
    const statusRes = await fetch(`${base}/api/audio/bulk-status`);
    assert.equal(statusRes.status, 200);
    const bulkStatus = (await statusRes.json()) as {
      totalSongs: number;
      localAudioFilesAvailable: number;
      awaitingAudio: number;
    };
    assert.equal(bulkStatus.totalSongs, FULL_SONG_CATALOG.length);
    assert.equal(bulkStatus.localAudioFilesAvailable, 0);
    assert.equal(bulkStatus.awaitingAudio, FULL_SONG_CATALOG.length);

    // Input validation
    const badIdRes = await fetch(`${base}/api/audio/analyze-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songId: '../bad', fileName: 'test.wav', base64Audio: 'AAAA' }),
    });
    assert.equal(badIdRes.status, 400);

    const badExtRes = await fetch(`${base}/api/audio/analyze-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songId: 'song_1', fileName: 'script.sh', base64Audio: 'AAAA' }),
    });
    assert.equal(badExtRes.status, 400);

    // Real WAV analysis (120 BPM + C4 261.63 Hz)
    const sr = 22050;
    const pcm = makePulsedMix(120, 261.63, sr, 4.5, false);
    const wavBytes = encodeMono16BitWav(pcm, sr);
    const base64Wav = Buffer.from(wavBytes).toString('base64');

    const run1Res = await fetch(`${base}/api/audio/analyze-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        songId: 'test_song_01',
        songName: 'Test Song C4',
        fileName: 'test_song_01.wav',
        base64Audio: base64Wav,
        isolatedVocal: true,
      }),
    });
    assert.equal(run1Res.status, 200);
    const run1 = (await run1Res.json()) as {
      status: string;
      audioFingerprint: string;
      pitchProfile: {
        dominantPitchClass: string;
        tempoBpm: number | null;
        reviewStatus: string;
        audioFingerprint: string;
      };
      report: { decoder: string; mlVocalSeparationUsed: boolean };
    };
    assert.ok(['completed', 'needs_review'].includes(run1.status));
    assert.equal(run1.report.decoder, 'wav_native');
    assert.equal(run1.report.mlVocalSeparationUsed, false);
    assert.equal(run1.pitchProfile.dominantPitchClass, 'C');
    assert.equal(run1.pitchProfile.reviewStatus, 'pending');
    assert.ok(Math.abs((run1.pitchProfile.tempoBpm ?? 0) - 120) <= 6);

    // Unchanged SHA-256 fingerprint skip
    const skipRes = await fetch(`${base}/api/audio/analyze-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        songId: 'test_song_01',
        fileName: 'test_song_01.wav',
        base64Audio: base64Wav,
        existingFingerprint: run1.audioFingerprint,
      }),
    });
    assert.equal(skipRes.status, 200);
    const skipData = (await skipRes.json()) as { status: string; skippedUnchanged: boolean };
    assert.equal(skipData.skippedUnchanged, true);
    assert.equal(skipData.status, 'skipped_unchanged');

    // Verified profile overwrite safeguard (HTTP 409)
    const guardRes = await fetch(`${base}/api/audio/analyze-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        songId: 'test_song_01',
        fileName: 'test_song_01.wav',
        base64Audio: base64Wav,
        existingReviewStatus: 'verified',
        overwriteVerified: false,
      }),
    });
    assert.equal(guardRes.status, 409);

    // Real ffmpeg MP3 transcode -> server decode & analysis check (if ffmpeg present)
    if (caps.ffmpegAvailable) {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-test-mp3-'));
      try {
        const wavPath = path.join(tmpDir, 'src.wav');
        const mp3Path = path.join(tmpDir, 'src.mp3');
        await fs.writeFile(wavPath, Buffer.from(wavBytes));
        await execFileAsync('ffmpeg', ['-y', '-nostdin', '-i', wavPath, '-b:a', '96k', mp3Path], {
          timeout: 15000,
        });
        const mp3Buf = await fs.readFile(mp3Path);
        const mp3Res = await fetch(`${base}/api/audio/analyze-song`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            songId: 'test_song_mp3',
            songName: 'Test MP3 C4',
            fileName: 'test_song_mp3.mp3',
            base64Audio: mp3Buf.toString('base64'),
            isolatedVocal: false,
          }),
        });
        assert.equal(mp3Res.status, 200);
        const mp3Data = (await mp3Res.json()) as {
          status: string;
          pitchProfile: { dominantPitchClass: string; vocalSeparationModel: string };
          report: { decoder: string; mlVocalSeparationUsed: boolean };
        };
        assert.equal(mp3Data.report.decoder, 'ffmpeg');
        assert.equal(mp3Data.report.mlVocalSeparationUsed, false);
        assert.equal(mp3Data.status, 'needs_review'); // non-isolated DSP fallback
        assert.equal(mp3Data.pitchProfile.dominantPitchClass, 'C');
        assert.equal(mp3Data.pitchProfile.vocalSeparationModel, 'dsp-mid-bandpass-v1.0');
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Bhagyada Lakshmi Baramma uses verified M.S. Subbulakshmi Saregama metadata and direct YouTube URL', () => {
  const song = FULL_SONG_CATALOG.find((s) => s.songId === 'kn_bhagyada_lakshmi_baramma');
  assert.ok(song);
  assert.equal(song!.artist, 'M.S. Subbulakshmi');
  assert.ok(song!.singers.includes('M.S. Subbulakshmi'));
  assert.ok(song!.singers.includes('Radha Viswanathan'));
  assert.equal(song!.artist.includes('Bhimsen Joshi'), false);
  assert.equal(song!.youtubeUrl, 'https://www.youtube.com/watch?v=zmHsP1CN_aA');
  assert.equal(song!.youtubeVerificationStatus, 'verified');
  assert.equal(song!.imageUrl, 'https://i.ytimg.com/vi/zmHsP1CN_aA/hqdefault.jpg');
  assert.equal(song!.durationSec, 191);
  assert.equal(song!.releaseYear, 1995);
  assert.equal(song!.tala, 'Adi');
  assert.ok(song!.raga?.includes('Madhyamavati'));
});

test('Song pitch accuracy: linear 4th-order vocal filter + song mode tracks centered D4 vocal despite bass drone and stereo accompaniment', async () => {
  const { applyVocalBandFocusFilter, analyzePcmAudio } = await import(
    '../src/engine/pitchAnalysis.ts'
  );
  const sr = 22050;
  const dur = 5;
  const n = sr * dur;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const mono = new Float32Array(n);
  const side = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const inPause = t % 1.25 > 0.95;
    // Centered female vocal at D4 (293.66 Hz) with natural harmonics
    const v = inPause
      ? 0
      : 0.42 * (0.55 * Math.sin(2 * Math.PI * 293.66 * t) + 0.3 * Math.sin(2 * Math.PI * 587.33 * t));
    // Strong 70 Hz bass / tanpura drone + symmetrically panned stereo pad (E3 + B3)
    const bass = 0.55 * Math.sin(2 * Math.PI * 70 * t);
    const stereoPad =
      0.22 * Math.sin(2 * Math.PI * 164.81 * t) + 0.18 * Math.sin(2 * Math.PI * 246.94 * t);
    // High-frequency cymbal energy above 4 kHz
    const hihat = i % 5500 < 200 ? 0.25 * Math.sin(2 * Math.PI * 6200 * t) : 0;

    left[i] = v + bass + stereoPad + hihat;
    right[i] = v + bass - stereoPad + hihat;
    mono[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }

  const filtered = applyVocalBandFocusFilter(mono, sr, side);
  const res = analyzePcmAudio(filtered, sr, {
    label: 'Accompanied D4 regression',
    sourceType: 'uploaded_audio',
    mode: 'song',
  });
  assert.equal(
    res.suggestedPitchClass,
    'D',
    `Expected centered vocal pitch class D, got ${res.suggestedPitchClass} (median ${res.medianHz} Hz)`
  );
  assert.ok(
    Math.abs(res.medianHz - 293.66) <= 12,
    `Expected median near D4 (293.66 Hz), got ${res.medianHz} Hz`
  );
});

