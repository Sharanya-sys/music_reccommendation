import type {
  PitchAnalysisResult,
  PitchClass,
  PitchContourPoint,
  PitchDiagnostics,
  SingerVocalProfile,
  SongMaster,
  SongSingerCompatibility,
  SwaraStat,
} from '../types/pitchmatch';

export const PITCH_ALGORITHM_VERSION = 'pyin-hmm-v2.0';
export const YIN_ALGORITHM_VERSION = 'yin-acf-v1.1';
export const TEMPO_ALGORITHM_VERSION = 'onset-acf-v1.0';
export const MIN_TEMPO_CONFIDENCE = 0.45;

export const PITCH_CLASSES: readonly PitchClass[] = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export interface AlgorithmComparisonRow {
  algorithm: string;
  runtimeFit: string;
  soloVoice: string;
  accompaniment: string;
  cpuOnlySpeed: string;
  statusInApp: string;
}

export const PITCH_ALGORITHM_COMPARISON: readonly AlgorithmComparisonRow[] = [
  {
    algorithm: 'pYIN (HMM-smoothed, implemented)',
    runtimeFit: 'Pure TypeScript in browser & Node.js — zero Python/GPU dependency',
    soloVoice: 'Strong on clean solo voice with octave-jump suppression via Viterbi',
    accompaniment: 'Moderate-to-weak on dense mixes (warns when spectral flatness/noise rises)',
    cpuOnlySpeed: 'Fast (real-time on standard laptop/mobile CPU)',
    statusInApp: 'Default active engine (pyin-hmm-v2.0)',
  },
  {
    algorithm: 'YIN (single-threshold ACF)',
    runtimeFit: 'Pure TypeScript in browser & Node.js',
    soloVoice: 'Good on steady tones; more sensitive to threshold & octave slips',
    accompaniment: 'Weak on polyphonic accompaniment',
    cpuOnlySpeed: 'Very fast',
    statusInApp: 'Available as baseline comparison (yin-acf-v1.1)',
  },
  {
    algorithm: 'CREPE / TorchCrepe',
    runtimeFit: 'Requires PyTorch/TensorFlow CNN weights (~80MB) or Python sidecar',
    soloVoice: 'Very strong on solo singing & expressive vibrato',
    accompaniment: 'Good on moderate accompaniment; still benefits from vocal separation',
    cpuOnlySpeed: 'Slow on CPU-only (especially full model); impractical inside serverless Node',
    statusInApp: 'Not integrated (no Python/ML runtime in this environment)',
  },
  {
    algorithm: 'RMVPE',
    runtimeFit: 'Requires PyTorch deep U-Net/BiGRU weights & GPU for low latency',
    soloVoice: 'State-of-the-art on clean singing',
    accompaniment: 'Strongest on polyphonic mixes without separate stem isolation',
    cpuOnlySpeed: 'Slow on CPU-only; requires dedicated GPU/Python inference service',
    statusInApp: 'Not integrated (requires external Python/GPU microservice)',
  },
];

export const CHROMATIC_SWARAS: ReadonlyArray<{ semitone: number; swara: string; label: string }> = [
  { semitone: 0, swara: 'S', label: 'Shadja (S)' },
  { semitone: 1, swara: 'r', label: 'Komal Rishabh (r)' },
  { semitone: 2, swara: 'R', label: 'Shuddha Rishabh (R)' },
  { semitone: 3, swara: 'g', label: 'Komal Gandhar (g)' },
  { semitone: 4, swara: 'G', label: 'Shuddha Gandhar (G)' },
  { semitone: 5, swara: 'm', label: 'Shuddha Madhyam (m)' },
  { semitone: 6, swara: 'M', label: 'Tivra Madhyam (M)' },
  { semitone: 7, swara: 'P', label: 'Pancham (P)' },
  { semitone: 8, swara: 'd', label: 'Komal Dhaivat (d)' },
  { semitone: 9, swara: 'D', label: 'Shuddha Dhaivat (D)' },
  { semitone: 10, swara: 'n', label: 'Komal Nishad (n)' },
  { semitone: 11, swara: 'N', label: 'Shuddha Nishad (N)' },
];

export const TONIC_OPTIONS: ReadonlyArray<{ note: string; pitchClass: PitchClass; hz: number }> = [
  { note: 'C3', pitchClass: 'C', hz: 130.81 },
  { note: 'C#3', pitchClass: 'C#', hz: 138.59 },
  { note: 'D3', pitchClass: 'D', hz: 146.83 },
  { note: 'D#3', pitchClass: 'D#', hz: 155.56 },
  { note: 'E3', pitchClass: 'E', hz: 164.81 },
  { note: 'F3', pitchClass: 'F', hz: 174.61 },
  { note: 'F#3', pitchClass: 'F#', hz: 185.0 },
  { note: 'G3', pitchClass: 'G', hz: 196.0 },
  { note: 'G#3', pitchClass: 'G#', hz: 207.65 },
  { note: 'A3', pitchClass: 'A', hz: 220.0 },
  { note: 'A#3', pitchClass: 'A#', hz: 233.08 },
  { note: 'B3', pitchClass: 'B', hz: 246.94 },
  { note: 'C4', pitchClass: 'C', hz: 261.63 },
  { note: 'C#4', pitchClass: 'C#', hz: 277.18 },
  { note: 'D4', pitchClass: 'D', hz: 293.66 },
  { note: 'D#4', pitchClass: 'D#', hz: 311.13 },
  { note: 'E4', pitchClass: 'E', hz: 329.63 },
  { note: 'F4', pitchClass: 'F', hz: 349.23 },
  { note: 'F#4', pitchClass: 'F#', hz: 369.99 },
  { note: 'G4', pitchClass: 'G', hz: 392.0 },
  { note: 'G#4', pitchClass: 'G#', hz: 415.3 },
  { note: 'A4', pitchClass: 'A', hz: 440.0 },
];

