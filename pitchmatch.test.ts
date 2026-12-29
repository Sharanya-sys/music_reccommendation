import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ENRICHMENT_AUDIT_ENTRIES, ENRICHMENT_AUDIT_SUMMARY } from '../src/data/enrichmentAudit.ts';
import { EVENT_TAXONOMY } from '../src/data/eventTaxonomy.ts';
import { FULL_SONG_CATALOG } from '../src/data/catalog.ts';
import { EXPANDED_CATALOG_SONGS } from '../src/data/expandedCatalog.ts';
import { INITIAL_SONG_CATALOG } from '../src/data/pitchmatchCatalog.ts';
import {
  computeDatasetCompleteness,
  exportCatalogToCsv,
  findDuplicateSong,
  parseCsvCandidates,
} from '../src/engine/datasetQuality.ts';
import {
  analyzePcmAudio,
  applyVocalBandFocusFilter,
  computeSongSingerCompatibility,
  decodeWavPcm,
  decodeWavPcmWithChannels,
  estimatePitchYIN,
  generateSyntheticReferenceSignal,
  noteNameToHz,
} from '../src/engine/pitchAnalysis.ts';
import {
  DEFAULT_RECOMMENDATION_QUERY,
  extractDynamicFilterOptions,
  recommendSongs,
} from '../src/engine/recommendationEngine.ts';
import { createApp } from '../server.ts';
import type { SingerVocalProfile, SongMaster } from '../src/types/pitchmatch.ts';

function encodeMono16BitWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + numBytes);
  const view = new DataView(buf);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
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

/**
 * Generates a multi-harmonic formant-shaped test signal with vibrato,
 * additive low-level noise, and breath pauses (unvoiced silence intervals)
 * for deterministic DSP verification of voiced segmentation and harmonic F0 tracking.
 * Note: Still synthetic PCM; does not substitute for an external annotated human singing corpus.
 */
function generateFormantNoisyPhrase(
  f0Hz: number,
  sampleRate = 22050,
  durationSec = 2.4
): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  let phase = 0;
  // Simple deterministic LCG PRNG for reproducible low-level noise
  let seed = 1337;
  const nextNoise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return ((seed / 0xffffffff) * 2 - 1) * 0.015;
  };

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Introduce unvoiced breath pause from 1.0s to 1.3s
    if (t >= 1.0 && t <= 1.3) {
      out[i] = nextNoise() * 0.5;
      continue;
    }
    const instF0 = f0Hz * Math.pow(2, (12 * Math.sin(2 * Math.PI * 5.2 * t)) / 1200);
    phase += (2 * Math.PI * instF0) / sampleRate;
    // Harmonics weighted to mimic vowel formant energy (F1 emphasis on 2nd/3rd harmonics)
    const harmonic =
      0.42 * Math.sin(phase) +
      0.34 * Math.sin(2 * phase) +
      0.24 * Math.sin(3 * phase) +
      0.12 * Math.sin(4 * phase) +
      0.06 * Math.sin(5 * phase);
    out[i] = 0.45 * harmonic + nextNoise();
  }
  return out;
}

// 1. Dataset Integrity, Provenance & Filter Coverage Tests
test('Dataset: unique songIds, honest nulls, and zero fabricated provenance/reviewers', () => {
  assert.ok(INITIAL_SONG_CATALOG.length >= 60, 'Expected at least 60 curated songs');
  const ids = INITIAL_SONG_CATALOG.map((s) => s.songId);
  assert.equal(new Set(ids).size, ids.length, 'Every songId must be unique');

  const langs = new Set(INITIAL_SONG_CATALOG.map((s) => s.language));
  for (const requiredLang of [
    'Kannada',
    'Tulu',
    'Hindi',
    'Tamil',
    'Malayalam',
    'Telugu',
    'Sanskrit',
    'English',
  ]) {
    assert.ok(langs.has(requiredLang), `Missing language coverage: ${requiredLang}`);
  }

  // Honest null handling: no curated_reference placeholder pitchProfiles
  const fabricatedPitch = INITIAL_SONG_CATALOG.filter(
    (s) => s.pitchProfile?.sourceType === 'curated_reference'
  );
  assert.equal(
    fabricatedPitch.length,
    0,
    'Seed catalog must not contain invented curated_reference pitch profiles'
  );
  const songsWithoutPitch = INITIAL_SONG_CATALOG.filter((s) => s.pitchProfile === null);
  assert.equal(
    songsWithoutPitch.length,
    INITIAL_SONG_CATALOG.length,
    'Unmeasured songs must retain null pitchProfile until actual audio measurement'
  );

  // Event suitability reliability: no invented reviewers, no invented numeric confidence, no unreviewed 'verified' claims
  let multiEventCount = 0;
  for (const song of INITIAL_SONG_CATALOG) {
    if (song.eventSuitability.length >= 2) {
      multiEventCount++;
    }
    for (const es of song.eventSuitability) {
      assert.equal(es.reviewer, null, `Seed association on ${song.songId} must not invent reviewer`);
      assert.equal(
        es.confidence,
        null,
        `Seed association on ${song.songId} must not invent numeric confidence`
      );
      assert.notEqual(
        es.verificationStatus,
        'verified',
        `Unreviewed seed association on ${song.songId} must not be pre-marked verified`
      );
      assert.ok(
        es.evidenceSource.trim().length > 0,
        `Every association on ${song.songId} must record either evidenceSource or pending notice`
      );
      if (es.verificationStatus === 'unverified') {
        assert.match(es.evidenceSource, /pending verification/i);
      }
    }
  }
  assert.ok(multiEventCount >= 40, 'Multiple valid event associations per song must be supported');
});

