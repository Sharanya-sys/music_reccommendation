/**
 * PitchMatch — Reproducible Real Human Vocal Pitch Benchmark Runner
 *
 * Evaluates PitchMatch's `pyin-hmm-v2.0` and baseline `yin-acf-v1.1` engines
 * against real human singing recordings with ground-truth F0 annotations.
 *
 * Usage:
 *   npx tsx scripts/benchmark-human-audio.ts --dir /tmp/real_vocal_bench
 *
 * Also supports arbitrary local VocalSet / vocadito / CSV folders:
 *   npx tsx scripts/benchmark-human-audio.ts --wav path/to/file.wav --csv path/to/f0.csv --label "My Track"
 *
 * Note: Never fabricates metrics. Only reports files actually read and decoded.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  analyzePcmAudio,
  decodeWavPcm,
  evaluateAgainstGroundTruth,
  type PitchEvaluationMetrics,
  type PitchGroundTruthPoint,
} from '../src/engine/pitchAnalysis';

interface TrackSpec {
  id: string;
  label: string;
  voiceType: string;
  dataset: string;
  license: string;
  condition: string;
  wavPath: string;
  gtPath: string;
  gtFormat: 'csv_two_col' | 'tonas_four_col';
  resampleHz?: number;
  addNoiseSnrDb?: number;
  addHumAndDc?: boolean;
}

interface BenchmarkRow extends PitchEvaluationMetrics {
  id: string;
  dataset: string;
  license: string;
  voiceType: string;
  condition: string;
  durationSec: number;
  sampleRate: number;
  suggestedPitchClass: string;
  medianHz: number;
  minHz: number;
  maxHz: number;
  octaveJumpCount: number;
  confidence: number;
  voicedRatio: number;
  elapsedMs: number;
  noiseFloorRms: number | null;
  highPassApplied: boolean;
}

function loadCsvTwoCol(filePath: string): PitchGroundTruthPoint[] {
  const text = fs.readFileSync(filePath, 'utf8');
  const pts: PitchGroundTruthPoint[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(/[,\t\s]+/);
    if (cols.length < 2) continue;
    const t = Number(cols[0]);
    const f0 = Number(cols[1]);
    if (!Number.isFinite(t) || !Number.isFinite(f0)) continue;
    pts.push({ timeSec: t, f0Hz: f0 > 0 ? f0 : null });
  }
  return pts;
}

function loadTonasFourCol(filePath: string): PitchGroundTruthPoint[] {
  const text = fs.readFileSync(filePath, 'utf8');
  const pts: PitchGroundTruthPoint[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(/\s+/);
    if (cols.length < 4) continue;
    const t = Number(cols[0]);
    // Column 4 (index 3) is corrected/manual F0 in TONAS .f0.Corrected
    const f0 = Number(cols[3]);
    if (!Number.isFinite(t) || !Number.isFinite(f0)) continue;
    pts.push({ timeSec: t, f0Hz: f0 > 0 ? f0 : null });
  }
  return pts;
}

function readWavMaybeResampled(wavPath: string, targetRate?: number): {
  samples: Float32Array;
  sampleRate: number;
} {
  if (!targetRate) {
    const raw = new Uint8Array(fs.readFileSync(wavPath));
    return decodeWavPcm(raw);
  }
  const tmpOut = path.join('/tmp', `pm_bench_${process.pid}_${path.basename(wavPath)}`);
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', wavPath, '-ac', '1', '-ar', String(targetRate), '-c:a', 'pcm_s16le', tmpOut],
      { stdio: 'pipe' }
    );
    const raw = new Uint8Array(fs.readFileSync(tmpOut));
    return decodeWavPcm(raw);
  } finally {
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applyControlledPerturbation(
  samples: Float32Array,
  sampleRate: number,
  opts: { addNoiseSnrDb?: number; addHumAndDc?: boolean }
): Float32Array {
  const out = new Float32Array(samples.length);
  out.set(samples);

  if (opts.addNoiseSnrDb !== undefined) {
    let sigPow = 0;
    for (let i = 0; i < out.length; i++) sigPow += out[i] * out[i];
    const sigRms = Math.sqrt(sigPow / out.length);
    const noiseRms = sigRms / Math.pow(10, opts.addNoiseSnrDb / 20);
    const rng = mulberry32(20261228);
    for (let i = 0; i < out.length; i++) {
      // Box-Muller approximate zero-mean Gaussian
      const u1 = Math.max(1e-7, rng());
      const u2 = rng();
      const gauss = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      out[i] += gauss * noiseRms;
    }
  }

  if (opts.addHumAndDc) {
    for (let i = 0; i < out.length; i++) {
      const t = i / sampleRate;
      out[i] += 0.08 + 0.09 * Math.sin(2 * Math.PI * 50 * t);
    }
  }

  return out;
}

function runTrack(spec: TrackSpec, method: 'pyin' | 'yin'): BenchmarkRow {
  const gt =
    spec.gtFormat === 'tonas_four_col' ? loadTonasFourCol(spec.gtPath) : loadCsvTwoCol(spec.gtPath);
  const decoded = readWavMaybeResampled(spec.wavPath, spec.resampleHz);
  const samples =
    spec.addNoiseSnrDb !== undefined || spec.addHumAndDc
      ? applyControlledPerturbation(decoded.samples, decoded.sampleRate, {
          addNoiseSnrDb: spec.addNoiseSnrDb,
          addHumAndDc: spec.addHumAndDc,
        })
      : decoded.samples;

  const t0 = performance.now();
  const analysis = analyzePcmAudio(samples, decoded.sampleRate, {
    label: spec.label,
    sourceType: 'uploaded_audio',
    method,
  });
  const metrics = evaluateAgainstGroundTruth(samples, decoded.sampleRate, gt, {
    label: spec.label,
    method,
    sourceType: 'uploaded_audio',
  });
  const elapsedMs = Math.round(performance.now() - t0);

  return {
    ...metrics,
    id: spec.id,
    dataset: spec.dataset,
    license: spec.license,
    voiceType: spec.voiceType,
    condition: spec.condition,
    durationSec: analysis.durationSec,
    sampleRate: decoded.sampleRate,
    suggestedPitchClass: analysis.suggestedPitchClass ?? '—',
    medianHz: analysis.medianHz,
    minHz: analysis.minHz,
    maxHz: analysis.maxHz,
    octaveJumpCount: analysis.octaveJumpCount,
    confidence: analysis.confidence,
    voicedRatio: analysis.voicedRatio,
    elapsedMs,
    noiseFloorRms: analysis.diagnostics?.noiseFloorRms ?? null,
    highPassApplied: Boolean(analysis.diagnostics?.highPassApplied),
  };
}

function parseArg(name: string): string | null {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

function main() {
  const singleWav = parseArg('--wav');
  const singleCsv = parseArg('--csv');
  const dirArg = parseArg('--dir') ?? '/tmp/real_vocal_bench';

  const specs: TrackSpec[] = [];

  if (singleWav && singleCsv) {
    specs.push({
      id: 'custom_1',
      label: parseArg('--label') ?? path.basename(singleWav),
      voiceType: parseArg('--voice') ?? 'unspecified',
      dataset: parseArg('--dataset') ?? 'local_audio',
      license: 'user-provided',
      condition: 'clean_or_provided',
      wavPath: singleWav,
      gtPath: singleCsv,
      gtFormat: 'csv_two_col',
    });
  } else {
    const vocWav = path.join(dirArg, 'vocadito_1.wav');
    const vocCsv = path.join(dirArg, 'vocadito_1_f0.csv');
    if (fs.existsSync(vocWav) && fs.existsSync(vocCsv)) {
      specs.push(
        {
          id: 'vocadito_1_44k',
          label: 'vocadito_1 (Tagalog, Male S1, 44.1 kHz original)',
          voiceType: 'Male (S1, avg MIDI 50 / D3)',
          dataset: 'vocadito (Bittner et al., 2021)',
          license: 'CC-BY-4.0',
          condition: 'Real solo singing (untouched 44.1 kHz)',
          wavPath: vocWav,
          gtPath: vocCsv,
          gtFormat: 'csv_two_col',
        },
        {
          id: 'vocadito_1_16k',
          label: 'vocadito_1 (Tagalog, Male S1, 16 kHz resampled)',
          voiceType: 'Male (S1, avg MIDI 50 / D3)',
          dataset: 'vocadito (Bittner et al., 2021)',
          license: 'CC-BY-4.0',
          condition: 'Real solo singing (16 kHz mono)',
          wavPath: vocWav,
          gtPath: vocCsv,
          gtFormat: 'csv_two_col',
          resampleHz: 16000,
        },
        {
          id: 'vocadito_1_hum_dc',
          label: 'vocadito_1 + DC offset & 50 Hz mains hum',
          voiceType: 'Male (S1, avg MIDI 50 / D3)',
          dataset: 'vocadito (controlled perturbation)',
          license: 'CC-BY-4.0',
          condition: 'Real voice + 0.08 DC + 50 Hz hum (tests HP filter)',
          wavPath: vocWav,
          gtPath: vocCsv,
          gtFormat: 'csv_two_col',
          resampleHz: 16000,
          addHumAndDc: true,
        },
        {
          id: 'vocadito_1_snr15',
          label: 'vocadito_1 + 15 dB room noise',
          voiceType: 'Male (S1, avg MIDI 50 / D3)',
          dataset: 'vocadito (controlled perturbation)',
          license: 'CC-BY-4.0',
          condition: 'Real voice + Gaussian noise (SNR 15 dB)',
          wavPath: vocWav,
          gtPath: vocCsv,
          gtFormat: 'csv_two_col',
          resampleHz: 16000,
          addNoiseSnrDb: 15,
        },
        {
          id: 'vocadito_1_snr10',
          label: 'vocadito_1 + 10 dB room noise',
          voiceType: 'Male (S1, avg MIDI 50 / D3)',
          dataset: 'vocadito (controlled perturbation)',
          license: 'CC-BY-4.0',
          condition: 'Real voice + Gaussian noise (SNR 10 dB)',
          wavPath: vocWav,
          gtPath: vocCsv,
          gtFormat: 'csv_two_col',
          resampleHz: 16000,
          addNoiseSnrDb: 10,
        }
      );
    }

    const dcsParts: ReadonlyArray<{ part: string; voice: string }> = [
      { part: 'S1', voice: 'Female Soprano (S1)' },
      { part: 'A2', voice: 'Female Alto (A2)' },
      { part: 'T2', voice: 'Male Tenor (T2)' },
      { part: 'B2', voice: 'Male Bass (B2)' },
    ];
    for (const { part, voice } of dcsParts) {
      const dynWav = path.join(dirArg, 'dcs', `${part}_DYN.wav`);
      const csv = path.join(dirArg, 'dcs', `${part}_LRX.csv`);
      if (fs.existsSync(dynWav) && fs.existsSync(csv)) {
        specs.push({
          id: `dcs_${part}_dyn`,
          label: `DCS QuartetB Take04 ${part} (DYN mic)`,
          voiceType: voice,
          dataset: 'Dagstuhl ChoirSet (Rosenzweig et al., 2020)',
          license: 'CC-BY-4.0',
          condition: 'Real dynamic mic singing vs manual LRX F0',
          wavPath: dynWav,
          gtPath: csv,
          gtFormat: 'csv_two_col',
        });
      }
    }

    const tonasWav = path.join(dirArg, 'tonas', '01-D_AMairena.wav');
    const tonasF0 = path.join(dirArg, 'tonas', '01-D_AMairena.f0.Corrected');
    if (fs.existsSync(tonasWav) && fs.existsSync(tonasF0)) {
      specs.push({
        id: 'tonas_deblas_01',
        label: 'TONAS Deblas 01-D_AMairena',
        voiceType: 'Male Flamenco (a cappella)',
        dataset: 'TONAS (Gómez et al., 2014)',
        license: 'Academic research sample',
        condition: 'Real solo a cappella flamenco vs corrected F0',
        wavPath: tonasWav,
        gtPath: tonasF0,
        gtFormat: 'tonas_four_col',
      });
    }
  }

  if (specs.length === 0) {
    console.error(`No benchmark audio/ground-truth files found in ${dirArg}.`);
    console.error('Provide --wav <file.wav> --csv <f0.csv> or download samples into --dir.');
    process.exit(1);
  }

  const rows: BenchmarkRow[] = [];
  for (const spec of specs) {
    for (const method of ['pyin', 'yin'] as const) {
      try {
        rows.push(runTrack(spec, method));
      } catch (err) {
        console.error(
          JSON.stringify({
            id: spec.id,
            method,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    }
  }

  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2));
}

main();