export function hzToMidi(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function hzToPitchClass(hz: number): PitchClass {
  if (!Number.isFinite(hz) || hz <= 0) return 'C';
  const midi = Math.round(hzToMidi(hz));
  return PITCH_CLASSES[((midi % 12) + 12) % 12];
}

export function hzToNoteName(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return 'N/A';
  const midi = Math.round(hzToMidi(hz));
  const note = PITCH_CLASSES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

export function extractPitchClassFromNote(note: string | null | undefined): PitchClass | null {
  if (!note || typeof note !== 'string') return null;
  const trimmed = note.trim().toUpperCase();
  const match = /^([A-G])(#|B)?(?:-?\d|\s|$|M|MAJOR|MINOR)/.exec(trimmed);
  if (!match) return null;
  const letter = match[1];
  const acc = match[2] ?? '';
  const flatMap: Record<string, PitchClass> = {
    DB: 'C#',
    EB: 'D#',
    FB: 'E',
    GB: 'F#',
    AB: 'G#',
    BB: 'A#',
    CB: 'B',
  };
  const candidate =
    acc === 'B'
      ? (flatMap[`${letter}B`] ?? (letter as PitchClass))
      : (`${letter}${acc}` as PitchClass);
  return (PITCH_CLASSES as readonly string[]).includes(candidate) ? candidate : null;
}

export function pitchClassToSemitone(pc: PitchClass): number {
  return PITCH_CLASSES.indexOf(pc);
}

export function pitchClassDistanceSemitones(a: PitchClass, b: PitchClass): number {
  const diff = Math.abs(pitchClassToSemitone(a) - pitchClassToSemitone(b));
  return Math.min(diff, 12 - diff);
}

export function noteNameToHz(note: string): number {
  const found = TONIC_OPTIONS.find((o) => o.note.toUpperCase() === note.trim().toUpperCase());
  if (found) return found.hz;
  const match = /^([A-Ga-g])(#|b)?(\d)$/.exec(note.trim());
  if (!match) {
    const pc = extractPitchClassFromNote(note);
    if (pc) {
      const opt = TONIC_OPTIONS.find((o) => o.pitchClass === pc && o.note.endsWith('4'))
        ?? TONIC_OPTIONS.find((o) => o.pitchClass === pc);
      return opt ? opt.hz : 261.63;
    }
    return 261.63;
  }
  const letterMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = letterMap[match[1].toUpperCase()] ?? 0;
  if (match[2] === '#') semitone += 1;
  if (match[2] === 'b') semitone -= 1;
  const octave = Number(match[3]);
  const midi = (octave + 1) * 12 + semitone;
  return midiToHz(midi);
}

export function mapHzToChromaticSwara(
  hz: number,
  tonicHz: number
): { swara: string; label: string; centsFromSa: number } {
  const semitoneDiff = 12 * Math.log2(hz / tonicHz);
  const roundedSemitone = Math.round(semitoneDiff);
  const idx = ((roundedSemitone % 12) + 12) % 12;
  const entry = CHROMATIC_SWARAS[idx];
  const centsFromSa = Math.round(semitoneDiff * 100);
  return {
    swara: entry.swara,
    label: entry.label,
    centsFromSa,
  };
}

/**
 * Removes DC offset and applies a 4th-order Butterworth high-pass filter (~70 Hz)
 * to suppress laptop microphone DC bias, 50/60 Hz mains hum, fan rumble, and plosives
 * before F0 estimation while preserving adult vocal fundamentals down to ~80 Hz.
 */
export function preprocessVocalPcm(samples: Float32Array, sampleRate: number): Float32Array {
  const n = samples.length;
  if (n === 0 || sampleRate < 1000) return samples;

  // 1. DC offset removal
  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = samples[i] - mean;

  // 2. Two cascaded biquad stages forming a 4th-order Butterworth HPF at 70 Hz
  const fc = Math.min(70, sampleRate * 0.08);
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const qValues = [0.5411961, 1.306563];

  for (const q of qValues) {
    const alpha = sinw0 / (2 * q);
    const a0 = 1 + alpha;
    const b0 = ((1 + cosw0) / 2) / a0;
    const b1 = (-(1 + cosw0)) / a0;
    const b2 = ((1 + cosw0) / 2) / a0;
    const a1 = (-2 * cosw0) / a0;
    const a2 = (1 - alpha) / a0;

    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < n; i++) {
      const x0 = out[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
  }
  return out;
}

/**
 * Estimates a safe adaptive RMS noise floor gate from quiet frames in the recording.
 * Clamped to [0.008, 0.032] so quiet solo vocals remain detectable while room hum is gated.
 */
function computeAdaptiveNoiseFloor(
  samples: Float32Array,
  frameSize: number,
  hopSize: number
): { noiseFloorRms: number; gateRms: number } {
  const rmsList: number[] = [];
  for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
    let e = 0;
    for (let j = 0; j < frameSize; j++) {
      const v = samples[start + j];
      e += v * v;
    }
    rmsList.push(Math.sqrt(e / frameSize));
  }
  if (rmsList.length < 8) {
    return { noiseFloorRms: 0.004, gateRms: 0.008 };
  }
  rmsList.sort((a, b) => a - b);
  const p10 = percentile(rmsList, 0.1);
  const p85 = percentile(rmsList, 0.85);
  // Only raise gate above default if the recording actually has elevated quiet-frame energy
  // relative to quiet silence AND well below the active vocal level (SNR headroom).
  const candidateGate = p10 < p85 * 0.45 ? p10 * 1.8 : 0.008;
  const gateRms = Number(Math.max(0.008, Math.min(0.032, candidateGate)).toFixed(5));
  return { noiseFloorRms: Number(p10.toFixed(5)), gateRms };
}

/**
 * Shared YIN CMND computation (cumulative mean normalized difference function).
 */
function computeYinCmnd(
  frame: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number,
  minRms = 0.008
): { cmnd: Float32Array; minTau: number; maxTau: number; rms: number } {
  const n = frame.length;
  let energySum = 0;
  for (let i = 0; i < n; i++) {
    energySum += frame[i] * frame[i];
  }
  const rms = Math.sqrt(energySum / n);
  const maxTau = Math.min(Math.floor(n / 2), Math.floor(sampleRate / minHz));
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  if (rms < minRms || maxTau <= minTau + 2) {
    return { cmnd: new Float32Array(0), minTau, maxTau, rms };
  }

  const diff = new Float32Array(maxTau + 1);
  const limit = n - maxTau;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < limit; j++) {
      const delta = frame[j] - frame[j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }
  return { cmnd, minTau, maxTau, rms };
}

function parabolicInterpolate(cmnd: Float32Array, tau: number, maxTau: number): number {
  if (tau <= 1 || tau >= maxTau) return tau;
  const s0 = cmnd[tau - 1];
  const s1 = cmnd[tau];
  const s2 = cmnd[tau + 1];
  const denom = 2 * (2 * s1 - s2 - s0);
  if (Math.abs(denom) <= 1e-9) return tau;
  const delta = Math.max(-0.5, Math.min(0.5, (s2 - s0) / denom));
  return tau + delta;
}

/**
 * Single-threshold YIN F0 estimator (kept as baseline method yin-acf-v1.1).
 */
export function estimatePitchYIN(
  frame: Float32Array,
  sampleRate: number,
  minHz = 65,
  maxHz = 1050,
  yinThreshold = 0.18,
  minRms = 0.008
): { f0Hz: number | null; confidence: number; rms: number } {
  const { cmnd, minTau, maxTau, rms } = computeYinCmnd(frame, sampleRate, minHz, maxHz, minRms);
  if (cmnd.length === 0) return { f0Hz: null, confidence: 0, rms };

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmnd[tau] < yinThreshold) {
      while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) {
    let bestTau = minTau;
    let bestVal = cmnd[minTau];
    for (let tau = minTau + 1; tau <= maxTau; tau++) {
      if (cmnd[tau] < bestVal) {
        bestVal = cmnd[tau];
        bestTau = tau;
      }
    }
    if (bestVal > 0.36) {
      return { f0Hz: null, confidence: Math.max(0, 1 - bestVal), rms };
    }
    tauEstimate = bestTau;
  }

  const betterTau = parabolicInterpolate(cmnd, tauEstimate, maxTau);
  const f0Hz = sampleRate / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmnd[tauEstimate]));
  if (f0Hz < minHz || f0Hz > maxHz) {
    return { f0Hz: null, confidence: 0, rms };
  }
  return { f0Hz, confidence, rms };
}

interface PitchCandidate {
  f0Hz: number;
  prob: number;
  confidence: number;
}

// Discretized Beta(2, 18)-inspired threshold prior weights (Mauch & Dixon pYIN formulation)
const PYIN_THRESHOLDS: ReadonlyArray<{ threshold: number; weight: number }> = [
  { threshold: 0.05, weight: 0.08 },
  { threshold: 0.10, weight: 0.24 },
  { threshold: 0.15, weight: 0.28 },
  { threshold: 0.20, weight: 0.20 },
  { threshold: 0.25, weight: 0.12 },
  { threshold: 0.30, weight: 0.05 },
  { threshold: 0.38, weight: 0.03 },
];

/**
 * Probabilistic YIN candidate extraction per audio frame.
 * Collects local CMND minima weighted across a discrete threshold distribution
 * instead of committing prematurely to a single threshold.
 */
function extractPyinCandidates(
  frame: Float32Array,
  sampleRate: number,
  minHz = 65,
  maxHz = 1050,
  minRms = 0.008
): { candidates: PitchCandidate[]; unvoicedProb: number; rms: number; minCmnd: number } {
  const { cmnd, minTau, maxTau, rms } = computeYinCmnd(frame, sampleRate, minHz, maxHz, minRms);
  if (cmnd.length === 0) {
    return { candidates: [], unvoicedProb: 1, rms, minCmnd: 1 };
  }

  let globalMin = 1;
  const candidateWeights = new Map<number, { f0Sum: number; wSum: number; confSum: number }>();

  for (const { threshold, weight } of PYIN_THRESHOLDS) {
    let tauEstimate = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmnd[tau] < globalMin) globalMin = cmnd[tau];
      if (cmnd[tau] < threshold) {
        while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }
    if (tauEstimate !== -1) {
      // Only prefer 2*tau if the sub-octave dip is *strictly* much deeper (true missing-fundamental /
      // strong 2nd-harmonic case), never when cmnd[tau] is already a clean periodic fundamental.
      if (cmnd[tauEstimate] > 0.14) {
        const tau2 = Math.round(tauEstimate * 2);
        if (tau2 <= maxTau - 2) {
          let local2 = tau2;
          for (let k = Math.max(minTau, tau2 - 3); k <= Math.min(maxTau, tau2 + 3); k++) {
            if (cmnd[k] < cmnd[local2]) local2 = k;
          }
          if (cmnd[local2] < cmnd[tauEstimate] * 0.6 && cmnd[local2] < 0.25) {
            tauEstimate = local2;
          }
        }
      }
      const betterTau = parabolicInterpolate(cmnd, tauEstimate, maxTau);
      const f0Hz = sampleRate / betterTau;
      if (f0Hz >= minHz && f0Hz <= maxHz) {
        const conf = Math.max(0, Math.min(1, 1 - cmnd[tauEstimate]));
        // Bin candidates to nearest quarter-tone (50 cents)
        const binKey = Math.round(hzToMidi(f0Hz) * 2);
        const existing = candidateWeights.get(binKey);
        if (existing) {
          existing.f0Sum += f0Hz * weight;
          existing.wSum += weight;
          existing.confSum += conf * weight;
        } else {
          candidateWeights.set(binKey, { f0Sum: f0Hz * weight, wSum: weight, confSum: conf * weight });
        }
      }
    }
  }

  // Fallback global minimum if weak harmonicity
  if (candidateWeights.size === 0 && globalMin < 0.42) {
    let bestTau = minTau;
    let bestVal = cmnd[minTau];
    for (let tau = minTau + 1; tau <= maxTau; tau++) {
      if (cmnd[tau] < bestVal) {
        bestVal = cmnd[tau];
        bestTau = tau;
      }
    }
    const betterTau = parabolicInterpolate(cmnd, bestTau, maxTau);
    const f0Hz = sampleRate / betterTau;
    if (f0Hz >= minHz && f0Hz <= maxHz) {
      const conf = Math.max(0, 1 - bestVal);
      return {
        candidates: [{ f0Hz, prob: Math.max(0.15, conf * 0.6), confidence: conf }],
        unvoicedProb: Math.min(0.85, 1 - conf * 0.6),
        rms,
        minCmnd: globalMin,
      };
    }
  }

  const candidates: PitchCandidate[] = [];
  let voicedMass = 0;
  for (const entry of candidateWeights.values()) {
    const prob = entry.wSum;
    voicedMass += prob;
    candidates.push({
      f0Hz: entry.f0Sum / entry.wSum,
      prob,
      confidence: entry.confSum / entry.wSum,
    });
  }

  // Keep top 5 candidates per frame for crisp Viterbi decoding speed
  candidates.sort((a, b) => b.prob - a.prob);
  const top = candidates.slice(0, 5);
  const totalTop = top.reduce((s, c) => s + c.prob, 0);
  const unvoicedProb = Math.max(0.02, Math.min(0.98, 1 - Math.min(0.98, totalTop)));

  return { candidates: top, unvoicedProb, rms, minCmnd: globalMin };
}