test('Filter Coverage & Group Removal: every UI filter has populated songs and Group is excluded', () => {
  // Existing 'group' song records remain preserved in catalogue
  const preservedGroupSongs = INITIAL_SONG_CATALOG.filter((s) => s.singerCombination === 'group');
  assert.ok(preservedGroupSongs.length > 0, 'Existing group song records must remain preserved');

  const opts = extractDynamicFilterOptions(INITIAL_SONG_CATALOG);
  assert.equal(
    (opts.singerCombinations as readonly string[]).includes('group'),
    false,
    'User-facing singerCombination filters must exclude Group option'
  );
  assert.ok(
    opts.singerCombinations.includes('duet_female'),
    'duet_female must have populated songs'
  );

  // Confirm every exposed dynamic filter option maps to >= 1 song
  for (const lang of opts.languages) {
    assert.ok(INITIAL_SONG_CATALOG.some((s) => s.language === lang), `Empty language filter: ${lang}`);
  }
  for (const cat of opts.categories) {
    assert.ok(INITIAL_SONG_CATALOG.some((s) => s.category === cat), `Empty category filter: ${cat}`);
  }
  for (const genre of opts.genres) {
    assert.ok(INITIAL_SONG_CATALOG.some((s) => s.genre === genre), `Empty genre filter: ${genre}`);
  }
  for (const form of opts.songForms) {
    assert.ok(INITIAL_SONG_CATALOG.some((s) => s.songForm === form), `Empty songForm filter: ${form}`);
  }
  for (const combo of opts.singerCombinations) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.singerCombination === combo),
      `Empty singerCombination filter: ${combo}`
    );
  }
  for (const diff of opts.difficulties) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.difficulty === diff),
      `Empty difficulty filter: ${diff}`
    );
  }
  for (const raga of opts.ragas) {
    assert.ok(INITIAL_SONG_CATALOG.some((s) => s.raga === raga), `Empty raga filter: ${raga}`);
  }
  for (const mood of opts.moods) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.moodTags.includes(mood)),
      `Empty mood filter: ${mood}`
    );
  }
  for (const theme of opts.themes) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.themeTags.includes(theme)),
      `Empty theme filter: ${theme}`
    );
  }
  for (const aud of opts.audiences) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.audienceTags.includes(aud)),
      `Empty audience filter: ${aud}`
    );
  }
  for (const season of opts.seasons) {
    assert.ok(
      INITIAL_SONG_CATALOG.some((s) => s.seasonTags.includes(season)),
      `Empty season filter: ${season}`
    );
  }
});

test('Dataset Quality: completeness math, duplicate detection, and CSV round-trip', () => {
  const report = computeDatasetCompleteness(INITIAL_SONG_CATALOG);
  assert.equal(report.totalSongs, INITIAL_SONG_CATALOG.length);
  assert.ok(report.overallCompletenessPct > 50 && report.overallCompletenessPct <= 100);
  const titleRow = report.rows.find((r) => r.field === 'songName');
  assert.equal(titleRow?.completenessPct, 100);

  const dup = findDuplicateSong(
    { songName: 'Bhagyada Lakshmi Baramma', artist: 'Bhimsen Joshi', language: 'Kannada' },
    INITIAL_SONG_CATALOG
  );
  assert.ok(dup !== null, 'Duplicate detector should catch known catalogue work');

  const csv = exportCatalogToCsv(INITIAL_SONG_CATALOG.slice(0, 4));
  const parsed = parseCsvCandidates(csv);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].songName, INITIAL_SONG_CATALOG[0].songName);
});

