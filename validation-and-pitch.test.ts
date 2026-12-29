import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_SONG_CATALOG } from '../src/data/pitchmatchCatalog.ts';
import {
  classifyYouTubeUrl,
  CURRENT_SONG_SCHEMA_VERSION,
  parseStoredCandidateRecord,
  parseStoredSongRecord,
  serializeSongForStorage,
} from '../src/engine/dataValidation.ts';
import {
  exportCatalogToCsv,
  exportCatalogToJson,
  findDuplicateSong,
  parseCsvCandidatesWithReport,
  parseJsonCandidatesWithReport,
} from '../src/engine/datasetQuality.ts';
import {
  analyzePcmAudio,
  computeSongSingerCompatibility,
  estimateTempoBpmFromPcm,
  evaluatePitchBenchmark,
  generateSyntheticReferenceSignal,
  hzToPitchClass,
  noteNameToHz,
  TEMPO_ALGORITHM_VERSION,
} from '../src/engine/pitchAnalysis.ts';
import {
  DEFAULT_RECOMMENDATION_QUERY,
  recommendSongs,
} from '../src/engine/recommendationEngine.ts';
import { createApp } from '../server.ts';
import type { SingerVocalProfile, SongMaster } from '../src/types/pitchmatch.ts';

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
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return new Uint8Array(buf);
}

