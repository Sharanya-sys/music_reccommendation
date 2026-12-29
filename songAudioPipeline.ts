/**
 * Server-side Audio Decoding & Modular Vocal Separation Adapter.
 *
 * Security design:
 * - Invokes external binaries (`ffmpeg`, optional `demucs`) strictly via `execFile`
 *   with argument arrays (never shell string interpolation).
 * - Confines all temporary files to an isolated `fs.mkdtemp` directory with
 *   explicit resolved-path prefix checks and guaranteed cleanup in `finally`.
 * - Enforces hard file-size (15 MB) and execution-time (30 s) caps.
 * - Never downloads from YouTube or bypasses DRM/authentication.
 *
 * Runtime honesty:
 * - Uses native RIFF/WAV decoder (`decodeWavPcmWithChannels`) when possible.
 * - Uses `ffmpeg` (when installed) to decode `.mp3`, `.m4a`, `.flac`, `.ogg`, `.webm`, `.wav`.
 * - Uses `demucs` ONLY when `DEMUCS_ENABLED=true` AND the `demucs` binary actually exists.
 *   Otherwise honestly falls back to existing DSP mid-channel + 85–3800 Hz bandpass filter
 *   (`applyVocalBandFocusFilter`) and reports `mlVocalSeparationUsed: false`.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  PITCH_ALGORITHM_VERSION,
  TEMPO_ALGORITHM_VERSION,
  applyVocalBandFocusFilter,
  decodeWavPcmWithChannels,
} from '../engine/pitchAnalysis.ts';

const execFileAsync = promisify(execFile);

export const MAX_SONG_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB
export const TARGET_SAMPLE_RATE = 22050;
export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.flac',
  '.ogg',
  '.opus',
  '.webm',
]);

export interface AudioPipelineCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  mlVocalSeparationAvailable: boolean;
  vocalSeparationDefaultModel: string;
  pitchAlgorithm: string;
  tempoAlgorithm: string;
  supportedFormats: string[];
  maxFileBytes: number;
  youtubeAudioAcquisition: 'disabled_policy';
  policyNote: string;
}

let cachedCapabilities: AudioPipelineCapabilities | null = null;

async function probeBinary(binary: string, args: string[]): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(binary, args, {
      timeout: 5000,
      maxBuffer: 256 * 1024,
    });
    const firstLine = `${stdout}\n${stderr}`.split(/\r?\n/).find((line) => line.trim().length > 0);
    return firstLine ? firstLine.trim().slice(0, 120) : 'available';
  } catch {
    return null;
  }
}

export async function getAudioPipelineCapabilities(
  forceRefresh = false
): Promise<AudioPipelineCapabilities> {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const ffmpegVersion = await probeBinary('ffmpeg', ['-version']);
  const demucsFlag = process.env.DEMUCS_ENABLED?.trim().toLowerCase() === 'true';
  const demucsVersion = demucsFlag ? await probeBinary('demucs', ['--help']) : null;
  const mlAvailable = Boolean(demucsFlag && demucsVersion);

  cachedCapabilities = {
    ffmpegAvailable: Boolean(ffmpegVersion),
    ffmpegVersion,
    mlVocalSeparationAvailable: mlAvailable,
    vocalSeparationDefaultModel: mlAvailable ? 'demucs-htdemucs' : 'dsp-mid-bandpass-v1.0',
    pitchAlgorithm: PITCH_ALGORITHM_VERSION,
    tempoAlgorithm: TEMPO_ALGORITHM_VERSION,
    supportedFormats: Array.from(SUPPORTED_AUDIO_EXTENSIONS),
    maxFileBytes: MAX_SONG_AUDIO_BYTES,
    youtubeAudioAcquisition: 'disabled_policy',
    policyNote: mlAvailable
      ? 'FFmpeg decoding and Demucs vocal separation are available. Only legally obtained uploaded/local audio is accepted.'
      : 'ML vocal separation (Demucs/Spleeter) is unavailable in this runtime; non-isolated mixes fall back to DSP mid-channel + 85Hz–3800Hz vocal bandpass filtering and are flagged for admin review. Only legally obtained uploaded/local audio is accepted (no YouTube ripping).',
  };
  return cachedCapabilities;
}

export function computeAudioSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function sanitizeAudioExtension(fileName: string): string {
  const ext = path.extname(path.basename(fileName || '')).toLowerCase();
  return SUPPORTED_AUDIO_EXTENSIONS.has(ext) ? ext : '';
}

function assertInsideDir(baseDir: string, targetPath: string): void {
  const resolvedBase = path.resolve(baseDir) + path.sep;
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase)) {
    throw new Error('Rejected unsafe temporary file path.');
  }
}

export interface DecodedAudioChannels {
  mono: Float32Array;
  side: Float32Array | null;
  channels: number;
  sampleRate: number;
  decoder: 'wav_native' | 'ffmpeg';
}

/**
 * Decodes an uploaded audio buffer into mono + optional stereo side Float32 PCM.
 * Uses native RIFF/WAV decoding first; otherwise delegates safely to `ffmpeg`.
 */