// 2. Event Taxonomy Alignment & Valid / Sub-Event / Non-Match / Missing Event Tests
test('Events: catalog taxonomy IDs match EVENT_TAXONOMY, valid/sub-event/non-match/missing/exclusion logic', () => {
  assert.equal(EVENT_TAXONOMY.length, 8);
  const subCount = EVENT_TAXONOMY.reduce((acc, ev) => acc + ev.subEvents.length, 0);
  assert.equal(subCount, 26);

  const validEventIds = new Set(EVENT_TAXONOMY.map((e) => e.eventId));
  const validSubEventIds = new Map<string, Set<string>>(
    EVENT_TAXONOMY.map((e) => [e.eventId, new Set(e.subEvents.map((s) => s.subEventId))])
  );

  // Every eventSuitability entry in the catalog must reference a real EVENT_TAXONOMY ID
  for (const song of INITIAL_SONG_CATALOG) {
    for (const es of song.eventSuitability) {
      assert.ok(
        validEventIds.has(es.eventId),
        `Unknown eventId "${es.eventId}" on song ${song.songId}`
      );
      if (es.subEventId !== null) {
        const subs = validSubEventIds.get(es.eventId);
        assert.ok(
          subs?.has(es.subEventId),
          `Unknown subEventId "${es.subEventId}" under "${es.eventId}" on song ${song.songId}`
        );
      }
    }
  }

  // A. Valid Event & Sub-Event match using real taxonomy IDs ('religious-devotional' / 'rd-bhajan')
  const { results: bhajanRecs } = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'religious-devotional',
    subEventId: 'rd-bhajan',
  });
  assert.ok(bhajanRecs.length > 0);
  const topBhajan = bhajanRecs[0];
  const topEventDim = topBhajan.dimensionBreakdown.find((b) => b.dimension === 'Event & Sub-Event');
  assert.equal(topEventDim?.status, 'matched');
  assert.ok(
    topBhajan.song.eventSuitability.some(
      (es) => es.eventId === 'religious-devotional' && es.subEventId === 'rd-bhajan'
    ),
    'Top result for rd-bhajan should have exact sub-event match'
  );

  // Exact sub-event match must outscore general main-event fallback when comparing songs in the same event
  const generalPrayerSong = bhajanRecs.find(
    (r) =>
      r.song.eventSuitability.some(
        (es) => es.eventId === 'religious-devotional' && es.subEventId !== 'rd-bhajan'
      ) &&
      !r.song.eventSuitability.some(
        (es) => es.eventId === 'religious-devotional' && es.subEventId === 'rd-bhajan'
      )
  );
  assert.ok(generalPrayerSong !== undefined, 'Expected a devotional song mapped to another sub-event for fallback test');
  const generalEventScore =
    generalPrayerSong.dimensionBreakdown.find((b) => b.dimension === 'Event & Sub-Event')?.score ?? 0;
  assert.ok(
    (topEventDim?.score ?? 0) > generalEventScore,
    `Exact sub-event score (${topEventDim?.score}) must exceed fallback score (${generalEventScore})`
  );

  // B. Hard Exclusion test using exact taxonomy IDs ('religious-devotional' / 'rd-prayer')
  const { results: prayerRecs, excludedByHardConstraints: prayerExcluded } = recommendSongs(
    INITIAL_SONG_CATALOG,
    {
      ...DEFAULT_RECOMMENDATION_QUERY,
      eventId: 'religious-devotional',
      subEventId: 'rd-prayer',
    }
  );
  const includedPrayerIds = new Set(prayerRecs.map((r) => r.song.songId));
  const excludedPrayerIds = new Set(prayerExcluded.map((e) => e.songId));
  assert.ok(
    excludedPrayerIds.has('hi_gallan_goodiyaan'),
    'hi_gallan_goodiyaan must be explicitly excluded for rd-prayer'
  );
  assert.ok(
    excludedPrayerIds.has('kn_huttidare_kannada_nadalli'),
    'kn_huttidare_kannada_nadalli must be explicitly excluded for rd-prayer'
  );
  for (const s of INITIAL_SONG_CATALOG) {
    const flaggedNotSuitable = s.eventSuitability.some(
      (es) =>
        es.eventId === 'religious-devotional' &&
        (es.subEventId === 'rd-prayer' || es.subEventId === null) &&
        es.suitability === 'not_suitable'
    );
    if (flaggedNotSuitable) {
      assert.equal(
        includedPrayerIds.has(s.songId),
        false,
        `${s.songName} must be excluded for religious-devotional / rd-prayer`
      );
    }
  }

  // C. Event Non-Match test (song mapped to other events, not 'national-patriotic')
  const channaMereya = INITIAL_SONG_CATALOG.find((s) => s.songId === 'hi_channa_mereya')!;
  const nonMatchRun = recommendSongs([channaMereya], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'national-patriotic',
    subEventId: 'np-republic',
  });
  assert.equal(nonMatchRun.results.length, 1);
  const nonMatchDim = nonMatchRun.results[0].dimensionBreakdown.find(
    (b) => b.dimension === 'Event & Sub-Event'
  );
  assert.equal(nonMatchDim?.status, 'mismatch');
  assert.ok(
    nonMatchRun.results[0].mismatches.some((m) => m.includes('national-patriotic')),
    'Mismatched event must be explicitly reported'
  );

  // D. Missing Event Data test (song with empty eventSuitability: [])
  const missingEventSong: SongMaster = {
    ...channaMereya,
    songId: 'test_missing_event_song',
    eventSuitability: [],
  };
  const missingEventRun = recommendSongs([missingEventSong], {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'national-patriotic',
    subEventId: 'np-republic',
  });
  assert.equal(missingEventRun.results.length, 1);
  const missingDim = missingEventRun.results[0].dimensionBreakdown.find(
    (b) => b.dimension === 'Event & Sub-Event'
  );
  assert.equal(missingDim?.status, 'missing');
  assert.ok(
    missingEventRun.results[0].missingDimensions.includes('Event Suitability'),
    'Missing eventSuitability must appear in missingDimensions rather than being treated as mismatch'
  );
});