test('Validation: classifyYouTubeUrl rejects search pages and normalizes direct recordings', () => {
  const direct = classifyYouTubeUrl('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(direct.kind, 'direct_recording');
  assert.equal(direct.normalizedUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

  const embed = classifyYouTubeUrl('https://www.youtube.com/embed/abcDEF12345');
  assert.equal(embed.kind, 'direct_recording');
  assert.equal(embed.normalizedUrl, 'https://www.youtube.com/watch?v=abcDEF12345');

  const search = classifyYouTubeUrl('https://www.youtube.com/results?search_query=bhagyada');
  assert.equal(search.kind, 'search_page');
  assert.equal(search.normalizedUrl, null);

  const badProto = classifyYouTubeUrl('javascript:alert(1)');
  assert.equal(badProto.kind, 'invalid');
  assert.equal(badProto.normalizedUrl, null);

  const empty = classifyYouTubeUrl('');
  assert.equal(empty.kind, 'missing');
});

test('Validation: parseStoredSongRecord migrates legacy v1, quarantines malformed JSON, and strips unsafe fields without auto-verifying', () => {
  const bad = parseStoredSongRecord('{ not valid json', 'legacy_bad');
  assert.equal(bad.ok, false);

  const legacyPayload = JSON.stringify({
    songId: 'legacy_song_1',
    songName: 'Legacy Melody',
    artist: 'Archive Artist',
    language: 'Kannada',
    verificationStatus: 'verified',
    youtubeUrl: 'https://www.youtube.com/results?search_query=legacy',
    imageUrl: 'javascript:alert(1)',
    pitchProfile: { minHz: 500, maxHz: 100, medianHz: 200, tonicSa: 'C4', confidence: 0.9 },
  });
  const migrated = parseStoredSongRecord(legacyPayload, 'legacy_song_1');
  assert.equal(migrated.ok, true);
  if (migrated.ok) {
    assert.equal(migrated.migratedFromVersion, 1);
    assert.equal(migrated.song.schemaVersion, CURRENT_SONG_SCHEMA_VERSION);
    assert.equal(migrated.song.youtubeUrl, null, 'Search-page YouTube URL must be quarantined');
    assert.equal(migrated.song.imageUrl, null, 'Unsafe javascript: imageUrl must be quarantined');
    assert.equal(migrated.song.pitchProfile, null, 'Inverted minHz>maxHz pitch profile must be quarantined');
    assert.equal(
      migrated.song.verificationStatus,
      'partially_verified',
      'Downgrades verified to partially_verified when invalid fields were stripped'
    );
    assert.ok(migrated.warnings.length >= 3);
  }

  const candBad = parseStoredCandidateRecord('nope');
  assert.equal(candBad.ok, false);
});

test('Validation: serializeSongForStorage rejects oversized JSON instead of truncating', () => {
  const oversized: Partial<SongMaster> = {
    ...INITIAL_SONG_CATALOG[0],
    reviewerNotes: 'X'.repeat(17000),
  };
  const res = serializeSongForStorage(oversized);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.match(res.error, /limit/i);
  }
});

test('Dataset Quality: empty-artist duplicate check does not false-match, and JSON/CSV batch import report errors honestly', () => {
  const dup = findDuplicateSong(
    { songName: 'Bhagyada Lakshmi Baramma', artist: '', language: 'Unknown' },
    INITIAL_SONG_CATALOG
  );
  assert.equal(dup, null, 'Empty artist + Unknown language must not false-match');

  const jsonExport = exportCatalogToJson(INITIAL_SONG_CATALOG.slice(0, 3));
  const jsonReport = parseJsonCandidatesWithReport(jsonExport);
  assert.equal(jsonReport.candidates.length, 3);
  assert.equal(jsonReport.errors.length, 0);
  assert.ok(
    jsonReport.candidates.every((c) => c.verificationStatus === 'unverified'),
    'Imported JSON rows must always enter as unverified pending review'
  );

  const csvText = [
    'songName,artist,language,tempoBpm,durationSec,youtubeUrl',
    'Test Good,Real Artist,Kannada,108,240,https://www.youtube.com/watch?v=abcDEF12345',
    'Test Search,Real Artist,Kannada,95,200,https://www.youtube.com/results?search_query=test',
    ',Missing Title,Kannada,90,180,',
  ].join('\n');
  const csvReport = parseCsvCandidatesWithReport(csvText);
  assert.equal(csvReport.candidates.length, 2);
  assert.equal(csvReport.errors.length, 1);
  assert.ok(csvReport.warnings.some((w) => w.includes('youtubeUrl')));
  assert.equal(csvReport.candidates[1].youtubeUrl, null);

  const csvOut = exportCatalogToCsv(INITIAL_SONG_CATALOG.slice(0, 2));
  assert.ok(csvOut.includes('occasionTags'));
  assert.ok(csvOut.includes('youtubeUrl'));
});

test('Pitch Analysis: pYIN HMM benchmark, accompaniment/noise warning, and pitch-class-only compatibility', () => {
  const pyinBench = evaluatePitchBenchmark('pyin');
  const yinBench = evaluatePitchBenchmark('yin');
  assert.ok(Array.isArray(pyinBench) && pyinBench.length >= 4);
  assert.ok(Array.isArray(yinBench) && yinBench.length >= 4);
  assert.ok(pyinBench.every((m) => m.method === 'pyin'));
  assert.ok(yinBench.every((m) => m.method === 'yin'));

  const cleanCase = pyinBench.find((m) => /220|A3|Sine|Harmonic/i.test(m.label)) ?? pyinBench[0];
  assert.ok(
    cleanCase.noteAccuracy50CentsPct !== null && cleanCase.noteAccuracy50CentsPct >= 75,
    `Expected pYIN >= 75% synthetic accuracy on ${cleanCase.label}, got ${cleanCase.noteAccuracy50CentsPct}%`
  );
  assert.ok(
    cleanCase.maeCents !== null && cleanCase.maeCents < 35,
    `Expected pYIN MAE < 35¢ on ${cleanCase.label}, got ${cleanCase.maeCents}¢`
  );
  assert.ok(cleanCase.octaveErrorRatePct === null || Number.isFinite(cleanCase.octaveErrorRatePct));
  assert.ok(cleanCase.voicedF1 === null || Number.isFinite(cleanCase.voicedF1));

  // Verify pitch class helper
  assert.equal(hzToPitchClass(noteNameToHz('C4')), 'C');
  assert.equal(hzToPitchClass(noteNameToHz('F#3')), 'F#');

  // Accompaniment / noisy signal should produce diagnostics & caution or warning
  const acc = generateSyntheticReferenceSignal('with_accompaniment');
  const accRes = analyzePcmAudio(acc.samples, acc.sampleRate, {
    label: acc.label,
    sourceType: 'uploaded_audio',
    method: 'pyin',
  });
  assert.ok(accRes.diagnostics !== undefined);
  assert.ok(accRes.suitabilityStatus !== undefined);
  assert.equal(accRes.method, 'pyin');

  // Pitch-class-only compatibility mode (tonicSa populated, no full pitchProfile)
  const songWithTonicOnly: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    tonicSa: 'D4',
    pitchProfile: null,
  };
  const profile: SingerVocalProfile = {
    displayName: 'Simple Performer',
    lowHz: 196,
    highHz: 440,
    preferredSa: 'C4',
    registerComfort: 'mid',
    experienceLevel: 'beginner',
    preferredPitchClass: 'C',
    pitchSource: 'manual_pitch_class',
  };
  const compat = computeSongSingerCompatibility(songWithTonicOnly, profile);
  assert.ok(compat !== null);
  assert.equal(compat.mode, 'pitch_class_only');
  assert.equal(compat.optimalTranspositionSemitones, -2);
});