/**
 * HMM Viterbi sequence decoder over probabilistic frame candidates + unvoiced state.
 * Strongly favors smooth melodic pitch transitions and suppresses octave jumps & brief noise spikes.
 */
function decodeViterbiPitchTrack(
  frameData: Array<{ candidates: PitchCandidate[]; unvoicedProb: number; rms: number }>
): Array<{ f0Hz: number | null; confidence: number; voiced: boolean }> {
  const T = frameData.length;
  if (T === 0) return [];

  // State 0..k-1 = candidate pitch i; state k = unvoiced
  const prevScores: number[][] = [];
  const backPtrs: number[][] = [];

  for (let t = 0; t < T; t++) {
    const cur = frameData[t];
    const numStates = cur.candidates.length + 1;
    const scores = new Array<number>(numStates).fill(-Infinity);
    const ptrs = new Array<number>(numStates).fill(0);

    if (t === 0) {
      for (let s = 0; s < cur.candidates.length; s++) {
        scores[s] = Math.log(Math.max(1e-6, cur.candidates[s].prob));
      }
      scores[cur.candidates.length] = Math.log(Math.max(1e-6, cur.unvoicedProb));
    } else {
      const prev = frameData[t - 1];
      const prevS = prevScores[t - 1];
      const prevUnvIdx = prev.candidates.length;

      for (let s = 0; s < numStates; s++) {
        const isUnvoiced = s === cur.candidates.length;
        const emission = Math.log(
          Math.max(1e-6, isUnvoiced ? cur.unvoicedProb : cur.candidates[s].prob)
        );
        const curMidi = isUnvoiced ? 0 : hzToMidi(cur.candidates[s].f0Hz);

        let bestPrevScore = -Infinity;
        let bestPrevIdx = prevUnvIdx;

        for (let p = 0; p < prevS.length; p++) {
          const prevIsUnvoiced = p === prevUnvIdx;
          let logTrans = -2.2;
          if (prevIsUnvoiced && isUnvoiced) {
            logTrans = -0.15;
          } else if (prevIsUnvoiced !== isUnvoiced) {
            logTrans = -1.8;
          } else {
            const prevMidi = hzToMidi(prev.candidates[p].f0Hz);
            const deltaSemitones = Math.abs(curMidi - prevMidi);
            if (deltaSemitones <= 1.2) {
              logTrans = -0.12 - deltaSemitones * 0.25;
            } else if (deltaSemitones <= 5) {
              logTrans = -0.6 - deltaSemitones * 0.35;
            } else if (Math.abs(deltaSemitones - 12) < 0.8 || Math.abs(deltaSemitones - 24) < 0.8) {
              // Explicitly penalize sudden octave jumps
              logTrans = -4.8;
            } else {
              logTrans = -2.5 - deltaSemitones * 0.18;
            }
          }

          const total = prevS[p] + logTrans + emission;
          if (total > bestPrevScore) {
            bestPrevScore = total;
            bestPrevIdx = p;
          }
        }
        scores[s] = bestPrevScore;
        ptrs[s] = bestPrevIdx;
      }
    }

    prevScores.push(scores);
    backPtrs.push(ptrs);
  }

  // Backtrack optimal state sequence
  const path = new Array<number>(T).fill(0);
  const lastScores = prevScores[T - 1];
  let bestLast = 0;
  for (let s = 1; s < lastScores.length; s++) {
    if (lastScores[s] > lastScores[bestLast]) bestLast = s;
  }
  path[T - 1] = bestLast;
  for (let t = T - 2; t >= 0; t--) {
    path[t] = backPtrs[t + 1][path[t + 1]];
  }

  return path.map((state, t) => {
    const cur = frameData[t];
    if (state >= cur.candidates.length) {
      return { f0Hz: null, confidence: Number((1 - cur.unvoicedProb).toFixed(3)), voiced: false };
    }
    const chosen = cur.candidates[state];
    return {
      f0Hz: chosen.f0Hz,
      confidence: Number(chosen.confidence.toFixed(3)),
      voiced: chosen.confidence >= 0.45,
    };
  });
}

/**
 * Simple spectral flatness computation (geometric mean / arithmetic mean of DFT magnitudes)
 * on a small window to help detect noisy / broadband accompaniment-heavy recordings.
 */
function computeFrameSpectralFlatness(frame: Float32Array): number {
  const N = 256;
  if (frame.length < N) return 0;
  const bins = N / 2;
  let logSum = 0;
  let linSum = 0;
  let validBins = 0;

  for (let k = 1; k < bins; k++) {
    let re = 0;
    let im = 0;
    const angleStep = (-2 * Math.PI * k) / N;
    for (let n = 0; n < N; n++) {
      // Hann window
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      const s = frame[n] * w;
      const a = angleStep * n;
      re += s * Math.cos(a);
      im += s * Math.sin(a);
    }
    const mag = Math.sqrt(re * re + im * im) + 1e-10;
    logSum += Math.log(mag);
    linSum += mag;
    validBins++;
  }
  if (validBins === 0 || linSum <= 1e-10) return 0;
  const geoMean = Math.exp(logSum / validBins);
  const arithMean = linSum / validBins;
  return Math.max(0, Math.min(1, geoMean / arithMean));
}

