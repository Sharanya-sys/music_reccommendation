/**
 * Reusable Automatic Song-Audio Pitch & Tempo Analysis Module.
 *
 * Reuses the existing PitchMatch DSP engines without replacing or modifying them:
 * - Vocal pitch tracking: `analyzePcmAudio` (pyin-hmm-v2.0 / yin-acf-v1.1)
 * - Tempo estimation: `estimateTempoBpmFromPcm` (onset-acf-v1.0)
 *
 * Key design choices:
 * - Measures BPM on the FULL mix (preserves percussion/rhythm).
 * - Measures vocal pitch profile on the vocal-focused or isolated vocal stem.
 * - Uses voiced-frame modal pitch-class histogram voting (never raw Hz averaging).
 * - Flags multi-singer/wide-span clips, DSP-fallback separation, and variable tempo
 *   honestly as `needs_review` instead of fabricating certainty.
 * - Always assigns `reviewStatus: 'pending'` so an Admin must approve before 'verified'.
 */

import {
  MIN_TEMPO_CONFIDENCE,
  PITCH_ALGORITHM_VERSION,
  PITCH_CLASSES,
  TEMPO_ALGORITHM_VERSION,
  analyzePcmAudio,
  estimateTempoBpmFromPcm,
  hzToMidi,
  hzToPitchClass,
} from './pitchAnalysis.ts';
import type {
  PitchClass,
  PitchContourPoint,
  SingerCombination,
  SongAnalysisStatus,
  SongMaster,
  SongPitchProfile,
  SongTempoStatus,
} from '../types/pitchmatch.ts';

export interface PitchClassDistributionResult {
  dominantPitchClass: PitchClass | null;
  pitchDistribution: Partial<Record<PitchClass, number>>;
  voicedCount: number;
}

/**
 * Computes octave-free 12-note pitch-class distribution (C..B) from voiced F0 frames
 * using modal histogram voting rather than raw Hz averaging.
 */
export function computePitchClassDistribution(
  contour: PitchContourPoint[]
): PitchClassDistributionResult {
  const counts: Record<PitchClass, number> = {
    C: 0,
    'C#': 0,
    D: 0,
    'D#': 0,
    E: 0,
    F: 0,
    'F#': 0,
    G: 0,
    'G#': 0,
    A: 0,
    'A#': 0,
    B: 0,
  };
  let voicedCount = 0;

  for (const pt of contour) {
    if (!pt.voiced || pt.f0Hz === null || !Number.isFinite(pt.f0Hz) || pt.f0Hz <= 0) {
      continue;
    }
    const pc = hzToPitchClass(pt.f0Hz);
    // Weight subtly by frame confidence (floor 0.25) so clear vocal frames dominate
    const weight = Math.max(0.25, Math.min(1, Number.isFinite(pt.confidence) ? pt.confidence : 0.5));
    counts[pc] += weight;
    voicedCount += 1;
  }

  if (voicedCount === 0) {
    return {
      dominantPitchClass: null,
      pitchDistribution: {},
      voicedCount: 0,
    };
  }

  const totalWeight = PITCH_CLASSES.reduce((sum, pc) => sum + counts[pc], 0);
  if (totalWeight <= 0) {
    return {
      dominantPitchClass: null,
      pitchDistribution: {},
      voicedCount: 0,
    };
  }

  let dominantPitchClass: PitchClass | null = null;
  let maxWeight = -1;
  const pitchDistribution: Partial<Record<PitchClass, number>> = {};

  for (const pc of PITCH_CLASSES) {
    const pct = Number(((counts[pc] / totalWeight) * 100).toFixed(1));
    if (pct > 0) {
      pitchDistribution[pc] = pct;
    }
    if (counts[pc] > maxWeight) {
      maxWeight = counts[pc];
      dominantPitchClass = pc;
    }
  }

  return {
    dominantPitchClass,
    pitchDistribution,
    voicedCount,
  };
}

export interface TempoStabilityResult {
  tempoBpm: number | null;
  tempoConfidence: number;
  tempoMethod: string;
  tempoStatus: SongTempoStatus;
  tempoCandidates?: {
    halfTimeBpm?: number | null;
    doubleTimeBpm?: number | null;
    windowBpms?: number[];
  };
  notes: string[];
}