// 3. Audio & Pitch Analysis DSP Tests + Honest Limitations
test('Pitch YIN: calibration waveforms, multi-harmonic noisy phrase with pauses, silence rejection, and honest limitations', () => {
  const sr = 22050;
  const frame = new Float32Array(2048);
  for (let i = 0; i < frame.length; i++) {
    frame[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  const singleFrame = estimatePitchYIN(frame, sr);
  assert.ok(singleFrame.f0Hz !== null && singleFrame.confidence >= 0.6);
  assert.ok(Math.abs(singleFrame.f0Hz - 220) < 3.0);

  const a3 = generateSyntheticReferenceSignal('a3_220');
  const a3Res = analyzePcmAudio(a3.samples, a3.sampleRate, {
    label: a3.label,
    sourceType: 'synthetic_reference',
    manualTonicSa: 'A3',
  });
  assert.ok(Math.abs(a3Res.medianHz - 220) < 3.0, `Expected ~220 Hz, got ${a3Res.medianHz}`);
  assert.ok(a3Res.voicedRatio > 0.85);
  assert.equal(a3Res.swaraStats[0].swara, 'S', 'Tonic A3 must map 220 Hz to Sa (S)');
  assert.ok(
    a3Res.limitations.some((l) => /VocalSet.*MIR-1K/i.test(l)),
    'Must honestly disclose lack of external real vocal corpus benchmark'
  );
  assert.ok(
    a3Res.limitations.some((l) => /synthetic (calibration )?signal/i.test(l)),
    'Must disclose that synthetic tests verify DSP math only'
  );

  // Multi-harmonic formant-shaped noisy phrase at 293.66 Hz (D4) with breath silence gap
  const formantSignal = generateFormantNoisyPhrase(293.66, sr, 2.4);
  const formantWav = encodeMono16BitWav(formantSignal, sr);
  const decodedFormant = decodeWavPcm(formantWav);
  const formantRes = analyzePcmAudio(decodedFormant.samples, decodedFormant.sampleRate, {
    label: 'Formant Noisy D4 Phrase',
    sourceType: 'uploaded_audio',
    manualTonicSa: 'D4',
  });
  assert.ok(
    Math.abs(formantRes.medianHz - 293.66) < 6.0,
    `Expected F0 near 293.66 Hz without octave lock, got ${formantRes.medianHz}`
  );
  // 0.3s silent gap out of 2.4s means voiced ratio should reflect segmented pauses (< 0.96, > 0.65)
  assert.ok(
    formantRes.voicedRatio > 0.65 && formantRes.voicedRatio < 0.96,
    `Expected voicedRatio reflecting breath pause, got ${formantRes.voicedRatio}`
  );

  const bhupali = generateSyntheticReferenceSignal('bhupali_scale');
  const bhupaliRes = analyzePcmAudio(bhupali.samples, bhupali.sampleRate, {
    label: bhupali.label,
    sourceType: 'synthetic_reference',
    manualTonicSa: 'C4',
  });
  const detectedSwaras = new Set(bhupaliRes.swaraStats.map((s) => s.swara));
  for (const sw of ['S', 'R', 'G', 'P', 'D']) {
    assert.ok(detectedSwaras.has(sw), `Expected Bhupali swara ${sw} to be detected`);
  }

  // Silence must reject cleanly
  const silence = new Float32Array(22050);
  assert.throws(() =>
    analyzePcmAudio(silence, 22050, { label: 'silent', sourceType: 'synthetic_reference' })
  );
});

test('Song Pitch Profile vs Personal Vocal Range Separation & Transposition Compatibility', () => {
  // Multi-note melodic phrase (E4 329.6 Hz .. F5 698.5 Hz) derived strictly from analyzed WAV audio
  const p1 = generateFormantNoisyPhrase(noteNameToHz('E4'), 22050, 0.9);
  const p2 = generateFormantNoisyPhrase(noteNameToHz('A4'), 22050, 0.9);
  const p3 = generateFormantNoisyPhrase(noteNameToHz('F5'), 22050, 0.9);
  const combinedPhrase = new Float32Array(p1.length + p2.length + p3.length);
  combinedPhrase.set(p1, 0);
  combinedPhrase.set(p2, p1.length);
  combinedPhrase.set(p3, p1.length + p2.length);

  const songWav = encodeMono16BitWav(combinedPhrase, 22050);
  const decoded = decodeWavPcm(songWav);
  const songAnalysis = analyzePcmAudio(decoded.samples, decoded.sampleRate, {
    label: 'Measured Multi-Note Song Phrase (E4–F5)',
    sourceType: 'uploaded_audio',
    manualTonicSa: 'E4',
  });

  const measuredSong: SongMaster = {
    ...INITIAL_SONG_CATALOG[0],
    pitchProfile: {
      minHz: songAnalysis.minHz,
      maxHz: songAnalysis.maxHz,
      medianHz: songAnalysis.medianHz,
      tonicSa: songAnalysis.tonicSa,
      swaraSummary: songAnalysis.swaraStats.slice(0, 4).map((s) => `${s.swara} (${s.sharePct}%)`),
      pitchStabilityCents: songAnalysis.pitchStabilityCents,
      confidence: songAnalysis.confidence,
      algorithmVersion: songAnalysis.algorithmVersion,
      sourceType: 'uploaded_audio',
      recordedAt: songAnalysis.createdAt,
    },
  };

  // Distinct Singer Vocal Profile (lower comfortable span: F3 174.6 Hz .. B4 493.9 Hz)
  const lowerSinger: SingerVocalProfile = {
    displayName: 'Baritone Singer',
    lowHz: 174.6,
    highHz: 493.9,
    preferredSa: 'G3',
    registerComfort: 'low',
    experienceLevel: 'intermediate',
  };
  const compat = computeSongSingerCompatibility(measuredSong, lowerSinger);
  assert.ok(compat !== null);
  assert.ok(
    compat.optimalTranspositionSemitones <= -5,
    `Lower singer against E4–F5 song must receive negative transposition suggestion, got ${compat.optimalTranspositionSemitones}`
  );
  assert.ok(compat.score >= 85, `Transposed song should achieve strong score, got ${compat.score}`);
});

// 4. Multi-Dimensional Recommendation Engine & Feedback Separation Tests
test('Recommendation Engine: all active filters, missing coverage, and personal vs metadata separation', () => {
  // Language filter
  const { results: tulu } = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    language: 'Tulu',
    strictLanguage: true,
  });
  assert.ok(tulu.length >= 4 && tulu.every((r) => r.song.language === 'Tulu'));

  // Event ('wedding-celebration') + Duet Combo + Lyrics + Karaoke
  const { results: combined } = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'wedding-celebration',
    subEventId: 'wc-sangeet',
    singerCombination: 'duet_female',
    strictSingerCombination: true,
    requireLyrics: true,
    requireKaraoke: true,
  });
  assert.ok(combined.length >= 2, 'Expected populated Female Duet results for wc-sangeet');
  for (const r of combined) {
    assert.equal(r.song.singerCombination, 'duet_female');
    assert.equal(r.song.lyricsAvailable, true);
    assert.equal(r.song.karaokeAvailable, true);
  }

  // Unmeasured raga/pitch should appear in missingDimensions rather than inflating score
  const { results: ragaQuery } = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    raga: 'Mohanam',
    usePitchCompatibility: true,
    singerProfile: {
      displayName: 'Test Vocalist',
      lowHz: 196,
      highHz: 440,
      preferredSa: 'C4',
      registerComfort: 'mid',
      experienceLevel: 'intermediate',
    },
  });
  const unmeasuredSong = ragaQuery.find((r) => r.song.pitchProfile === null && r.song.raga === null);
  assert.ok(unmeasuredSong !== undefined);
  assert.ok(unmeasuredSong.dataCoveragePct < 100, 'Coverage must reflect missing requested metadata');

  // Personal like boost vs dislike penalty must adjust ranking without altering canonical song fields
  const targetSong = INITIAL_SONG_CATALOG[0];
  const likedRes = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    likedSongIds: [targetSong.songId],
  }).results.find((r) => r.song.songId === targetSong.songId)!;
  const dislikedRes = recommendSongs(INITIAL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    dislikedSongIds: [targetSong.songId],
  }).results.find((r) => r.song.songId === targetSong.songId)!;
  assert.ok(likedRes.personalAdjustment > 0);
  assert.ok(dislikedRes.personalAdjustment < 0);
  assert.equal(likedRes.song.difficulty, dislikedRes.song.difficulty);
});