function computeAudioDiagnostics(
  samples: Float32Array,
  frameSize: number,
  hopSize: number,
  frameRms: number[],
  voicedConfidences: number[],
  totalFrameCount: number,
  extra?: { noiseFloorRms?: number; highPassApplied?: boolean }
): PitchDiagnostics {
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= 0.99) clipped++;
  }
  const clippingRatio = samples.length > 0 ? clipped / samples.length : 0;

  // Estimate SNR from 15th percentile (noise floor) vs 90th percentile (active signal) RMS
  const sortedRms = [...frameRms].sort((a, b) => a - b);
  let snrEstimateDb: number | null = null;
  if (sortedRms.length >= 6) {
    const noiseRms = Math.max(1e-5, percentile(sortedRms, 0.15));
    const sigRms = Math.max(1e-5, percentile(sortedRms, 0.9));
    snrEstimateDb = Number((20 * Math.log10(sigRms / noiseRms)).toFixed(1));
  }

  // Sample up to 16 evenly spaced active frames for spectral flatness
  const step = Math.max(1, Math.floor(totalFrameCount / 16));
  const flatnessVals: number[] = [];
  for (let f = 0; f < totalFrameCount; f += step) {
    const start = f * hopSize;
    if (start + 256 <= samples.length && frameRms[f] >= 0.01) {
      flatnessVals.push(computeFrameSpectralFlatness(samples.subarray(start, start + frameSize)));
    }
  }
  const spectralFlatness =
    flatnessVals.length > 0
      ? Number((flatnessVals.reduce((a, b) => a + b, 0) / flatnessVals.length).toFixed(3))
      : 0;

  const harmonicityScore =
    voicedConfidences.length > 0
      ? Number((voicedConfidences.reduce((a, b) => a + b, 0) / voicedConfidences.length).toFixed(3))
      : 0;

  return {
    snrEstimateDb,
    spectralFlatness,
    clippingRatio: Number(clippingRatio.toFixed(4)),
    harmonicityScore,
    voicedFrameCount: voicedConfidences.length,
    totalFrameCount,
    ...(extra?.noiseFloorRms !== undefined ? { noiseFloorRms: extra.noiseFloorRms } : {}),
    ...(extra?.highPassApplied !== undefined ? { highPassApplied: extra.highPassApplied } : {}),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export interface TempoEstimateResult {
  tempoBpm: number | null;
  tempoConfidence: number;
  tempoMethod: string;
  tempoWarnings: string[];
}

/**
 * Estimates rhythmic tempo (BPM) from PCM samples using a log-compressed RMS onset
 * strength envelope and normalized autocorrelation (55–190 BPM).
 * Honestly returns tempoBpm = null when the clip is too short (<3s), unpulsed/sustained,
 * or below MIN_TEMPO_CONFIDENCE (0.45).
 */
export function estimateTempoBpmFromPcm(
  samples: Float32Array,
  sampleRate: number
): TempoEstimateResult {
  const warnings: string[] = [];
  if (!samples || samples.length === 0 || sampleRate <= 0) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: ['Empty or invalid audio buffer.'],
    };
  }

  const durationSec = samples.length / sampleRate;
  if (durationSec < 3.0) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: [
        `Clip is ${durationSec.toFixed(1)}s (< 3.0s minimum); cannot reliably measure tempo/BPM.`,
      ],
    };
  }

  const frameSize = Math.max(256, Math.round(sampleRate * 0.023));
  const hopSize = Math.max(128, Math.round(sampleRate * 0.01));
  const envRate = sampleRate / hopSize;
  const frameCount = Math.floor((samples.length - frameSize) / hopSize) + 1;

  if (frameCount < 32) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: ['Insufficient frames to construct a rhythmic onset envelope.'],
    };
  }

  // Log-compressed RMS energy envelope
  const logEnergy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[start + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / frameSize);
    logEnergy[f] = Math.log1p(100 * rms);
  }

  // Half-wave rectified first difference = onset strength function
  const onset = new Float32Array(frameCount);
  let onsetSum = 0;
  let onsetMax = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = logEnergy[f] - logEnergy[f - 1];
    const val = diff > 0 ? diff : 0;
    onset[f] = val;
    onsetSum += val;
    if (val > onsetMax) onsetMax = val;
  }

  const onsetMean = onsetSum / frameCount;
  let varSum = 0;
  for (let f = 0; f < frameCount; f++) {
    const d = onset[f] - onsetMean;
    varSum += d * d;
  }
  const onsetStd = Math.sqrt(varSum / frameCount);

  if (onsetMax < 0.08 || onsetStd < 0.01) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: [
        'No clear rhythmic onsets detected (sustained tone or unpulsed audio); BPM left unmeasured.',
      ],
    };
  }

  // Count distinct rhythmic onset peaks (skipping initial 80ms attack) with 120ms refractory window
  const skipStart = Math.round(0.08 * envRate);
  const minGap = Math.max(1, Math.round(0.12 * envRate));
  const peakThreshold = onsetMean + 1.4 * onsetStd;
  let peakCount = 0;
  let lastPeakIdx = -minGap - 1;
  for (let f = skipStart; f < frameCount - 1; f++) {
    if (
      onset[f] > peakThreshold &&
      onset[f] >= onset[f - 1] &&
      onset[f] >= onset[f + 1] &&
      f - lastPeakIdx >= minGap
    ) {
      peakCount++;
      lastPeakIdx = f;
    }
  }

  if (peakCount < 4) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: [
        `Only ${peakCount} distinct onset peak(s) found (< 4 needed for tempo periodicity); BPM left unmeasured.`,
      ],
    };
  }

  // Mean-subtracted onset envelope for normalized autocorrelation (55–190 BPM)
  const centered = new Float32Array(frameCount);
  let energy0 = 0;
  for (let f = 0; f < frameCount; f++) {
    const v = onset[f] - onsetMean;
    centered[f] = v;
    energy0 += v * v;
  }

  const minLag = Math.max(1, Math.floor((60 * envRate) / 190));
  const maxLag = Math.min(frameCount - 2, Math.ceil((60 * envRate) / 55));
  if (minLag >= maxLag || energy0 <= 1e-8) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: ['Unable to evaluate tempo autocorrelation range on this audio.'],
    };
  }

  const acf = new Float32Array(maxLag + 2);
  let bestLag = -1;
  let bestWeighted = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let eA = 0;
    let eB = 0;
    const limit = frameCount - lag;
    for (let f = 0; f < limit; f++) {
      const a = centered[f];
      const b = centered[f + lag];
      dot += a * b;
      eA += a * a;
      eB += b * b;
    }
    const denom = Math.sqrt(eA * eB);
    const norm = denom > 1e-8 ? dot / denom : 0;
    acf[lag] = norm;

    // Gentle perceptual prior around 115 BPM helps disambiguate half-time/double-time ties
    const bpmAtLag = (60 * envRate) / lag;
    const prior = 0.85 + 0.15 * Math.exp(-0.5 * Math.pow(Math.log2(bpmAtLag / 115) / 0.85, 2));
    const weighted = norm * prior;
    if (weighted > bestWeighted) {
      bestWeighted = weighted;
      bestLag = lag;
    }
  }

  if (bestLag < minLag) {
    return {
      tempoBpm: null,
      tempoConfidence: 0,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: ['No tempo peak found between 55 and 190 BPM.'],
    };
  }

  // Parabolic interpolation for sub-frame lag accuracy
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = acf[bestLag - 1];
    const y1 = acf[bestLag];
    const y2 = acf[bestLag + 1];
    const denom = y0 - 2 * y1 + y2;
    if (Math.abs(denom) > 1e-8) {
      const shift = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom));
      refinedLag = bestLag + shift;
    }
  }

  const rawConfidence = Number(Math.max(0, Math.min(1, acf[bestLag])).toFixed(3));
  const rawBpm = (60 * envRate) / refinedLag;

  if (!Number.isFinite(rawBpm) || rawBpm < 50 || rawBpm > 200 || rawConfidence < MIN_TEMPO_CONFIDENCE) {
    warnings.push(
      `Low rhythmic periodicity confidence (${Math.round(rawConfidence * 100)}% < ${Math.round(
        MIN_TEMPO_CONFIDENCE * 100
      )}% threshold); BPM left unmeasured instead of guessing.`
    );
    return {
      tempoBpm: null,
      tempoConfidence: rawConfidence,
      tempoMethod: TEMPO_ALGORITHM_VERSION,
      tempoWarnings: warnings,
    };
  }

  const roundedBpm = Math.round(rawBpm);
  if (rawConfidence < 0.65) {
    warnings.push(
      `Moderate tempo confidence (${Math.round(rawConfidence * 100)}%); verify BPM by ear (possible half-time/double-time ambiguity).`
    );
  }

  return {
    tempoBpm: roundedBpm,
    tempoConfidence: rawConfidence,
    tempoMethod: TEMPO_ALGORITHM_VERSION,
    tempoWarnings: warnings,
  };
}

export interface AnalyzePcmOptions {
  label: string;
  sourceType: 'uploaded_audio' | 'microphone' | 'synthetic_reference';
  manualTonicSa?: string | null;
  method?: 'pyin' | 'yin';
  /** 'song' narrows vocal band (90–950 Hz), filters transient spikes, and trims outliers. */
  mode?: 'vocal' | 'song';
}