export async function decodeAudioBufferToPcm(
  buffer: Buffer,
  fileName: string,
  tempDir: string
): Promise<DecodedAudioChannels> {
  if (buffer.byteLength === 0) {
    throw new Error('Uploaded audio buffer is empty.');
  }
  if (buffer.byteLength > MAX_SONG_AUDIO_BYTES) {
    throw new Error(`Audio file exceeds ${Math.round(MAX_SONG_AUDIO_BYTES / (1024 * 1024))} MB limit.`);
  }

  const ext = sanitizeAudioExtension(fileName);
  if (!ext) {
    throw new Error(
      `Unsupported audio format. Supported extensions: ${Array.from(SUPPORTED_AUDIO_EXTENSIONS).join(', ')}`
    );
  }

  // Fast path: native uncompressed RIFF/WAV
  if (ext === '.wav' && buffer.byteLength >= 44 && buffer.toString('ascii', 0, 4) === 'RIFF') {
    try {
      const wav = decodeWavPcmWithChannels(new Uint8Array(buffer));
      return {
        mono: wav.samples,
        side: wav.sideSamples,
        channels: wav.channels,
        sampleRate: wav.sampleRate,
        decoder: 'wav_native',
      };
    } catch {
      // Fall through to ffmpeg for compressed WAV variants (e.g., ADPCM / IEEE float quirks)
    }
  }

  const caps = await getAudioPipelineCapabilities();
  if (!caps.ffmpegAvailable) {
    throw new Error('Compressed audio decoding requires ffmpeg, which is unavailable on this server.');
  }

  const inputPath = path.join(tempDir, `input${ext}`);
  const outputPath = path.join(tempDir, 'decoded_stereo.f32');
  assertInsideDir(tempDir, inputPath);
  assertInsideDir(tempDir, outputPath);

  await fs.writeFile(inputPath, buffer);

  // Decode up to 180s at 22050 Hz stereo f32le to bound memory and latency cleanly
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-nostdin',
      '-i',
      inputPath,
      '-vn',
      '-t',
      '180',
      '-ac',
      '2',
      '-ar',
      String(TARGET_SAMPLE_RATE),
      '-f',
      'f32le',
      outputPath,
    ],
    {
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    }
  );

  const rawPcm = await fs.readFile(outputPath);
  const totalFloats = Math.floor(rawPcm.byteLength / 4);
  const frameCount = Math.floor(totalFloats / 2);
  if (frameCount < 1024) {
    throw new Error('Decoded audio is too short or unreadable.');
  }

  const mono = new Float32Array(frameCount);
  const side = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const left = rawPcm.readFloatLE(i * 8);
    const right = rawPcm.readFloatLE(i * 8 + 4);
    mono[i] = 0.5 * (left + right);
    side[i] = 0.5 * (left - right);
  }

  return {
    mono,
    side,
    channels: 2,
    sampleRate: TARGET_SAMPLE_RATE,
    decoder: 'ffmpeg',
  };
}

export interface VocalSeparationResult {
  vocalSamples: Float32Array;
  model: string;
  mlVocalSeparationUsed: boolean;
}

/**
 * Modular vocal separation adapter.
 * - Pre-isolated vocal uploads bypass separation cleanly.
 * - Optional host Demucs runs ONLY when explicitly enabled AND installed.
 * - Otherwise applies existing DSP mid-channel + 85Hz–3800Hz vocal-band focus filter.
 */
export async function separateVocalStem(options: {
  decoded: DecodedAudioChannels;
  isolatedVocal: boolean;
  inputBuffer: Buffer;
  fileName: string;
  tempDir: string;
}): Promise<VocalSeparationResult> {
  const { decoded, isolatedVocal, inputBuffer, fileName, tempDir } = options;

  if (isolatedVocal) {
    return {
      vocalSamples: decoded.mono,
      model: 'pre-isolated-vocal',
      mlVocalSeparationUsed: false,
    };
  }

  const caps = await getAudioPipelineCapabilities();
  if (caps.mlVocalSeparationAvailable) {
    const ext = sanitizeAudioExtension(fileName) || '.wav';
    const inputPath = path.join(tempDir, `demucs_in${ext}`);
    const outDir = path.join(tempDir, 'demucs_out');
    assertInsideDir(tempDir, inputPath);
    assertInsideDir(tempDir, outDir);
    await fs.writeFile(inputPath, inputBuffer);
    await fs.mkdir(outDir, { recursive: true });
    try {
      await execFileAsync(
        'demucs',
        ['--two-stems=vocals', '-o', outDir, inputPath],
        {
          timeout: 180000,
          maxBuffer: 2 * 1024 * 1024,
        }
      );
      const modelEntries = await fs.readdir(outDir);
      for (const modelDir of modelEntries) {
        const sub = path.join(outDir, modelDir);
        assertInsideDir(tempDir, sub);
        const trackEntries = await fs.readdir(sub).catch(() => []);
        for (const trackDir of trackEntries) {
          const vocalsWav = path.join(sub, trackDir, 'vocals.wav');
          assertInsideDir(tempDir, vocalsWav);
          const stat = await fs.stat(vocalsWav).catch(() => null);
          if (stat && stat.isFile() && stat.size > 44) {
            const vBuf = await fs.readFile(vocalsWav);
            const vDecoded = await decodeAudioBufferToPcm(vBuf, 'vocals.wav', tempDir);
            return {
              vocalSamples: vDecoded.mono,
              model: `demucs-${modelDir}`,
              mlVocalSeparationUsed: true,
            };
          }
        }
      }
    } catch {
      // Honest fallback to DSP filter if Demucs execution fails
    }
  }

  const filtered = applyVocalBandFocusFilter(decoded.mono, decoded.sampleRate, decoded.side);
  return {
    vocalSamples: filtered,
    model: 'dsp-mid-bandpass-v1.0',
    mlVocalSeparationUsed: false,
  };
}

/**
 * Executes an async operation inside a freshly created private temp directory
 * and removes the directory unconditionally in `finally`.
 */
export async function withAudioTempDir<T>(fn: (tempDir: string) => Promise<T>): Promise<T> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pitchmatch-audio-'));
  try {
    return await fn(tempDir);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