// 5. Express Backend API Route Tests (Ephemeral Port)
test('Express Backend API: /api/health, /api/catalog/summary, /api/audio/analyze-wav, and validation errors', async () => {
  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.seedSongCount, INITIAL_SONG_CATALOG.length);

    const summaryRes = await fetch(`${base}/api/catalog/summary`);
    assert.equal(summaryRes.status, 200);
    const summaryJson = await summaryRes.json();
    assert.equal(summaryJson.eventCategories, 8);

    // WAV Analysis Endpoint with Multi-Harmonic Formant Audio
    const phrase = generateFormantNoisyPhrase(noteNameToHz('A3'), 22050, 1.8);
    const wavBytes = encodeMono16BitWav(phrase, 22050);
    const base64Wav = Buffer.from(wavBytes).toString('base64');

    const audioRes = await fetch(`${base}/api/audio/analyze-wav`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Wav,
        label: 'API Formant A3 Test',
        manualTonicSa: 'A3',
      }),
    });
    assert.equal(audioRes.status, 200);
    const audioJson = await audioRes.json();
    assert.ok(Math.abs(audioJson.analysis.medianHz - 220) < 5.0);

    // Invalid WAV payload returns 400
    const badAudioRes = await fetch(`${base}/api/audio/analyze-wav`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Wav: Buffer.from('not-a-wav').toString('base64') }),
    });
    assert.equal(badAudioRes.status, 400);

    // Short lyrics payload validation returns 400
    const badNlpRes = await fetch(`${base}/api/nlp/analyze-lyrics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lyrics: 'too short' }),
    });
    assert.equal(badNlpRes.status, 400);

    // iTunes lookup rejects missing query param with 400
    const badItunesRes = await fetch(`${base}/api/external/itunes`);
    assert.equal(badItunesRes.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

// 6. Enrichment Audit Integrity & Static Security Rules Helper Check (NOT emulator execution)
test('Enrichment Audit & Static Rules Check: 64-song audit coverage, verified hosts, and CEL list validators', () => {
  assert.equal(ENRICHMENT_AUDIT_ENTRIES.length, INITIAL_SONG_CATALOG.length);
  assert.equal(ENRICHMENT_AUDIT_SUMMARY.totalSongs, INITIAL_SONG_CATALOG.length);
  assert.equal(ENRICHMENT_AUDIT_SUMMARY.pitchMeasured, 0);

  const catalogIds = new Set(INITIAL_SONG_CATALOG.map((s) => s.songId));
  for (const entry of ENRICHMENT_AUDIT_ENTRIES) {
    assert.ok(catalogIds.has(entry.songId), `Unknown audit songId: ${entry.songId}`);
    if (entry.imageUrl) {
      const u = new URL(entry.imageUrl);
      assert.equal(u.protocol, 'https:');
      assert.ok(
        u.hostname.endsWith('.mzstatic.com') || /^i\d?\.ytimg\.com$/.test(u.hostname),
        `Unexpected artwork host: ${u.hostname}`
      );
    }
    if (entry.youtubeUrl) {
      assert.equal(entry.youtubeStatus, 'verified');
      assert.match(entry.youtubeUrl, /^https:\/\/www\.youtube\.com\/watch\?v=[a-zA-Z0-9_-]{11}$/);
    }
  }

  const artCount = INITIAL_SONG_CATALOG.filter((s) => Boolean(s.imageUrl)).length;
  const ytCount = INITIAL_SONG_CATALOG.filter((s) => s.youtubeVerificationStatus === 'verified' && Boolean(s.youtubeUrl)).length;
  const bpmCount = INITIAL_SONG_CATALOG.filter((s) => s.tempoBpm != null && s.fieldOrigins?.tempoBpm === 'measured').length;
  assert.equal(artCount, ENRICHMENT_AUDIT_SUMMARY.artworkFound);
  assert.equal(ytCount, ENRICHMENT_AUDIT_SUMMARY.youtubeVerified);
  assert.equal(bpmCount, ENRICHMENT_AUDIT_SUMMARY.bpmMeasured);

  // Static text verification of firestore.rules (does NOT substitute for Firebase Emulator execution)
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');
  assert.equal(rulesText.includes('isBoundedStringList('), false, 'Legacy single-element helper must be replaced');
  assert.ok(rulesText.includes('function isBoundedStringList12('));
  assert.ok(rulesText.includes('function isBoundedStringList16('));
  assert.ok(rulesText.includes('function isBoundedStringList25('));
  assert.ok(rulesText.includes('function isBoundedIdList200('));
});

test('Phase 2 & 3: Expanded 250-song catalogue integrity and external API provider registry', async () => {
  assert.equal(INITIAL_SONG_CATALOG.length, 64, 'Original 64 seed songs must remain untouched');
  assert.equal(FULL_SONG_CATALOG.length, INITIAL_SONG_CATALOG.length + EXPANDED_CATALOG_SONGS.length);
  assert.ok(FULL_SONG_CATALOG.length >= 250, 'Expanded catalogue should reach at least 250 songs');

  const ids = new Set<string>();
  for (const s of FULL_SONG_CATALOG) {
    assert.equal(ids.has(s.songId), false, `Duplicate songId: ${s.songId}`);
    ids.add(s.songId);
    if (s.imageUrl) {
      const u = new URL(s.imageUrl);
      assert.equal(u.protocol, 'https:');
    }
  }
  for (const s of EXPANDED_CATALOG_SONGS) {
    assert.equal(s.verificationStatus, 'unverified', `Imported song ${s.songId} must not be auto-verified`);
    assert.equal(s.youtubeUrl, null, 'Imported song must not invent YouTube URLs');
    assert.equal(s.pitchProfile, null, 'Imported song must not fabricate pitch profiles');
    assert.equal(s.tempoBpm, null, 'Imported song must not fabricate BPM');
  }

  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;
    const statusRes = await fetch(`${base}/api/external/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    const providerIds: string[] = statusJson.providers.map((p: { providerId: string }) => p.providerId);
    assert.ok(providerIds.includes('musicbrainz'));
    assert.ok(providerIds.includes('itunes'));
    assert.ok(providerIds.includes('coverartarchive'));
    assert.equal(providerIds.includes('jiosaavn'), false, 'JioSaavn must not be enabled in this release');
    assert.ok(statusJson.reservedProviderSlots.some((r: { id: string; enabled: boolean }) => r.id === 'jiosaavn' && r.enabled === false));

    const sumRes = await fetch(`${base}/api/catalog/summary`);
    assert.equal(sumRes.status, 200);
    const sumJson = await sumRes.json();
    assert.equal(sumJson.seedSongCount, 64);
    assert.equal(sumJson.totalCatalogSongCount, FULL_SONG_CATALOG.length);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 5 Recommendation Scenarios (250-song catalogue): male solo, female solo, duet, group, and missing metadata honesty', () => {
  const maleProfile: SingerVocalProfile = {
    displayName: 'Male Soloist',
    lowHz: 110,
    highHz: 330,
    preferredSa: 'C#3',
    preferredPitchClass: 'C#',
    pitchSource: 'manual_pitch_class',
    registerComfort: 'low',
    experienceLevel: 'intermediate',
  };
  const femaleProfile: SingerVocalProfile = {
    displayName: 'Female Soloist',
    lowHz: 196,
    highHz: 587,
    preferredSa: 'G4',
    preferredPitchClass: 'G',
    pitchSource: 'manual_pitch_class',
    registerComfort: 'high',
    experienceLevel: 'intermediate',
  };

  // Male solo scenario
  const male = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    subEventId: 'cc-solo',
    language: 'Kannada',
    singerCombination: 'solo_male',
    strictSingerCombination: true,
    usePitchCompatibility: true,
    singerProfile: maleProfile,
  });
  assert.ok(male.results.length > 0);
  assert.ok(male.results.every((r) => r.song.singerCombination === 'solo_male'));
  assert.ok(male.results[0].explanation.includes('%'));

  // Female solo scenario
  const female = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'wedding-celebration',
    subEventId: 'wc-sangeet',
    language: 'Hindi',
    singerCombination: 'solo_female',
    strictSingerCombination: true,
    strictLanguage: false,
    usePitchCompatibility: true,
    singerProfile: femaleProfile,
  });
  assert.ok(female.results.length > 0);
  assert.ok(female.results.every((r) => r.song.singerCombination === 'solo_female'));

  // Mixed duet scenario
  const duet = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'stage-concert',
    singerCombination: 'duet_mixed',
    strictSingerCombination: true,
  });
  assert.ok(duet.results.length > 0);
  assert.ok(duet.results.every((r) => r.song.singerCombination === 'duet_mixed'));

  // Legacy group scenario (preserved in dataset and engine)
  const group = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'national-patriotic',
    performanceFormat: 'group',
  });
  assert.ok(group.results.length > 0);
  assert.ok(group.results.some((r) => r.song.singerCombination === 'group'));

  // Missing metadata must NOT artificially boost ranking over complete curated records
  const missingCheck = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    language: 'Kannada',
    strictLanguage: true,
    usePitchCompatibility: true,
    singerProfile: maleProfile,
  });
  const topSeed = missingCheck.results.find((r) => r.song.verificationStatus === 'partially_verified');
  const firstImported = missingCheck.results.find((r) => r.song.songId.includes('_it_'));
  assert.ok(topSeed && firstImported);
  assert.ok(
    topSeed.rankingScore >= firstImported.rankingScore,
    `Expected curated song (${topSeed.rankingScore}) to rank >= sparse imported song (${firstImported.rankingScore})`
  );
  assert.ok(firstImported.dataCoveragePct < 100, 'Sparse imported song must report incomplete coverage');
  assert.ok(firstImported.missingDimensions.includes('Song Pitch Profile'));
});