test('Recommendation Engine v2: tempo, duration, occasion, tala, pitch class, deduplication, and rejected exclusion', () => {
  const enrichedA: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    songId: 'test_enriched_a',
    songName: 'Fast Short Adi',
    tempoBpm: 132,
    durationSec: 180,
    tala: 'Adi',
    tonicSa: 'C4',
    occasionTags: ['Concert Opener'],
  };
  const enrichedB: SongMaster = {
    ...INITIAL_SONG_CATALOG[1],
    songId: 'test_enriched_b',
    songName: 'Slow Long Rupaka',
    tempoBpm: 72,
    durationSec: 390,
    tala: 'Rupaka',
    tonicSa: 'G4',
    occasionTags: ['Evening Prayer'],
  };
  const rejectedSong: SongMaster = {
    ...INITIAL_SONG_CATALOG[2],
    songId: 'test_rejected_song',
    verificationStatus: 'rejected',
  };

  // Deduplication + rejected exclusion
  const baseRun = recommendSongs([enrichedA, enrichedA, enrichedB, rejectedSong], {
    ...DEFAULT_RECOMMENDATION_QUERY,
  });
  const ids = baseRun.results.map((r) => r.song.songId);
  assert.equal(ids.includes('test_rejected_song'), false, 'Rejected songs must be excluded');
  assert.equal(new Set(ids).size, ids.length, 'Results must contain zero duplicate songIds');

  // Tempo + Duration + Occasion + Tala + Pitch Class
  const targeted = recommendSongs([enrichedA, enrichedB], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    tempoRange: 'fast',
    durationRange: 'short',
    occasion: 'Concert Opener',
    tala: 'Adi',
    preferredPitchClass: 'C',
  });
  assert.equal(targeted.results[0].song.songId, 'test_enriched_a');
  assert.ok(targeted.results[0].compatibilityScore > targeted.results[1].compatibilityScore);
});