/**
 * Estimates rhythmic BPM from the FULL mix using `estimateTempoBpmFromPcm`
 * plus overlapping window checks (when duration >= 15s) to detect tempo changes
 * and half/double-time ambiguity.
 */
export function analyzeTempoStability(
  fullMixSamples: Float32Array,
  sampleRate: number
): TempoStabilityResult {
  const notes: string[] = [];
  if (!fullMixSamples || fullMixSamples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoStatus: 'unmeasured',
      notes: ['No valid full-mix PCM audio available for tempo estimation.'],
    };
  }

  const fullResult = estimateTempoBpmFromPcm(fullMixSamples, sampleRate);
  const durationSec = fullMixSamples.length / sampleRate;

  if (fullResult.tempoBpm === null || fullResult.tempoConfidence < MIN_TEMPO_CONFIDENCE) {
    if (fullResult.tempoWarnings.length > 0) {
      notes.push(...fullResult.tempoWarnings.slice(0, 2));
    }
    return {
      tempoBpm: null,
      tempoConfidence: fullResult.tempoConfidence,
      tempoMethod: fullResult.tempoMethod || TEMPO_ALGORITHM_VERSION,
      tempoStatus: durationSec < 3 ? 'unmeasured' : 'low_confidence',
      notes: notes.length > 0 ? notes : ['No confident rhythmic pulse detected (left as unmeasured).'],
    };
  }

  const windowBpms: number[] = [];
  if (durationSec >= 15) {
    const windowLen = Math.floor(Math.min(12 * sampleRate, fullMixSamples.length * 0.45));
    const maxStart = fullMixSamples.length - windowLen;
    const starts = [0, Math.floor(maxStart / 2), maxStart];
    for (const s of starts) {
      const slice = fullMixSamples.subarray(s, s + windowLen);
      const wr = estimateTempoBpmFromPcm(slice, sampleRate);
      if (wr.tempoBpm !== null && wr.tempoConfidence >= MIN_TEMPO_CONFIDENCE) {
        windowBpms.push(Math.round(wr.tempoBpm));
      }
    }
  }

  const roundedBpm = Math.round(fullResult.tempoBpm);
  let tempoStatus: SongTempoStatus = 'measured';
  if (windowBpms.length >= 2) {
    const minW = Math.min(...windowBpms);
    const maxW = Math.max(...windowBpms);
    if (maxW - minW > 12) {
      tempoStatus = 'variable_tempo';
      notes.push(
        `Tempo varied across song windows (${windowBpms.join(', ')} BPM; spread ${maxW - minW} BPM).`
      );
    }
  }

  const candidates: NonNullable<TempoStabilityResult['tempoCandidates']> = {};
  if (windowBpms.length > 0) {
    candidates.windowBpms = windowBpms;
  }
  if (fullResult.tempoConfidence < 0.65 || tempoStatus === 'variable_tempo') {
    const half = Math.round(roundedBpm / 2);
    const dbl = Math.round(roundedBpm * 2);
    if (half >= 40) candidates.halfTimeBpm = half;
    if (dbl <= 240) candidates.doubleTimeBpm = dbl;
    if (candidates.halfTimeBpm || candidates.doubleTimeBpm) {
      notes.push(
        `Moderate tempo confidence (${Math.round(fullResult.tempoConfidence * 100)}%); check half/double-time candidates.`
      );
    }
  }

  if (fullResult.tempoWarnings.length > 0) {
    notes.push(...fullResult.tempoWarnings.slice(0, 1));
  }

  return {
    tempoBpm: roundedBpm,
    tempoConfidence: fullResult.tempoConfidence,
    tempoMethod: fullResult.tempoMethod || TEMPO_ALGORITHM_VERSION,
    tempoStatus,
    ...(Object.keys(candidates).length > 0 ? { tempoCandidates: candidates } : {}),
    notes,
  };
}

export interface AnalyzeSongPcmInput {
  fullMixSamples: Float32Array;
  vocalSamples: Float32Array;
  sampleRate: number;
  label: string;
  songId?: string;
  singerCombination?: SingerCombination | string | null;
  audioSource: string;
  audioFingerprint: string;
  vocalSeparationModel: string;
  mlVocalSeparationUsed: boolean;
  isolatedVocal: boolean;
  method?: 'pyin' | 'yin';
  manualTonicSa?: string | null;
}