function analyzePcmInternal(
  rawSamples: Float32Array,
  sampleRate: number,
  options: AnalyzePcmOptions
): { result: PitchAnalysisResult; fullContour: PitchContourPoint[] } {
  if (!rawSamples || rawSamples.length < 1024 || sampleRate < 8000) {
    throw new Error(
      'Audio buffer is too short or invalid for pitch analysis (minimum 1024 samples at >= 8kHz).'
    );
  }

  // Measure raw clipping ratio before filtering (high-pass can slightly reshape peaks)
  let rawEnergy = 0;
  let peakAbs = 0;
  for (let i = 0; i < rawSamples.length; i++) {
    const v = rawSamples[i];
    rawEnergy += v * v;
    const abs = Math.abs(v);
    if (abs > peakAbs) peakAbs = abs;
  }
  const globalRms = Math.sqrt(rawEnergy / rawSamples.length);
  if (globalRms < 0.004 || peakAbs < 0.015) {
    throw new Error(
      'Recording appears silent or too quiet. Move closer to the microphone or upload a clearer vocal clip.'
    );
  }

  // DC offset removal + 65 Hz 2nd-order Butterworth high-pass filter
  const samples = preprocessVocalPcm(rawSamples, sampleRate);

  const method: 'pyin' | 'yin' = options.method ?? 'pyin';
  const algorithmVersion = method === 'pyin' ? PITCH_ALGORITHM_VERSION : YIN_ALGORITHM_VERSION;

  const durationSec = Number((samples.length / sampleRate).toFixed(2));
  const frameSize = sampleRate >= 32000 ? 2048 : 1024;
  const hopSize = Math.floor(frameSize / 2);

  // Adaptive quiet-frame RMS gate
  const { noiseFloorRms, gateRms } = computeAdaptiveNoiseFloor(samples, frameSize, hopSize);

  const frameTimes: number[] = [];
  const frameRms: number[] = [];
  let rawPoints: Array<{
    timeSec: number;
    f0Hz: number | null;
    confidence: number;
    rms: number;
    voiced: boolean;
  }> = [];

  const mode: 'vocal' | 'song' = options.mode ?? 'vocal';
  const f0MinHz = mode === 'song' ? 90 : 65;
  const f0MaxHz = mode === 'song' ? 950 : 1050;
  const minVoicedConf = mode === 'song' ? 0.55 : 0.45;

  if (method === 'pyin') {
    const pyinFrames: Array<{ candidates: PitchCandidate[]; unvoicedProb: number; rms: number }> = [];
    for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
      const frame = samples.subarray(start, start + frameSize);
      const res = extractPyinCandidates(frame, sampleRate, f0MinHz, f0MaxHz, gateRms);
      frameTimes.push(Number((start / sampleRate).toFixed(3)));
      frameRms.push(res.rms);
      pyinFrames.push({ candidates: res.candidates, unvoicedProb: res.unvoicedProb, rms: res.rms });
    }
    const decoded = decodeViterbiPitchTrack(pyinFrames);
    rawPoints = decoded.map((d, i) => ({
      timeSec: frameTimes[i],
      f0Hz: d.voiced && d.confidence >= minVoicedConf ? d.f0Hz : null,
      confidence: d.confidence,
      rms: Number(frameRms[i].toFixed(4)),
      voiced: d.voiced && d.confidence >= minVoicedConf,
    }));
  } else {
    for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
      const frame = samples.subarray(start, start + frameSize);
      const est = estimatePitchYIN(frame, sampleRate, f0MinHz, f0MaxHz, 0.18, gateRms);
      const voiced = est.f0Hz !== null && est.confidence >= (mode === 'song' ? 0.65 : 0.6);
      frameTimes.push(Number((start / sampleRate).toFixed(3)));
      frameRms.push(est.rms);
      rawPoints.push({
        timeSec: frameTimes[iSafe(frameTimes.length - 1)],
        f0Hz: voiced ? est.f0Hz : null,
        confidence: Number(est.confidence.toFixed(3)),
        rms: Number(est.rms.toFixed(4)),
        voiced,
      });
    }
  }

  // In song mode, drop isolated <3-frame voiced islands (drum hits / string plucks)
  if (mode === 'song') {
    let runStart = -1;
    for (let i = 0; i <= rawPoints.length; i++) {
      const v = i < rawPoints.length && rawPoints[i].voiced;
      if (v && runStart === -1) runStart = i;
      if (!v && runStart !== -1) {
        if (i - runStart < 3) {
          for (let k = runStart; k < i; k++) {
            rawPoints[k].voiced = false;
            rawPoints[k].f0Hz = null;
          }
        }
        runStart = -1;
      }
    }
  }

  // Secondary 5-frame median guard to count and clean any remaining octave slips
  let octaveJumpCount = 0;
  const smoothedHz: Array<number | null> = rawPoints.map((pt, i) => {
    if (!pt.voiced || pt.f0Hz === null) return null;
    const neighborhood: number[] = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(rawPoints.length - 1, i + 2); k++) {
      if (rawPoints[k].voiced && rawPoints[k].f0Hz !== null) {
        neighborhood.push(rawPoints[k].f0Hz as number);
      }
    }
    if (neighborhood.length < 2) return pt.f0Hz;
    const med = median(neighborhood);
    const ratio = pt.f0Hz / med;
    if (ratio > 1.85 || ratio < 0.54) {
      octaveJumpCount++;
      return med;
    }
    return pt.f0Hz;
  });

  const voicedHz = smoothedHz.filter((v): v is number => v !== null).sort((a, b) => a - b);
  const voicedRatio = rawPoints.length > 0 ? voicedHz.length / rawPoints.length : 0;

  if (voicedHz.length === 0) {
    throw new Error(
      'No reliably voiced pitch frames were detected. Try singing a steady sustained phrase without background music.'
    );
  }

  const voicedConfs = rawPoints.filter((p) => p.voiced).map((p) => p.confidence);
  const diagnostics = computeAudioDiagnostics(
    rawSamples,
    frameSize,
    hopSize,
    frameRms,
    voicedConfs,
    rawPoints.length,
    { noiseFloorRms, highPassApplied: true }
  );

  // Use tighter p10-p90 bounds in song mode when enough frames exist to drop accompaniment bleed
  const lowPct = mode === 'song' && voicedHz.length >= 40 ? 0.1 : 0.05;
  const highPct = mode === 'song' && voicedHz.length >= 40 ? 0.9 : 0.95;
  const minHz = Number(percentile(voicedHz, lowPct).toFixed(2));
  const maxHz = Number(percentile(voicedHz, highPct).toFixed(2));
  const medianHz = Number(median(voicedHz).toFixed(2));

  // Confidence-weighted 12-bin pitch-class histogram mode (more robust than p15 on melodic phrases)
  const pcWeights = new Float64Array(12);
  for (let i = 0; i < smoothedHz.length; i++) {
    const hz = smoothedHz[i];
    if (hz === null) continue;
    const midiRounded = Math.round(hzToMidi(hz));
    const bin = ((midiRounded % 12) + 12) % 12;
    pcWeights[bin] += Math.max(0.1, rawPoints[i].confidence);
  }
  let bestBin = ((Math.round(hzToMidi(medianHz)) % 12) + 12) % 12;
  let bestWeight = -1;
  for (let b = 0; b < 12; b++) {
    if (pcWeights[b] > bestWeight) {
      bestWeight = pcWeights[b];
      bestBin = b;
    }
  }
  const modalPitchClass = PITCH_CLASSES[bestBin];

  // Suggest tonic Sa cleanly (manual override wins; otherwise modal pitch class in median octave)
  let tonicSa = options.manualTonicSa?.trim() || '';
  if (!tonicSa) {
    const medianMidi = Math.round(hzToMidi(medianHz));
    const medianOctave = Math.floor(medianMidi / 12) - 1;
    const candidateNote = `${modalPitchClass}${Math.max(2, Math.min(5, medianOctave))}`;
    const matched = TONIC_OPTIONS.find((o) => o.note === candidateNote);
    tonicSa = matched ? matched.note : hzToNoteName(medianHz);
  }
  const tonicHz = noteNameToHz(tonicSa);
  const suggestedPitchClass: PitchClass = options.manualTonicSa?.trim()
    ? extractPitchClassFromNote(tonicSa) ?? modalPitchClass
    : modalPitchClass;

  // Stability metric: average frame-to-frame cent delta across consecutive voiced frames
  const centDeltas: number[] = [];
  for (let i = 1; i < smoothedHz.length; i++) {
    const prev = smoothedHz[i - 1];
    const curr = smoothedHz[i];
    if (prev !== null && curr !== null) {
      centDeltas.push(Math.abs(1200 * Math.log2(curr / prev)));
    }
  }
  const pitchStabilityCents =
    centDeltas.length > 0
      ? Number((centDeltas.reduce((a, b) => a + b, 0) / centDeltas.length).toFixed(1))
      : null;

  const avgConfidence = Number(
    (voicedConfs.reduce((acc, c) => acc + c, 0) / Math.max(1, voicedConfs.length)).toFixed(3)
  );

  // Recording suitability assessment & honest warnings
  const suitabilityWarnings: string[] = [];
  if (diagnostics.clippingRatio > 0.01) {
    suitabilityWarnings.push(
      `Audio clipping detected (${(diagnostics.clippingRatio * 100).toFixed(1)}% of samples saturated); lower microphone gain.`
    );
  }
  if (diagnostics.spectralFlatness > 0.36) {
    suitabilityWarnings.push(
      `High broadband spectral flatness (${diagnostics.spectralFlatness}); recording likely contains background noise, drums, or accompaniment that reduces vocal pitch reliability.`
    );
  }
  if (diagnostics.snrEstimateDb !== null && diagnostics.snrEstimateDb < 10) {
    suitabilityWarnings.push(
      `Low signal-to-noise ratio (~${diagnostics.snrEstimateDb} dB); record in a quieter room.`
    );
  }
  if (voicedRatio < 0.25) {
    suitabilityWarnings.push(
      `Very low voiced-frame density (${Math.round(voicedRatio * 100)}%); sing longer sustained notes.`
    );
  } else if (voicedRatio < 0.4) {
    suitabilityWarnings.push(
      `Moderate-to-low voiced-frame density (${Math.round(voicedRatio * 100)}%); verify recording is predominantly solo voice.`
    );
  }
  if (octaveJumpCount > 3) {
    suitabilityWarnings.push(
      `Detected and smoothed ${octaveJumpCount} potential octave jumps; confirm suggested pitch by ear.`
    );
  }
  if (avgConfidence < 0.62) {
    suitabilityWarnings.push(
      `Lower average periodicity confidence (${Math.round(avgConfidence * 100)}%); harmonic accompaniment or breathiness may be present.`
    );
  }

  let suitabilityStatus: PitchAnalysisResult['suitabilityStatus'] = 'suitable';
  if (
    voicedRatio < 0.15 ||
    avgConfidence < 0.52 ||
    diagnostics.spectralFlatness > 0.5 ||
    diagnostics.clippingRatio > 0.05
  ) {
    suitabilityStatus = 'unsuitable';
  } else if (suitabilityWarnings.length > 0) {
    suitabilityStatus = 'caution';
  }

  // Map swaras
  const swaraCounts = new Map<string, { label: string; count: number }>();
  const fullContour: PitchContourPoint[] = rawPoints.map((pt, idx) => {
    const hz = smoothedHz[idx];
    if (hz === null) {
      return {
        timeSec: pt.timeSec,
        f0Hz: null,
        confidence: pt.confidence,
        rms: pt.rms,
        voiced: false,
        swara: null,
        centsFromSa: null,
      };
    }
    const mapped = mapHzToChromaticSwara(hz, tonicHz);
    const existing = swaraCounts.get(mapped.swara);
    if (existing) {
      existing.count += 1;
    } else {
      swaraCounts.set(mapped.swara, { label: mapped.label, count: 1 });
    }
    return {
      timeSec: pt.timeSec,
      f0Hz: Number(hz.toFixed(2)),
      confidence: pt.confidence,
      rms: pt.rms,
      voiced: true,
      swara: mapped.swara,
      centsFromSa: mapped.centsFromSa,
    };
  });

  // Cap contour sent/rendered to 240 points
  const step = Math.max(1, Math.ceil(fullContour.length / 240));
  const contour = fullContour.filter((_, idx) => idx % step === 0);

  const swaraStats: SwaraStat[] = Array.from(swaraCounts.entries())
    .map(([swara, data]) => ({
      swara,
      label: data.label,
      count: data.count,
      sharePct: Number(((data.count / Math.max(1, voicedHz.length)) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.count - a.count);

  const limitations: string[] = [
    `Engine: ${algorithmVersion} (${method === 'pyin' ? 'probabilistic YIN with HMM Viterbi smoothing' : 'single-threshold YIN baseline'}) — no neural model (CREPE/RMVPE) is run in this browser/Node CPU environment.`,
    'Swara mapping uses 12-tone equal-tempered chromatic approximation relative to tonic Sa, not full 22-shruti microtonal classification.',
    'Polyphonic mixes (heavy accompaniment/drums) or duets introduce F0 ambiguity without vocal stem isolation.',
    'Benchmarked on a small real-voice subset (vocadito_1, 33.2s + 4 Dagstuhl ChoirSet 1s clips); full multi-singer corpus benchmarking (VocalSet / MIR-1K) remains future work.',
  ];
  if (options.sourceType === 'synthetic_reference') {
    limitations.push(
      'Measured on a synthetic signal: validates DSP math only and does not prove real-world singing accuracy.'
    );
  }

  const tempo = estimateTempoBpmFromPcm(samples, sampleRate);

  return {
    fullContour,
    result: {
      analysisId: `pa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label: options.label,
      sourceType: options.sourceType,
      algorithmVersion,
      method,
      sampleRate,
      durationSec,
      minHz,
      maxHz,
      medianHz,
      minNote: hzToNoteName(minHz),
      maxNote: hzToNoteName(maxHz),
      medianNote: hzToNoteName(medianHz),
      suggestedPitchClass,
      voicedRatio: Number(voicedRatio.toFixed(3)),
      confidence: avgConfidence,
      pitchStabilityCents,
      octaveJumpCount,
      tonicSa,
      tonicHz: Number(tonicHz.toFixed(2)),
      suitabilityStatus,
      suitabilityWarnings,
      diagnostics,
      tempoBpm: tempo.tempoBpm,
      tempoConfidence: tempo.tempoConfidence,
      tempoMethod: tempo.tempoMethod,
      tempoWarnings: tempo.tempoWarnings,
      swaraStats,
      contour,
      limitations,
      createdAt: new Date().toISOString(),
    },
  };
}

function iSafe(idx: number): number {
  return idx < 0 ? 0 : idx;
}

export function analyzePcmAudio(
  samples: Float32Array,
  sampleRate: number,
  options: AnalyzePcmOptions
): PitchAnalysisResult {
  return analyzePcmInternal(samples, sampleRate, options).result;
}

/**
 * Decodes uncompressed PCM 8/16/24-bit or 32-bit IEEE float RIFF WAV buffers cleanly on Node/Server.
 */
export function decodeWavPcm(buffer: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.byteLength < 44) {
    throw new Error('File too small to be a valid RIFF WAV file.');
  }
  const riff = String.fromCharCode(buffer[0], buffer[1], buffer[2], buffer[3]);
  const wave = String.fromCharCode(buffer[8], buffer[9], buffer[10], buffer[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Unsupported WAV header (expected RIFF/WAVE).');
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = String.fromCharCode(
      buffer[offset],
      buffer[offset + 1],
      buffer[offset + 2],
      buffer[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, buffer.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === -1 || dataSize <= 0) {
    throw new Error('WAV file contains no PCM data chunk.');
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(
      `Unsupported WAV format code ${audioFormat}. Only uncompressed PCM/IEEE float WAV is supported server-side.`
    );
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataSize / (bytesPerSample * numChannels));
  const samples = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let mono = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = dataOffset + (i * numChannels + ch) * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        val = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 8) {
        val = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = buffer[pos];
        const b1 = buffer[pos + 1];
        const b2 = buffer[pos + 2];
        const signed = ((b2 << 24) | (b1 << 16) | (b0 << 8)) >> 8;
        val = signed / 8388608;
      }
      mono += val;
    }
    samples[i] = mono / numChannels;
  }

  return { samples, sampleRate };
}

/**
 * Lightweight stereo mid-channel / vocal-band DSP pre-filter (NOT ML source separation).
 * Extracts centered audio (L+R)/2 minus wide stereo side energy (when stereo is supplied)
 * and applies a gentle 80 Hz–3800 Hz first-order band-focus cascade to dampen sub-bass rumble
 * and cymbal hiss. Clearly distinct from neural models like Demucs or Spleeter.
 */
function applyButterworthBiquad(
  buf: Float32Array,
  sampleRate: number,
  fc: number,
  type: 'highpass' | 'lowpass',
  q: number
): void {
  const clampedFc = Math.max(20, Math.min(sampleRate * 0.45, fc));
  const w0 = (2 * Math.PI * clampedFc) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * q);
  const a0 = 1 + alpha;
  const b0 = type === 'highpass' ? ((1 + cosw0) / 2) / a0 : ((1 - cosw0) / 2) / a0;
  const b1 = type === 'highpass' ? (-(1 + cosw0)) / a0 : (1 - cosw0) / a0;
  const b2 = b0;
  const a1 = (-2 * cosw0) / a0;
  const a2 = (1 - alpha) / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    buf[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
}

/**
 * Clean linear stereo mid-channel + 4th-order Butterworth vocal-band filter (NOT ML separation).
 * Uses a smooth 25 ms RMS envelope for stereo side attenuation (avoiding per-sample harmonic
 * distortion that previously corrupted YIN periodicity) followed by 110 Hz–3200 Hz 4th-order
 * Butterworth filtering to suppress bass, kick/mridangam rumble, cymbals, and upper overtones.
 */
export function applyVocalBandFocusFilter(
  samples: Float32Array,
  sampleRate: number,
  sideSamples?: Float32Array | null
): Float32Array {
  const n = samples.length;
  const out = new Float32Array(n);
  if (n === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return out;

  // Step 1: linear center-channel extraction (L+R)/2 preserves centered lead vocal without
  // harmonic distortion; gently attenuate side-heavy broadband frames without muting vocals.
  if (sideSamples && sideSamples.length >= n) {
    const envAlpha = 1 - Math.exp(-1 / (sampleRate * 0.03)); // 30 ms smoothing
    let midPow = 1e-6;
    let sidePow = 0;
    let gain = 1;
    for (let i = 0; i < n; i++) {
      const m = samples[i];
      const s = sideSamples[i];
      midPow += envAlpha * (m * m - midPow);
      sidePow += envAlpha * (s * s - sidePow);
      // Only attenuate mildly when side energy strongly dominates center (e.g. wide instrumental break)
      const ratio = sidePow / (midPow + sidePow + 1e-8);
      const targetGain = ratio > 0.55 ? Math.max(0.55, 1 - (ratio - 0.55) * 0.9) : 1;
      gain += envAlpha * (targetGain - gain);
      out[i] = m * gain;
    }
  } else {
    out.set(samples);
  }

  // Step 2: 4th-order Butterworth high-pass (~110 Hz) to cut bass, kick, and low drone
  const qValues = [0.5411961, 1.306563];
  for (const q of qValues) {
    applyButterworthBiquad(out, sampleRate, 110, 'highpass', q);
  }

  // Step 3: 4th-order Butterworth low-pass (~3200 Hz) to cut hi-hats, cymbals, and bright overtones
  for (const q of qValues) {
    applyButterworthBiquad(out, sampleRate, 3200, 'lowpass', q);
  }

  return out;
}

/**
 * Decodes WAV buffers returning mono mid channel plus optional side channel for stereo vocal-focus DSP.
 */
export function decodeWavPcmWithChannels(buffer: Uint8Array): {
  samples: Float32Array;
  sideSamples: Float32Array | null;
  channels: number;
  sampleRate: number;
} {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.byteLength < 44) {
    throw new Error('File too small to be a valid RIFF WAV file.');
  }
  const riff = String.fromCharCode(buffer[0], buffer[1], buffer[2], buffer[3]);
  const wave = String.fromCharCode(buffer[8], buffer[9], buffer[10], buffer[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Unsupported WAV header (expected RIFF/WAVE).');
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = String.fromCharCode(
      buffer[offset],
      buffer[offset + 1],
      buffer[offset + 2],
      buffer[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, buffer.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === -1 || dataSize <= 0) {
    throw new Error('WAV file contains no PCM data chunk.');
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(
      `Unsupported WAV format code ${audioFormat}. Only uncompressed PCM/IEEE float WAV is supported server-side.`
    );
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataSize / (bytesPerSample * numChannels));
  const samples = new Float32Array(frameCount);
  const sideSamples = numChannels === 2 ? new Float32Array(frameCount) : null;

  const readSample = (pos: number): number => {
    if (audioFormat === 3 && bitsPerSample === 32) return view.getFloat32(pos, true);
    if (bitsPerSample === 16) return view.getInt16(pos, true) / 32768;
    if (bitsPerSample === 8) return (view.getUint8(pos) - 128) / 128;
    if (bitsPerSample === 24) {
      const signed = ((buffer[pos + 2] << 24) | (buffer[pos + 1] << 16) | (buffer[pos] << 8)) >> 8;
      return signed / 8388608;
    }
    return 0;
  };

  for (let i = 0; i < frameCount; i++) {
    if (numChannels === 2 && sideSamples) {
      const l = readSample(dataOffset + i * 2 * bytesPerSample);
      const r = readSample(dataOffset + (i * 2 + 1) * bytesPerSample);
      samples[i] = (l + r) * 0.5;
      sideSamples[i] = (l - r) * 0.5;
    } else {
      let mono = 0;
      for (let ch = 0; ch < numChannels; ch++) {
        mono += readSample(dataOffset + (i * numChannels + ch) * bytesPerSample);
      }
      samples[i] = mono / numChannels;
    }
  }

  return { samples, sideSamples, channels: numChannels, sampleRate };
}

/**
 * Generates clearly labeled synthetic reference audio signals for pipeline calibration and unit tests.
 */
export function generateSyntheticReferenceSignal(
  preset: 'a3_220' | 'c4_vibrato' | 'bhupali_scale' | 'vocal_harmonics_noisy' | 'with_accompaniment',
  sampleRate = 16000
): {
  samples: Float32Array;
  sampleRate: number;
  label: string;
  expectedMinHz: number;
  expectedMaxHz: number;
  groundTruthFn: (timeSec: number) => number | null;
} {
  if (preset === 'a3_220') {
    const duration = 1.5;
    const len = Math.floor(sampleRate * duration);
    const samples = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      samples[i] = 0.55 * Math.sin(2 * Math.PI * 220 * t);
    }
    return {
      samples,
      sampleRate,
      label: 'Synthetic Reference: Steady A3 (220 Hz)',
      expectedMinHz: 218,
      expectedMaxHz: 222,
      groundTruthFn: () => 220,
    };
  }

  if (preset === 'c4_vibrato') {
    const duration = 2.0;
    const len = Math.floor(sampleRate * duration);
    const samples = new Float32Array(len);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const instFreq = 261.63 + 5.5 * Math.sin(2 * Math.PI * 5 * t);
      phase += (2 * Math.PI * instFreq) / sampleRate;
      samples[i] = 0.55 * Math.sin(phase) + 0.15 * Math.sin(2 * phase);
    }
    return {
      samples,
      sampleRate,
      label: 'Synthetic Reference: C4 (261.6 Hz) with 5 Hz Vibrato',
      expectedMinHz: 254,
      expectedMaxHz: 269,
      groundTruthFn: (t) => 261.63 + 5.5 * Math.sin(2 * Math.PI * 5 * t),
    };
  }

  if (preset === 'vocal_harmonics_noisy') {
    const duration = 2.0;
    const len = Math.floor(sampleRate * duration);
    const samples = new Float32Array(len);
    let phase = 0;
    // Deterministic PRNG for reproducible benchmark noise
    let seed = 1337;
    const nextNoise = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const f = t < 1.0 ? 293.66 : 329.63; // D4 -> E4
      phase += (2 * Math.PI * f) / sampleRate;
      const vocalLike =
        0.42 * Math.sin(phase) +
        0.25 * Math.sin(2 * phase) +
        0.14 * Math.sin(3 * phase) +
        0.06 * Math.sin(4 * phase);
      samples[i] = vocalLike + 0.06 * nextNoise();
    }
    return {
      samples,
      sampleRate,
      label: 'Synthetic Stress: Harmonic D4→E4 + Noise',
      expectedMinHz: 290,
      expectedMaxHz: 334,
      groundTruthFn: (t) => (t < 1.0 ? 293.66 : 329.63),
    };
  }

  if (preset === 'with_accompaniment') {
    const duration = 2.0;
    const len = Math.floor(sampleRate * duration);
    const samples = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const lead = 0.4 * Math.sin(2 * Math.PI * 349.23 * t) + 0.14 * Math.sin(2 * Math.PI * 698.46 * t);
      const drone = 0.25 * Math.sin(2 * Math.PI * 130.81 * t) + 0.2 * Math.sin(2 * Math.PI * 196.0 * t);
      samples[i] = lead + drone;
    }
    return {
      samples,
      sampleRate,
      label: 'Synthetic Stress: F4 Lead + C3/G3 Drone Accompaniment',
      expectedMinHz: 344,
      expectedMaxHz: 355,
      groundTruthFn: () => 349.23,
    };
  }

  // Bhupali pentatonic phrase: S R G P D S' in C4
  const notes = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
  const noteDur = 0.45;
  const totalLen = Math.floor(notes.length * noteDur * sampleRate);
  const samples = new Float32Array(totalLen);
  let phase = 0;
  for (let nIdx = 0; nIdx < notes.length; nIdx++) {
    const freq = notes[nIdx];
    const start = Math.floor(nIdx * noteDur * sampleRate);
    const end = Math.min(totalLen, Math.floor((nIdx + 1) * noteDur * sampleRate));
    for (let i = start; i < end; i++) {
      const localT = (i - start) / sampleRate;
      const env = Math.min(1, localT / 0.03) * Math.min(1, (noteDur - localT) / 0.04);
      phase += (2 * Math.PI * freq) / sampleRate;
      samples[i] = 0.5 * env * (Math.sin(phase) + 0.2 * Math.sin(2 * phase));
    }
  }
  return {
    samples,
    sampleRate,
    label: 'Synthetic Reference: Bhupali Scale Phrase (C4–C5)',
    expectedMinHz: 258,
    expectedMaxHz: 528,
    groundTruthFn: (t) => {
      const idx = Math.floor(t / noteDur);
      return idx >= 0 && idx < notes.length ? notes[idx] : null;
    },
  };
}

export interface PitchGroundTruthPoint {
  timeSec: number;
  f0Hz: number | null; // null or 0 = unvoiced
}

export interface PitchEvaluationMetrics {
  label: string;
  method: 'pyin' | 'yin';
  sourceType?: 'uploaded_audio' | 'microphone' | 'synthetic_reference';
  comparedFrames: number;
  maeCents: number | null;
  medianAbsErrorCents: number | null;
  noteAccuracy25CentsPct: number | null;
  noteAccuracy50CentsPct: number | null;
  octaveErrorRatePct: number | null;
  voicedAccuracyPct: number | null;
  voicedF1: number | null;
  suitabilityStatus: string;
  note: string;
}

/**
 * Evaluates pitch detection accuracy against a provided reference ground-truth contour.
 * Evaluates every frame (full resolution, NOT the 240-point UI-downsampled contour).
 */
export function evaluateAgainstGroundTruth(
  samples: Float32Array,
  sampleRate: number,
  groundTruth: PitchGroundTruthPoint[],
  options: {
    label: string;
    method?: 'pyin' | 'yin';
    sourceType?: 'uploaded_audio' | 'microphone' | 'synthetic_reference';
  }
): PitchEvaluationMetrics {
  const method = options.method ?? 'pyin';
  const sourceType = options.sourceType ?? 'synthetic_reference';
  const { result, fullContour } = analyzePcmInternal(samples, sampleRate, {
    label: options.label,
    sourceType,
    method,
  });

  if (groundTruth.length === 0 || fullContour.length === 0) {
    return {
      label: options.label,
      method,
      sourceType,
      comparedFrames: 0,
      maeCents: null,
      medianAbsErrorCents: null,
      noteAccuracy25CentsPct: null,
      noteAccuracy50CentsPct: null,
      octaveErrorRatePct: null,
      voicedAccuracyPct: null,
      voicedF1: null,
      suitabilityStatus: result.suitabilityStatus ?? 'unknown',
      note: 'No overlapping ground-truth frames provided.',
    };
  }

  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  let within25 = 0;
  let within50 = 0;
  let octaveErr = 0;
  const absCentsErrors: number[] = [];

  // Two-pointer nearest-neighbor lookup assuming groundTruth is time-sorted (fallback scan otherwise)
  let gtPtr = 0;
  const isSorted =
    groundTruth.length < 2 ||
    groundTruth[groundTruth.length - 1].timeSec >= groundTruth[0].timeSec;

  for (const pt of fullContour) {
    let nearest = groundTruth[0];
    let bestDt = Math.abs(nearest.timeSec - pt.timeSec);
    if (isSorted) {
      while (
        gtPtr + 1 < groundTruth.length &&
        groundTruth[gtPtr + 1].timeSec <= pt.timeSec
      ) {
        gtPtr++;
      }
      const candA = groundTruth[gtPtr];
      const dtA = Math.abs(candA.timeSec - pt.timeSec);
      nearest = candA;
      bestDt = dtA;
      if (gtPtr + 1 < groundTruth.length) {
        const candB = groundTruth[gtPtr + 1];
        const dtB = Math.abs(candB.timeSec - pt.timeSec);
        if (dtB < dtA) {
          nearest = candB;
          bestDt = dtB;
        }
      }
    } else {
      for (let i = 1; i < groundTruth.length; i++) {
        const dt = Math.abs(groundTruth[i].timeSec - pt.timeSec);
        if (dt < bestDt) {
          bestDt = dt;
          nearest = groundTruth[i];
        }
      }
    }
    if (bestDt > 0.08) continue;

    const refHz = nearest.f0Hz && nearest.f0Hz > 0 ? nearest.f0Hz : null;
    const estHz = pt.voiced && pt.f0Hz !== null ? pt.f0Hz : null;

    if (refHz !== null && estHz !== null) {
      tp++;
      const cents = Math.abs(1200 * Math.log2(estHz / refHz));
      absCentsErrors.push(cents);
      if (cents <= 25) within25++;
      if (cents <= 50) within50++;
      if (Math.abs(cents - 1200) <= 100 || Math.abs(cents - 2400) <= 100) octaveErr++;
    } else if (refHz === null && estHz === null) {
      tn++;
    } else if (refHz === null && estHz !== null) {
      fp++;
    } else if (refHz !== null && estHz === null) {
      fn++;
    }
  }

  const totalFrames = tp + tn + fp + fn;
  const voicedF1 =
    tp + fp + fn > 0 ? Number(((2 * tp) / (2 * tp + fp + fn)).toFixed(3)) : null;
  const voicedAccuracyPct =
    totalFrames > 0 ? Number((((tp + tn) / totalFrames) * 100).toFixed(1)) : null;
  const maeCents =
    absCentsErrors.length > 0
      ? Number((absCentsErrors.reduce((a, b) => a + b, 0) / absCentsErrors.length).toFixed(1))
      : null;
  const medianAbsErrorCents =
    absCentsErrors.length > 0 ? Number(median(absCentsErrors).toFixed(1)) : null;
  const noteAccuracy25CentsPct =
    absCentsErrors.length > 0
      ? Number(((within25 / absCentsErrors.length) * 100).toFixed(1))
      : null;
  const noteAccuracy50CentsPct =
    absCentsErrors.length > 0
      ? Number(((within50 / absCentsErrors.length) * 100).toFixed(1))
      : null;
  const octaveErrorRatePct =
    absCentsErrors.length > 0
      ? Number(((octaveErr / absCentsErrors.length) * 100).toFixed(1))
      : null;

  return {
    label: options.label,
    method,
    sourceType,
    comparedFrames: totalFrames,
    maeCents,
    medianAbsErrorCents,
    noteAccuracy25CentsPct,
    noteAccuracy50CentsPct,
    octaveErrorRatePct,
    voicedAccuracyPct,
    voicedF1,
    suitabilityStatus: result.suitabilityStatus ?? 'unknown',
    note:
      sourceType === 'synthetic_reference'
        ? options.label.includes('Accompaniment')
          ? 'Expected degradation with polyphonic drone mix — illustrates single-voice tracker limitation.'
          : 'Measured on controlled synthetic waveform (not real human singing corpus).'
        : 'Measured on real audio recording against provided reference F0 track.',
  };
}

export function evaluatePitchBenchmark(method: 'pyin' | 'yin' = 'pyin'): PitchEvaluationMetrics[] {
  const presets = [
    'a3_220',
    'c4_vibrato',
    'bhupali_scale',
    'vocal_harmonics_noisy',
    'with_accompaniment',
  ] as const;

  return presets.map((preset) => {
    const sig = generateSyntheticReferenceSignal(preset, 16000);
    const dur = sig.samples.length / sig.sampleRate;
    const gt: PitchGroundTruthPoint[] = [];
    for (let t = 0.032; t < dur - 0.032; t += 0.032) {
      gt.push({ timeSec: Number(t.toFixed(3)), f0Hz: sig.groundTruthFn(t) });
    }
    return evaluateAgainstGroundTruth(sig.samples, sig.sampleRate, gt, {
      label: sig.label,
      method,
    });
  });
}

/**
 * Song-Singer Compatibility Calculator.
 * Supports:
 * 1) Full Hz range overlap (-6..+6 semitone transposition) when song pitchProfile is measured.
 * 2) Simple pitch-class alignment when song pitchProfile is unmeasured but tonicSa/keySignature is known.
 * 3) Honest unmeasured result when neither exists on the song record.
 */
export function computeSongSingerCompatibility(
  song: SongMaster,
  singer: SingerVocalProfile | null,
  overridePitchClass?: PitchClass | null
): SongSingerCompatibility | null {
  const activePc: PitchClass | null =
    overridePitchClass ??
    singer?.preferredPitchClass ??
    extractPitchClassFromNote(singer?.preferredSa) ??
    null;

  const hasValidRange = Boolean(singer && singer.lowHz > 0 && singer.highHz > singer.lowHz);
  if (!hasValidRange && !activePc) {
    return null;
  }

  // Treat admin-rejected song pitch profiles as unmeasured
  const activeSongProfile =
    song.pitchProfile && song.pitchProfile.reviewStatus !== 'rejected'
      ? song.pitchProfile
      : null;

  const singerConfirmedPc: PitchClass | null =
    singer?.preferredPitchClass ?? extractPitchClassFromNote(singer?.preferredSa) ?? null;

  const hasExplicitDifferentOverride = Boolean(
    overridePitchClass && singerConfirmedPc && overridePitchClass !== singerConfirmedPc
  );

  // Case 1: Full measured Hz vocal range comparison (unless user overrode pitch class in Recommendations)
  if (activeSongProfile && hasValidRange && singer && !hasExplicitDifferentOverride) {
    const songLow = activeSongProfile.minHz;
    const songHigh = activeSongProfile.maxHz;
    const songLowMidi = hzToMidi(songLow);
    const songHighMidi = hzToMidi(songHigh);
    const singerLowMidi = hzToMidi(singer.lowHz);
    const singerHighMidi = hzToMidi(singer.highHz);

    let bestShift = 0;
    let bestScore = -1;
    let bestOverlapPct = 0;

    for (let shift = -6; shift <= 6; shift++) {
      const tLow = songLowMidi + shift;
      const tHigh = songHighMidi + shift;
      const overlapLow = Math.max(tLow, singerLowMidi);
      const overlapHigh = Math.min(tHigh, singerHighMidi);
      const actualSpan = Math.max(0, tHigh - tLow);
      const overlapSemitones = Math.max(0, overlapHigh - overlapLow);
      const overlapPct =
        actualSpan < 0.05
          ? tLow >= singerLowMidi && tHigh <= singerHighMidi
            ? 100
            : 0
          : Math.min(100, (overlapSemitones / actualSpan) * 100);

      const shiftPenalty = Math.abs(shift) * 1.8;
      const score = Math.max(0, overlapPct - shiftPenalty);
      if (score > bestScore) {
        bestScore = score;
        bestShift = shift;
        bestOverlapPct = overlapPct;
      }
    }

    const transposedMinHz = Number(midiToHz(songLowMidi + bestShift).toFixed(1));
    const transposedMaxHz = Number(midiToHz(songHighMidi + bestShift).toFixed(1));

    const conf = activeSongProfile.confidence;
    const confidenceLevel: SongSingerCompatibility['confidence'] =
      activeSongProfile.reviewStatus === 'pending'
        ? conf >= 0.65
          ? 'moderate'
          : 'low'
        : conf >= 0.78
          ? 'high'
          : conf >= 0.55
            ? 'moderate'
            : 'low';

    const shiftLabel =
      bestShift === 0
        ? 'Original key fits comfortably'
        : `Transpose ${bestShift > 0 ? `+${bestShift}` : bestShift} semitone${Math.abs(bestShift) === 1 ? '' : 's'}`;

    const roundedScore = Math.round(Math.min(100, bestOverlapPct));
    const compatible = roundedScore >= 70;

    const limitations: string[] = [];
    if (activeSongProfile.reviewStatus === 'pending') {
      limitations.push('Song pitch profile is pending Admin Review verification.');
    }
    if (activeSongProfile.sourceType === 'curated_reference') {
      limitations.push(
        'Reference pitch span estimated from standard repertoire range; specific recordings may vary.'
      );
    }
    if (bestShift !== 0) {
      limitations.push(`Requires ${Math.abs(bestShift)}-semitone transposition from reference key.`);
    }

    return {
      compatible,
      score: roundedScore,
      confidence: confidenceLevel,
      mode: 'full_range',
      optimalTranspositionSemitones: bestShift,
      transposedMinHz,
      transposedMaxHz,
      registerOverlapPct: Number(bestOverlapPct.toFixed(1)),
      summary: `${shiftLabel} (${Math.round(bestOverlapPct)}% range overlap: ${hzToNoteName(transposedMinHz)}–${hzToNoteName(transposedMaxHz)} vs your ${hzToNoteName(singer.lowHz)}–${hzToNoteName(singer.highHz)}).`,
      limitations,
    };
  }

  // Case 2: Simple Pitch-Class key alignment (when full Hz range is not measured on song, or overridden)
  const songTonicPc =
    extractPitchClassFromNote(activeSongProfile?.tonicSa) ??
    extractPitchClassFromNote(song.tonicSa) ??
    extractPitchClassFromNote(song.keySignature);

  if (activePc && songTonicPc) {
    const dist = pitchClassDistanceSemitones(activePc, songTonicPc);
    // Signed shortest transposition to move the song tonic onto the singer's preferred pitch class
    const signedShift = ((pitchClassToSemitone(activePc) - pitchClassToSemitone(songTonicPc) + 18) % 12) - 6;
    const score =
      dist === 0 ? 100 : dist <= 1 ? 88 : dist <= 2 ? 78 : dist <= 3 ? 68 : dist <= 4 ? 58 : 45;
    return {
      compatible: dist <= 2,
      score,
      confidence: 'low',
      mode: 'pitch_class_only',
      optimalTranspositionSemitones: signedShift,
      transposedMinHz: null,
      transposedMaxHz: null,
      registerOverlapPct: null,
      summary:
        dist === 0
          ? `Key/pitch class matches your selected pitch (${activePc}).`
          : `Song reference pitch class (${songTonicPc}) is ${dist} semitone${dist === 1 ? '' : 's'} from your selected pitch (${activePc}); shift ${signedShift > 0 ? `+${signedShift}` : signedShift} st.`,
      limitations: [
        'Pitch-class alignment only — the song’s full vocal Hz span has not been measured yet.',
      ],
    };
  }

  // Case 3: Honestly unmeasured
  return {
    compatible: true,
    score: 0,
    confidence: 'unmeasured',
    mode: 'unmeasured',
    optimalTranspositionSemitones: 0,
    transposedMinHz: null,
    transposedMaxHz: null,
    registerOverlapPct: null,
    summary:
      'Song pitch range and tonic key have not been measured yet; compatibility cannot be verified acoustically.',
    limitations: [
      'Missing observed song pitch profile and reference key. Record or upload audio in Audio & Pitch Lab to measure.',
    ],
  };
}