function encodeStereo16BitWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const numFrames = Math.min(left.length, right.length);
  const numBytes = numFrames * 4;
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
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numBytes, true);
  for (let i = 0; i < numFrames; i++) {
    view.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), true);
    view.setInt16(44 + i * 4 + 2, Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), true);
  }
  return new Uint8Array(buf);
}

test('Phase 8: Female Hindi devotional, detected pitch class, and unavailable pitch profile edge cases', () => {
  // Female solo Hindi devotional
  const devFemale = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'devotional-spiritual',
    language: 'Hindi',
    strictLanguage: false,
    singerCombination: 'solo_female',
    strictSingerCombination: true,
  });
  assert.ok(devFemale.results.length > 0, 'Expected female solo Hindi devotional candidates');
  assert.ok(devFemale.results.every((r) => r.song.singerCombination === 'solo_female'));

  // Singer with detected pitch class (octave-free C..B preference)
  const detectedProfile: SingerVocalProfile = {
    displayName: 'Detected G Singer',
    lowHz: 130.81,
    highHz: 392,
    preferredSa: 'G3',
    preferredPitchClass: 'G',
    pitchSource: 'microphone',
    registerComfort: 'mid',
    experienceLevel: 'intermediate',
  };
  const pitchFiltered = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    usePitchCompatibility: true,
    singerProfile: detectedProfile,
  });
  assert.ok(pitchFiltered.results.length > 0);
  // Every unmeasured song must keep pitchScore honest (null) rather than fabricated
  const unmeasuredRow = pitchFiltered.results.find((r) => r.song.pitchProfile === null);
  assert.ok(unmeasuredRow, 'Expected unmeasured song in catalogue');
  assert.ok(
    unmeasuredRow.missingDimensions.includes('Song Pitch Profile'),
    'Unmeasured song must declare missing Song Pitch Profile'
  );

  // Singer with unavailable pitch profile
  const noPitchResult = recommendSongs(FULL_SONG_CATALOG, {
    ...DEFAULT_RECOMMENDATION_QUERY,
    eventId: 'college-cultural',
    usePitchCompatibility: true,
    singerProfile: null,
  });
  assert.ok(noPitchResult.results.length > 0);
  assert.ok(
    noPitchResult.results.every((r) => Number.isFinite(r.rankingScore) && r.compatibilityScore >= 0 && r.compatibilityScore <= 100),
    'Ranking scores must remain bounded and finite without a singer profile'
  );
});