export interface AnalyzeSongPcmOutput {
  pitchProfile: SongPitchProfile | null;
  status: SongAnalysisStatus;
  error: string | null;
  notes: string[];
  durationSec: number;
  octaveJumpCount: number;
  voicedFrameCount: number;
  totalFrameCount: number;
  pitchAlgorithm: string;
  tempoAlgorithm: string;
}

const MULTI_SINGER_COMBINATIONS = new Set([
  'duet',
  'group',
  'choir',
  'ensemble',
  'mixed_group',
  'male_female_duet',
  'call_and_response',
]);

/**
 * Runs complete song analysis by separating concerns:
 * - Full-mix samples -> BPM / tempo stability (`onset-acf-v1.0`)
 * - Vocal-stem samples -> Vocal pitch profile (`pyin-hmm-v2.0` or `yin-acf-v1.1`)
 */
export function analyzeSongPcmPair(input: AnalyzeSongPcmInput): AnalyzeSongPcmOutput {
  const {
    fullMixSamples,
    vocalSamples,
    sampleRate,
    label,
    singerCombination,
    audioSource,
    audioFingerprint,
    vocalSeparationModel,
    mlVocalSeparationUsed,
    isolatedVocal,
    method = 'pyin',
    manualTonicSa = null,
  } = input;

  const durationSec =
    sampleRate > 0 ? Number((fullMixSamples.length / sampleRate).toFixed(2)) : 0;

  if (!vocalSamples || vocalSamples.length < Math.max(1024, Math.floor(sampleRate * 0.5))) {
    return {
      pitchProfile: null,
      status: 'failed',
      error: 'Audio clip is too short for reliable vocal pitch analysis (minimum 0.5s).',
      notes: ['Upload at least 3 seconds of solo vocal or song audio for reliable results.'],
      durationSec,
      octaveJumpCount: 0,
      voicedFrameCount: 0,
      totalFrameCount: 0,
      pitchAlgorithm: PITCH_ALGORITHM_VERSION,
      tempoAlgorithm: TEMPO_ALGORITHM_VERSION,
    };
  }

  // 1. Measure BPM strictly from full mix (preserves drums & rhythm)
  const tempo = analyzeTempoStability(fullMixSamples, sampleRate);

  // 2. Measure vocal pitch strictly from isolated/vocal-focused stem
  let pitchResult;
  try {
    pitchResult = analyzePcmAudio(vocalSamples, sampleRate, {
      label: label.slice(0, 140),
      sourceType: 'uploaded_audio',
      manualTonicSa,
      method,
      mode: isolatedVocal ? 'vocal' : 'song',
    });
  } catch (err) {
    return {
      pitchProfile: null,
      status: 'failed',
      error:
        err instanceof Error
          ? err.message
          : 'Recording appears silent, too quiet, or unsuitable for pitch analysis.',
      notes: [...tempo.notes],
      durationSec,
      octaveJumpCount: 0,
      voicedFrameCount: 0,
      totalFrameCount: 0,
      pitchAlgorithm: PITCH_ALGORITHM_VERSION,
      tempoAlgorithm: tempo.tempoMethod,
    };
  }

  const voicedFrameCount = pitchResult.diagnostics?.voicedFrameCount ?? 0;
  const totalFrameCount = pitchResult.diagnostics?.totalFrameCount ?? pitchResult.contour.length;
  const notes: string[] = [];

  // Fail honestly when there are virtually no voiced vocal frames or invalid Hz bounds
  if (
    voicedFrameCount < 3 ||
    !Number.isFinite(pitchResult.minHz) ||
    !Number.isFinite(pitchResult.maxHz) ||
    !Number.isFinite(pitchResult.medianHz) ||
    pitchResult.minHz <= 0 ||
    pitchResult.maxHz < pitchResult.minHz ||
    pitchResult.maxHz > 2500
  ) {
    return {
      pitchProfile: null,
      status: 'failed',
      error:
        'Insufficient reliable voiced vocal frames detected (audio may be silent, purely instrumental, or heavily noisy).',
      notes: [...tempo.notes],
      durationSec,
      octaveJumpCount: pitchResult.octaveJumpCount,
      voicedFrameCount,
      totalFrameCount,
      pitchAlgorithm: pitchResult.algorithmVersion,
      tempoAlgorithm: tempo.tempoMethod,
    };
  }

  const dist = computePitchClassDistribution(pitchResult.contour);
  const spanSemitones = hzToMidi(pitchResult.maxHz) - hzToMidi(pitchResult.minHz);
  const normalizedCombo = (singerCombination ?? '').toString().trim().toLowerCase();
  const isEnsembleRecord = MULTI_SINGER_COMBINATIONS.has(normalizedCombo);
  const octaveJumpRatio = voicedFrameCount > 0 ? pitchResult.octaveJumpCount / voicedFrameCount : 0;

  let multiSingerFlag = false;
  if (isEnsembleRecord) {
    multiSingerFlag = true;
    notes.push(
      `Catalogue marks this song as "${singerCombination}"; mixed voices/harmonies may widen detected pitch range.`
    );
  } else if (spanSemitones > 22 && octaveJumpRatio > 0.08) {
    multiSingerFlag = true;
    notes.push(
      `Wide pitch span (${Math.round(spanSemitones)} semitones) with frequent octave jumps (${pitchResult.octaveJumpCount}); check for duet, harmony, or accompaniment bleed.`
    );
  }

  if (!isolatedVocal && !mlVocalSeparationUsed) {
    notes.push(
      `Vocal separation model "${vocalSeparationModel}" is a DSP mid-channel + bandpass filter (ML Demucs/Spleeter unavailable in this runtime); please review before approving.`
    );
  }

  if (pitchResult.suitabilityWarnings && pitchResult.suitabilityWarnings.length > 0) {
    notes.push(...pitchResult.suitabilityWarnings.slice(0, 2));
  }
  if (tempo.notes.length > 0) {
    notes.push(...tempo.notes.slice(0, 2));
  }

  let status: SongAnalysisStatus = 'completed';
  if (
    multiSingerFlag ||
    (!isolatedVocal && !mlVocalSeparationUsed) ||
    pitchResult.confidence < 0.65 ||
    pitchResult.suitabilityStatus === 'caution' ||
    pitchResult.suitabilityStatus === 'unsuitable' ||
    tempo.tempoStatus === 'variable_tempo' ||
    pitchResult.voicedRatio < 0.25
  ) {
    status = 'needs_review';
  }

  const provenanceParts = [
    `audio:${audioSource}`,
    `${pitchResult.sampleRate}Hz`,
    `${durationSec}s`,
    `voiced:${Math.round(pitchResult.voicedRatio * 100)}%`,
    `sep:${vocalSeparationModel}`,
  ];

  const pitchProfile: SongPitchProfile = {
    minHz: Math.round(pitchResult.minHz * 10) / 10,
    maxHz: Math.round(pitchResult.maxHz * 10) / 10,
    medianHz: Math.round(pitchResult.medianHz * 10) / 10,
    tonicSa: pitchResult.tonicSa,
    swaraSummary: pitchResult.swaraStats.slice(0, 6).map((s) => `${s.swara} (${s.sharePct}%)`),
    pitchStabilityCents: pitchResult.pitchStabilityCents,
    confidence: pitchResult.confidence,
    algorithmVersion: pitchResult.algorithmVersion,
    sourceType: 'uploaded_audio',
    recordedAt: pitchResult.createdAt,
    reviewStatus: 'pending', // ALWAYS require explicit admin approval before marking verified
    reviewedBy: null,
    reviewedAt: null,
    sourceLabel: label.slice(0, 120),
    suitabilityStatus: pitchResult.suitabilityStatus ?? 'caution',
    voicedRatio: pitchResult.voicedRatio,
    audioProvenance: provenanceParts.join(' · '),
    dominantPitchClass: dist.dominantPitchClass,
    lowestNote: pitchResult.minNote,
    highestNote: pitchResult.maxNote,
    pitchDistribution: dist.pitchDistribution,
    analysisStatus: status,
    audioSource: audioSource.slice(0, 120),
    audioFingerprint: audioFingerprint.slice(0, 64),
    vocalSeparationModel: vocalSeparationModel.slice(0, 80),
    mlVocalSeparationUsed,
    tempoStatus: tempo.tempoStatus,
    ...(tempo.tempoBpm !== null
      ? {
          tempoBpm: tempo.tempoBpm,
          tempoConfidence: tempo.tempoConfidence,
          tempoMethod: tempo.tempoMethod,
        }
      : {
          tempoBpm: null,
          tempoConfidence: tempo.tempoConfidence,
          tempoMethod: tempo.tempoMethod,
        }),
    ...(tempo.tempoCandidates ? { tempoCandidates: tempo.tempoCandidates } : {}),
    multiSingerFlag,
    ...(notes.length > 0 ? { analysisNotes: notes.slice(0, 6).map((n) => n.slice(0, 220)) } : {}),
    analysisError: null,
  };

  return {
    pitchProfile,
    status,
    error: null,
    notes,
    durationSec,
    octaveJumpCount: pitchResult.octaveJumpCount,
    voicedFrameCount,
    totalFrameCount,
    pitchAlgorithm: pitchResult.algorithmVersion,
    tempoAlgorithm: tempo.tempoMethod,
  };
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '') // strip extension
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface FilenameMatchResult {
  songId: string;
  songName: string;
  confidence: number;
  reason: 'exact_id' | 'exact_title' | 'title_substring' | 'token_overlap';
}