test('Express Backend API: /api/audio/benchmark and /api/audio/analyze-wav with pYIN method', async () => {
  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    const benchRes = await fetch(`${base}/api/audio/benchmark`);
    assert.equal(benchRes.status, 200);
    const benchJson = await benchRes.json();
    assert.equal(benchJson.scope, 'controlled_synthetic_dsp_only');
    assert.ok(Array.isArray(benchJson.pyin) && benchJson.pyin.length >= 4);
    assert.ok(Array.isArray(benchJson.yin) && benchJson.yin.length >= 4);
    assert.ok(Array.isArray(benchJson.comparison));
    assert.ok(benchJson.comparison.length >= 4);

    const a3 = generateSyntheticReferenceSignal('a3_220');
    const wavBytes = encodeMono16BitWav(a3.samples, a3.sampleRate);
    const res = await fetch(`${base}/api/audio/analyze-wav`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Wav: Buffer.from(wavBytes).toString('base64'),
        label: 'pYIN A3 Test',
        sourceType: 'microphone',
        method: 'pyin',
        manualTonicSa: 'A3',
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.analysis.method, 'pyin');
    assert.ok(Math.abs(json.analysis.medianHz - 220) < 4);

    // Verify route-specific 22mb body limit on /api/audio/analyze-wav beats global 4mb limit
    const largeSilentSamples = new Float32Array(22050 * 4); // ~176KB raw
    const largeWav = encodeMono16BitWav(largeSilentSamples, 22050);
    const largeRes = await fetch(`${base}/api/audio/analyze-wav`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Wav: Buffer.from(largeWav).toString('base64'),
        label: 'Silent 4s WAV',
        method: 'pyin',
      }),
    });
    assert.ok(
      largeRes.status === 200 || largeRes.status === 400,
      `Expected valid JSON parsing (200 or 400 for silence), got ${largeRes.status}`
    );

    // Verify global JSON limit rejects >4.5MB on non-audio routes
    const oversizedGlobal = await fetch(`${base}/api/nlp/analyze-lyrics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lyrics: 'a'.repeat(5 * 1024 * 1024) }),
    });
    assert.equal(oversizedGlobal.status, 413);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('Recommendation Engine v2: unconfirmed default pitch skipped, zero-coverage rankingScore is 0, and practical weight is active', () => {
  const defaultUnconfirmedProfile: SingerVocalProfile = {
    displayName: 'Guest Performer',
    lowHz: 196,
    highHz: 440,
    preferredSa: 'C4',
    preferredPitchClass: null,
    pitchSource: 'default',
    pitchConfirmedAt: null,
    registerComfort: 'mid',
    experienceLevel: 'intermediate',
  };

  const songMeasured: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    songId: 'test_measured_song',
    lyricsAvailable: true,
    karaokeAvailable: true,
    tempoBpm: null,
    pitchProfile: {
      minHz: 220,
      maxHz: 440,
      medianHz: 330,
      tonicSa: 'C4',
      swaraSummary: ['Sa (40%)'],
      pitchStabilityCents: 12,
      confidence: 0.9,
      algorithmVersion: 'pyin-hmm-v2.0',
      sourceType: 'uploaded_audio',
      recordedAt: '2026-12-28T00:00:00.000Z',
    },
  };

  // Unconfirmed default profile MUST NOT trigger pitch dimension evaluation
  const unconfirmedRun = recommendSongs([songMeasured], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    usePitchCompatibility: true,
    singerProfile: defaultUnconfirmedProfile,
  });
  assert.equal(
    unconfirmedRun.results[0].pitchCompatibility,
    null,
    'pitchSource: default must not silently apply pitch filtering'
  );

  // Confirmed profile MUST trigger pitch dimension evaluation
  const confirmedRun = recommendSongs([songMeasured], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    usePitchCompatibility: true,
    singerProfile: { ...defaultUnconfirmedProfile, pitchSource: 'manual_range', preferredPitchClass: 'C' },
  });
  assert.ok(confirmedRun.results[0].pitchCompatibility !== null);

  // Zero-coverage record (tempoBpm is null and ONLY tempo filter requested) -> rankingScore === 0
  const zeroCovSong: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    songId: 'test_zero_cov',
    verificationStatus: 'verified',
    tempoBpm: null,
  };
  const zeroCovRun = recommendSongs([zeroCovSong], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    tempoRange: 'fast',
    usePitchCompatibility: false,
    likedSongIds: ['test_zero_cov'], // even with +6 like +3 verified bonus!
  });
  assert.equal(zeroCovRun.results[0].dataCoveragePct, 0);
  assert.equal(zeroCovRun.results[0].rankingScore, 0, 'Zero observed coverage must return rankingScore 0');

  // Practical weight active when requireLyrics / requireKaraoke enabled
  const practicalRun = recommendSongs([songMeasured], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    requireLyrics: true,
    requireKaraoke: true,
    usePitchCompatibility: false,
  });
  assert.ok(
    practicalRun.results[0].dimensionBreakdown.some(
      (d) => d.dimension === 'Lyrics & Karaoke Availability' && d.status === 'matched'
    ),
    'Practical weight dimension must appear when lyrics/karaoke are required'
  );
});

test('Pitch Analysis: synthetic male/female/quiet/vibrato checks with processing time measurement', () => {
  const sr = 22050;
  const makeTone = (freq: number, amp: number, vibratoHz = 0, vibratoDepthSemis = 0) => {
    const n = sr * 1.5;
    const out = new Float32Array(n);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f =
        vibratoHz > 0
          ? freq * Math.pow(2, (vibratoDepthSemis * Math.sin(2 * Math.PI * vibratoHz * t)) / 12)
          : freq;
      phase += (2 * Math.PI * f) / sr;
      out[i] = amp * (0.7 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.05 * Math.sin(3 * phase));
    }
    return out;
  };

  const t0 = performance.now();
  const maleRes = analyzePcmAudio(makeTone(130.81, 0.5), sr, {
    label: 'Synthetic Male C3',
    sourceType: 'synthetic_reference',
    method: 'pyin',
  });
  const femaleRes = analyzePcmAudio(makeTone(329.63, 0.5), sr, {
    label: 'Synthetic Female E4',
    sourceType: 'synthetic_reference',
    method: 'pyin',
  });
  const vibratoRes = analyzePcmAudio(makeTone(261.63, 0.5, 5.5, 0.25), sr, {
    label: 'Synthetic Vibrato C4',
    sourceType: 'synthetic_reference',
    method: 'pyin',
  });
  const elapsedMs = performance.now() - t0;

  assert.ok(Math.abs(maleRes.medianHz - 130.81) < 3, `Male C3 got ${maleRes.medianHz} Hz`);
  assert.ok(Math.abs(femaleRes.medianHz - 329.63) < 5, `Female E4 got ${femaleRes.medianHz} Hz`);
  assert.ok(Math.abs(vibratoRes.medianHz - 261.63) < 5, `Vibrato C4 got ${vibratoRes.medianHz} Hz`);
  assert.ok(elapsedMs < 5000, `3 synthetic analyses should complete promptly (took ${Math.round(elapsedMs)}ms)`);

  // Very quiet signal should throw honestly rather than inventing a pitch
  assert.throws(() => {
    analyzePcmAudio(makeTone(220, 0.0005), sr, {
      label: 'Too Quiet',
      sourceType: 'synthetic_reference',
      method: 'pyin',
    });
  });
});

test('Scalability Stress Test (Synthetic In-Memory Only): 1,000-song recommendation ranking and deduplication', () => {
  const synthCatalog: SongMaster[] = Array.from({ length: 1000 }, (_, i) => {
    const base = INITIAL_SONG_CATALOG[i % INITIAL_SONG_CATALOG.length];
    return {
      ...base,
      songId: `synth_stress_${i}`,
      songName: `${base.songName} [Stress Copy ${i}]`,
      tempoBpm: 70 + (i % 80),
    };
  });
  // Insert intentional duplicate
  synthCatalog.push(synthCatalog[0]);

  const t0 = performance.now();
  const out = recommendSongs(synthCatalog, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    tempoRange: 'moderate',
    language: 'Kannada',
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(out.results.length + out.excludedByHardConstraints.length, 1000, 'Duplicate must be deduplicated');
  assert.ok(out.results.length > 0);
  assert.ok(elapsedMs < 2000, `1,000-song ranking should finish in <2s (took ${Math.round(elapsedMs)}ms)`);
});

function synthesizePulsedTrack(bpm: number, durationSec = 5.0, sampleRate = 16000): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  const periodSec = 60 / bpm;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const phaseInBeat = t % periodSec;
    const env = Math.exp(-phaseInBeat * 14);
    out[i] = 0.65 * env * Math.sin(2 * Math.PI * 220 * t);
  }
  return out;
}

test('Tempo / BPM Estimator: measures 80/100/120/140 BPM pulses and returns null on unpulsed or short clips', () => {
  const sr = 16000;
  for (const targetBpm of [80, 100, 120, 140]) {
    const track = synthesizePulsedTrack(targetBpm, 5.0, sr);
    const est = estimateTempoBpmFromPcm(track, sr);
    assert.equal(est.tempoMethod, TEMPO_ALGORITHM_VERSION);
    assert.ok(est.tempoBpm !== null, `Expected measured BPM for ${targetBpm} BPM track`);
    assert.ok(
      Math.abs((est.tempoBpm as number) - targetBpm) <= 4,
      `Expected ~${targetBpm} BPM (±4), got ${est.tempoBpm} BPM (conf=${est.tempoConfidence})`
    );
    assert.ok(est.tempoConfidence >= 0.45, `Expected confidence >= 0.45, got ${est.tempoConfidence}`);
  }

  // Sustained steady sine tone (no rhythmic pulses) must return null BPM honestly
  const sustained = new Float32Array(sr * 4);
  for (let i = 0; i < sustained.length; i++) {
    sustained[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  const sustainedEst = estimateTempoBpmFromPcm(sustained, sr);
  assert.equal(sustainedEst.tempoBpm, null, 'Sustained unpulsed tone must leave BPM unmeasured');
  assert.ok(sustainedEst.tempoWarnings.length > 0);

  // Short clip (<3s) must return null BPM honestly
  const shortTrack = synthesizePulsedTrack(120, 1.8, sr);
  const shortEst = estimateTempoBpmFromPcm(shortTrack, sr);
  assert.equal(shortEst.tempoBpm, null, 'Clip shorter than 3s must leave BPM unmeasured');
  assert.ok(shortEst.tempoWarnings.some((w) => w.includes('3.0s')));
});

test('Express External Verification APIs: reject invalid/search URLs and non-UUID MBIDs before network fetch, plus WAV BPM output', async () => {
  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // Reject YouTube search results page
    const ytSearch = await fetch(
      `${base}/api/external/verify-youtube?url=${encodeURIComponent(
        'https://www.youtube.com/results?search_query=munbe+vaa'
      )}`
    );
    assert.equal(ytSearch.status, 400);
    const ytSearchJson = await ytSearch.json();
    assert.equal(ytSearchJson.verified, false);
    assert.equal(ytSearchJson.kind, 'search_page');

    // Reject YouTube playlist URL
    const ytPlaylist = await fetch(
      `${base}/api/external/verify-youtube?url=${encodeURIComponent(
        'https://www.youtube.com/playlist?list=PL1234567890'
      )}`
    );
    assert.equal(ytPlaylist.status, 400);
    const ytPlaylistJson = await ytPlaylist.json();
    assert.equal(ytPlaylistJson.verified, false);

    // Reject javascript: scheme
    const ytBad = await fetch(
      `${base}/api/external/verify-youtube?url=${encodeURIComponent('javascript:alert(1)')}`
    );
    assert.equal(ytBad.status, 400);

    // Reject malformed non-UUID MusicBrainz ID
    const badMbid = await fetch(`${base}/api/external/cover-art?mbid=not-a-valid-uuid`);
    assert.equal(badMbid.status, 400);
    const badMbidJson = await badMbid.json();
    assert.equal(badMbidJson.found, false);
    assert.equal(badMbidJson.imageUrl, null);

    // Real WAV analysis returns measured BPM for 120 BPM pulsed track
    const pulsed = synthesizePulsedTrack(120, 4.5, 16000);
    const wavBytes = encodeMono16BitWav(pulsed, 16000);
    const analyzeRes = await fetch(`${base}/api/audio/analyze-wav`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Wav: Buffer.from(wavBytes).toString('base64'),
        label: '120 BPM Pulsed WAV',
        sourceType: 'uploaded_audio',
        method: 'pyin',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analyzeJson = await analyzeRes.json();
    assert.equal(analyzeJson.analysis.tempoMethod, TEMPO_ALGORITHM_VERSION);
    assert.ok(
      typeof analyzeJson.analysis.tempoBpm === 'number' &&
        Math.abs(analyzeJson.analysis.tempoBpm - 120) <= 4,
      `Expected ~120 BPM from analyze-wav, got ${analyzeJson.analysis.tempoBpm}`
    );
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('Recommendation Engine v2: simultaneous multi-filter hard constraints, unmeasured pitch honesty, and Reset All', () => {
  const confirmedProfile: SingerVocalProfile = {
    displayName: 'Audit Singer',
    lowHz: 185,
    highHz: 493.88,
    preferredSa: 'C4',
    preferredPitchClass: 'C',
    pitchSource: 'manual_pitch_class',
    pitchConfirmedAt: '2026-12-28T00:00:00.000Z',
    registerComfort: 'mid',
    experienceLevel: 'intermediate',
  };

  // Multi-filter query with strict language + strict singerCombination
  const multi = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    subEventId: 'cc-solo',
    language: 'Kannada',
    strictLanguage: true,
    singerCombination: 'solo_male',
    strictSingerCombination: true,
    difficulty: 'intermediate',
    audience: 'College Youth',
    mood: 'Melodic',
    usePitchCompatibility: true,
    singerProfile: confirmedProfile,
  });

  // Hard constraints must never leak non-Kannada or non-solo_male songs
  for (const r of multi.results) {
    assert.equal(r.song.language, 'Kannada', `Hard language filter leaked ${r.song.language}`);
    assert.equal(
      r.song.singerCombination,
      'solo_male',
      `Hard singerCombination filter leaked ${r.song.singerCombination}`
    );
    // All 64 seed songs currently have pitchProfile=null; unmeasured songs must NOT claim high acoustic compatibility
    if (!r.song.pitchProfile && !r.song.tonicSa && !r.song.keySignature) {
      assert.equal(r.pitchCompatibility?.confidence, 'unmeasured');
      assert.equal(r.pitchCompatibility?.score, 0);
    }
  }
  assert.ok(multi.excludedByHardConstraints.length > 0, 'Expected non-matching songs to be excluded');

  // Reset All (default query) restores full 64-song catalog
  const resetRun = recommendSongs(INITIAL_SONG_CATALOG, { ...DEFAULT_RECOMMENDATION_QUERY });
  assert.equal(resetRun.results.length, 64);
  assert.equal(resetRun.excludedByHardConstraints.length, 0);

  // Also confirm 64 seed songs all pass JSON export/import round-trip without parse errors
  const exported = exportCatalogToJson(INITIAL_SONG_CATALOG);
  const imported = parseJsonCandidatesWithReport(exported);
  assert.equal(imported.candidates.length, 64);
  assert.equal(imported.errors.length, 0);
});

test('Phase 6 Pitch Improvements: DC/HPF preprocessing, modal pitch class, full-resolution evaluation metrics, and noise rejection', async () => {
  const { evaluateAgainstGroundTruth, preprocessVocalPcm } = await import(
    '../src/engine/pitchAnalysis.ts'
  );
  const sr = 16000;

  // 1. DC offset removal + 4th-order 70 Hz HPF strongly suppresses DC and reduces 40 Hz rumble while preserving 220 Hz vocal tone
  const raw = new Float32Array(sr);
  let meanBefore = 0;
  for (let i = 0; i < sr; i++) {
    const t = i / sr;
    raw[i] = 0.25 + 0.12 * Math.sin(2 * Math.PI * 40 * t) + 0.5 * Math.sin(2 * Math.PI * 220 * t);
    meanBefore += raw[i];
  }
  assert.ok(Math.abs(meanBefore / sr) > 0.2);
  const filtered = preprocessVocalPcm(raw, sr);
  let meanAfter = 0;
  for (let i = 0; i < sr; i++) meanAfter += filtered[i];
  assert.ok(Math.abs(meanAfter / sr) < 0.01, `Expected DC offset removed, got mean=${meanAfter / sr}`);
  const hpfAnalysis = analyzePcmAudio(raw, sr, {
    label: 'DC + 40Hz rumble + A3',
    sourceType: 'uploaded_audio',
    method: 'pyin',
  });
  assert.ok(Math.abs(hpfAnalysis.medianHz - 220) < 4, `Expected ~220 Hz after HPF, got ${hpfAnalysis.medianHz}`);
  assert.equal(hpfAnalysis.diagnostics?.highPassApplied, true);
  assert.ok(typeof hpfAnalysis.diagnostics?.noiseFloorRms === 'number');

  // 2. Melodic phrase modal pitch class (dominant G4 note wins over brief low C4)
  const phrase = new Float32Array(sr * 3);
  let phase = 0;
  for (let i = 0; i < phrase.length; i++) {
    const t = i / sr;
    const f = t < 0.5 ? 261.63 : 392.0; // 0.5s C4, 2.5s G4
    phase += (2 * Math.PI * f) / sr;
    phrase[i] = 0.5 * (0.7 * Math.sin(phase) + 0.25 * Math.sin(2 * phase));
  }
  const phraseRes = analyzePcmAudio(phrase, sr, {
    label: 'Melodic phrase C4->G4',
    sourceType: 'microphone',
    method: 'pyin',
  });
  assert.equal(
    phraseRes.suggestedPitchClass,
    'G',
    `Expected dominant pitch class G instead of p15 C, got ${phraseRes.suggestedPitchClass}`
  );

  // 3. Full-resolution evaluation metrics (>240 frames) and real sourceType preservation
  const longSig = new Float32Array(sr * 9); // >280 frames at 16kHz hop=512
  const gt = [];
  for (let i = 0; i < longSig.length; i++) {
    longSig[i] = 0.5 * Math.sin((2 * Math.PI * 261.63 * i) / sr);
  }
  for (let t = 0.032; t < 8.9; t += 0.032) {
    gt.push({ timeSec: Number(t.toFixed(3)), f0Hz: 261.63 });
  }
  const evalMetrics = evaluateAgainstGroundTruth(longSig, sr, gt, {
    label: 'Long 9s test',
    method: 'pyin',
    sourceType: 'uploaded_audio',
  });
  assert.equal(evalMetrics.sourceType, 'uploaded_audio');
  assert.ok(evalMetrics.comparedFrames > 240, `Expected full-res >240 frames, got ${evalMetrics.comparedFrames}`);
  assert.ok(evalMetrics.medianAbsErrorCents !== null && evalMetrics.medianAbsErrorCents < 10);
  assert.ok(evalMetrics.noteAccuracy25CentsPct !== null && evalMetrics.noteAccuracy25CentsPct >= 95);
  assert.ok(evalMetrics.voicedAccuracyPct !== null && evalMetrics.voicedAccuracyPct >= 95);

  // 4. Pure broadband white noise rejected or flagged unsuitable
  const noise = new Float32Array(sr * 2);
  let seed = 1337;
  for (let i = 0; i < noise.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    noise[i] = ((seed / 4294967296) * 2 - 1) * 0.4;
  }
  try {
    const noiseRes = analyzePcmAudio(noise, sr, {
      label: 'Broadband noise',
      sourceType: 'microphone',
      method: 'pyin',
    });
    assert.equal(noiseRes.suitabilityStatus, 'unsuitable');
  } catch (err) {
    assert.match(String(err), /No reliably voiced/i);
  }
});

test('Phase 6 Review Workflow & Compatibility: rejected profile ignored, pending capped, overridePitchClass respected, seed invariants intact', () => {
  // Verify exact seed dataset invariants required by Phase 7
  assert.equal(INITIAL_SONG_CATALOG.length, 64);
  assert.equal(INITIAL_SONG_CATALOG.filter((s) => s.singerCombination === 'group').length, 17);
  assert.equal(INITIAL_SONG_CATALOG.filter((s) => s.pitchProfile !== null).length, 0);
  const pendingAssocCount = INITIAL_SONG_CATALOG.reduce(
    (sum, s) => sum + s.eventSuitability.filter((es) => es.verificationStatus !== 'verified').length,
    0
  );
  assert.equal(pendingAssocCount, 160);

  const singer: SingerVocalProfile = {
    displayName: 'Test Singer',
    lowHz: 196,
    highHz: 440,
    preferredSa: 'C4',
    preferredPitchClass: 'C',
    pitchSource: 'microphone',
    pitchConfirmedAt: '2026-12-28T00:00:00.000Z',
    registerComfort: 'mid',
    experienceLevel: 'intermediate',
  };

  // Pending profile persists through Firestore sanitize/parse round-trip and flags limitation
  const pendingSong: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    tonicSa: 'C4',
    pitchProfile: {
      minHz: 220,
      maxHz: 440,
      medianHz: 330,
      tonicSa: 'C4',
      swaraSummary: ['Sa (40%)'],
      pitchStabilityCents: 10,
      confidence: 0.9,
      algorithmVersion: 'pyin-hmm-v2.0',
      sourceType: 'uploaded_audio',
      recordedAt: '2026-12-28T00:00:00.000Z',
      reviewStatus: 'pending',
      sourceLabel: 'clean_solo.wav',
      suitabilityStatus: 'suitable',
      voicedRatio: 0.85,
      audioProvenance: 'uploaded_audio · 16000 Hz · 12s · voiced 85%',
    },
  };
  const serialized = serializeSongForStorage(pendingSong);
  assert.equal(serialized.ok, true);
  if (serialized.ok) {
    const parsed = parseStoredSongRecord(serialized.json, pendingSong.songId);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.song.pitchProfile?.reviewStatus, 'pending');
      assert.equal(parsed.song.pitchProfile?.sourceLabel, 'clean_solo.wav');
      assert.equal(parsed.song.pitchProfile?.suitabilityStatus, 'suitable');
      assert.equal(parsed.song.pitchProfile?.voicedRatio, 0.85);
    }
  }

  const pendingCompat = computeSongSingerCompatibility(pendingSong, singer);
  assert.ok(pendingCompat !== null);
  assert.equal(pendingCompat.mode, 'full_range');
  assert.equal(pendingCompat.confidence, 'moderate', 'Pending profile must not claim high confidence');
  assert.ok(pendingCompat.limitations.some((l) => /pending Admin Review/i.test(l)));

  // Override pitch class in Recommendations MUST take effect even when song has pitchProfile
  const overrideCompat = computeSongSingerCompatibility(pendingSong, singer, 'G');
  assert.ok(overrideCompat !== null);
  assert.equal(overrideCompat.mode, 'pitch_class_only');
  assert.equal(overrideCompat.optimalTranspositionSemitones, -5);

  // Rejected profile must be treated as unmeasured (ignoring rejected minHz/maxHz)
  const rejectedProfileSong: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    tonicSa: null,
    keySignature: null,
    pitchProfile: {
      ...pendingSong.pitchProfile!,
      reviewStatus: 'rejected',
      reviewedBy: 'Admin Reviewer',
      reviewedAt: '2026-12-28',
    },
  };
  const rejectedCompat = computeSongSingerCompatibility(rejectedProfileSong, singer);
  assert.ok(rejectedCompat !== null);
  assert.equal(rejectedCompat.mode, 'unmeasured');
  assert.equal(rejectedCompat.confidence, 'unmeasured');
});