test('Phase 8: Stereo WAV decoding and heuristic vocal-band focus DSP pre-filter', () => {
  const sr = 22050;
  const len = sr; // 1 second
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const centerVocal = 0.5 * Math.sin(2 * Math.PI * 261.63 * t); // C4 centered
    const sideInstrument = 0.35 * Math.sin(2 * Math.PI * 60 * t); // panned low bass
    left[i] = centerVocal + sideInstrument;
    right[i] = centerVocal - sideInstrument;
  }

  const stereoWav = encodeStereo16BitWav(left, right, sr);
  const decoded = decodeWavPcmWithChannels(stereoWav);
  assert.equal(decoded.channels, 2);
  assert.equal(decoded.sampleRate, sr);
  assert.ok(decoded.sideSamples !== null && decoded.sideSamples.length === len);

  const focused = applyVocalBandFocusFilter(decoded.samples, sr, decoded.sideSamples);
  assert.equal(focused.length, decoded.samples.length);
  for (let i = 0; i < focused.length; i += 250) {
    assert.ok(Number.isFinite(focused[i]), 'Filtered samples must be finite');
  }

  // Mono fallback without sideSamples must also stay finite and preserve length
  const monoFocused = applyVocalBandFocusFilter(decoded.samples, sr);
  assert.equal(monoFocused.length, decoded.samples.length);
  assert.ok(Number.isFinite(monoFocused[Math.floor(len / 2)]));

  // Also ensure 250-song catalogue count invariant remains intact
  assert.equal(FULL_SONG_CATALOG.length, 250);
  assert.equal(INITIAL_SONG_CATALOG.length, 64);
  assert.equal(EXPANDED_CATALOG_SONGS.length, 186);
});

test('Phase 8: Express health and YouTube search routes behave honestly when YOUTUBE_API_KEY is unset', async () => {
  const prevKey = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  const app = await createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.youtubeDataApiConfigured, false);
    assert.equal(health.mlSourceSeparationAvailable, false);

    const missingQRes = await fetch(`${base}/api/external/youtube-search`);
    assert.equal(missingQRes.status, 400);

    const ytRes = await fetch(`${base}/api/external/youtube-search?q=Mungaru+Male`);
    assert.equal(ytRes.status, 200);
    const ytData = (await ytRes.json()) as {
      configured: boolean;
      scrapingUsed: boolean;
      results: unknown[];
      manualAssist?: { searchQuery?: string };
    };
    assert.equal(ytData.configured, false);
    assert.equal(ytData.scrapingUsed, false);
    assert.deepEqual(ytData.results, []);
    assert.ok(ytData.manualAssist?.searchQuery?.includes('Mungaru Male'));
  } finally {
    if (prevKey !== undefined) process.env.YOUTUBE_API_KEY = prevKey;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