/**
 * Matches an uploaded audio filename to a catalogue song by exact songId first,
 * then normalized title equality / containment / token overlap.
 */
export function matchAudioFilenameToSong(
  fileName: string,
  songs: ReadonlyArray<Pick<SongMaster, 'songId' | 'songName' | 'artist'>>
): FilenameMatchResult | null {
  const normFile = normalizeForMatch(fileName);
  if (!normFile) return null;

  const baseRaw = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').trim().toLowerCase();

  // 1. Exact songId match (e.g., "song-001.mp3" or "PM_001_title.wav")
  for (const s of songs) {
    const idLower = s.songId.trim().toLowerCase();
    if (!idLower) continue;
    if (baseRaw === idLower || baseRaw.startsWith(`${idLower}_`) || baseRaw.startsWith(`${idLower}-`)) {
      return { songId: s.songId, songName: s.songName, confidence: 1.0, reason: 'exact_id' };
    }
  }

  // 2. Exact normalized title match
  for (const s of songs) {
    const normTitle = normalizeForMatch(s.songName);
    if (normTitle && normFile === normTitle) {
      return { songId: s.songId, songName: s.songName, confidence: 0.96, reason: 'exact_title' };
    }
  }

  // 3. Longest title substring match (minimum 4 chars)
  let bestSub: FilenameMatchResult | null = null;
  let bestSubLen = 0;
  for (const s of songs) {
    const normTitle = normalizeForMatch(s.songName);
    if (normTitle.length >= 4 && (normFile.includes(normTitle) || normTitle.includes(normFile))) {
      const len = Math.min(normTitle.length, normFile.length);
      if (len > bestSubLen) {
        bestSubLen = len;
        bestSub = {
          songId: s.songId,
          songName: s.songName,
          confidence: Number(
            Math.min(0.9, 0.65 + (len / Math.max(normTitle.length, normFile.length)) * 0.25).toFixed(2)
          ),
          reason: 'title_substring',
        };
      }
    }
  }
  if (bestSub) return bestSub;

  // 4. Token overlap fallback
  const fileTokens = new Set(normFile.split(' ').filter((t) => t.length >= 2));
  if (fileTokens.size === 0) return null;

  let bestOverlap: FilenameMatchResult | null = null;
  let bestScore = 0;
  for (const s of songs) {
    const titleTokens = normalizeForMatch(s.songName)
      .split(' ')
      .filter((t) => t.length >= 2);
    if (titleTokens.length === 0) continue;
    let hits = 0;
    for (const t of titleTokens) {
      if (fileTokens.has(t)) hits += 1;
    }
    const score = hits / titleTokens.length;
    if (hits >= 1 && score >= 0.6 && score > bestScore) {
      bestScore = score;
      bestOverlap = {
        songId: s.songId,
        songName: s.songName,
        confidence: Number(Math.min(0.75, score * 0.72).toFixed(2)),
        reason: 'token_overlap',
      };
    }
  }

  return bestOverlap;
}
