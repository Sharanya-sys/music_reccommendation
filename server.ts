import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  analyzePcmAudio,
  applyVocalBandFocusFilter,
  decodeWavPcmWithChannels,
  evaluatePitchBenchmark,
  PITCH_ALGORITHM_COMPARISON,
  PITCH_ALGORITHM_VERSION,
} from './src/engine/pitchAnalysis.ts';
import { RECOMMENDATION_ALGORITHM_VERSION } from './src/engine/recommendationEngine.ts';
import { classifyYouTubeUrl } from './src/engine/dataValidation.ts';
import { CATALOG_COUNTS, FULL_SONG_CATALOG } from './src/data/catalog.ts';
import { EVENT_TAXONOMY } from './src/data/eventTaxonomy.ts';

import { findDuplicateSong } from './src/engine/datasetQuality.ts';
import {
  fetchExternalWithPolicy,
  getExternalApiStats,
  registerExternalProvider,
  type ExternalCandidateRecord,
  type CacheStatus,
} from './src/server/externalClient.ts';
import { analyzeSongPcmPair } from './src/engine/songAudioAnalysis.ts';
import {
  computeAudioSha256,
  decodeAudioBufferToPcm,
  getAudioPipelineCapabilities,
  MAX_SONG_AUDIO_BYTES,
  sanitizeAudioExtension,
  separateVocalStem,
  withAudioTempDir,
} from './src/server/songAudioPipeline.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function attachDuplicateMetadata<T extends { songName: string; artist: string }>(
  item: T,
  languageHint = 'Unknown'
): T & { duplicateMatchId: string | null; duplicateMatchTitle: string | null } {
  const dup = findDuplicateSong(
    { songName: item.songName, artist: item.artist, language: languageHint },
    FULL_SONG_CATALOG
  );
  return {
    ...item,
    duplicateMatchId: dup?.songId ?? null,
    duplicateMatchTitle: dup?.songName ?? null,
  };
}

async function searchMusicBrainzApi(
  q: string,
  artist?: string
): Promise<{ candidates: ExternalCandidateRecord[]; cacheStatus: CacheStatus; error?: string; status: number }> {
  const queryParts = [`recording:"${q.replace(/"/g, '')}"`];
  if (artist) queryParts.push(`artist:"${artist.replace(/"/g, '')}"`);
  const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(queryParts.join(' AND '))}&fmt=json&limit=8`;

  const resp = await fetchExternalWithPolicy(url, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    return {
      candidates: [],
      cacheStatus: resp.cacheStatus,
      status: resp.status,
      error: `MusicBrainz service returned HTTP ${resp.status}. Core recommendations continue working offline.`,
    };
  }
  const data = JSON.parse(resp.body) as {
    recordings?: Array<{
      id: string;
      title: string;
      length?: number;
      'first-release-date'?: string;
      'artist-credit'?: Array<{ name?: string; artist?: { name?: string } }>;
      releases?: Array<{ id?: string; title?: string; date?: string }>;
      tags?: Array<{ name?: string }>;
    }>;
  };
  const fetchedAt = new Date().toISOString();
  const candidates: ExternalCandidateRecord[] = (data.recordings ?? []).map((rec) => {
    const artistNames = (rec['artist-credit'] ?? [])
      .map((ac) => ac.name || ac.artist?.name)
      .filter((n): n is string => Boolean(n));
    const releaseTitle = rec.releases?.[0]?.title ?? null;
    const rawDate = rec['first-release-date'] || rec.releases?.[0]?.date || '';
    const yearMatch = /^(\d{4})/.exec(rawDate);
    const sourceUrl = `https://musicbrainz.org/recording/${rec.id}`;
    return {
      provider: 'musicbrainz',
      externalId: rec.id,
      mbid: rec.id,
      songName: rec.title,
      artist: artistNames.join(', ') || 'Unknown Artist',
      albumOrMovie: releaseTitle,
      releaseYear: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
      durationSec: rec.length ? Math.round(rec.length / 1000) : null,
      imageUrl: null,
      imageSource: null,
      tags: (rec.tags ?? []).map((t) => t.name).filter((n): n is string => Boolean(n)),
      sourceUrl,
      provenance: {
        provider: 'MusicBrainz WS/2',
        sourceUrl,
        fetchedAt,
        verified: false,
        cacheStatus: resp.cacheStatus,
      },
    };
  });
  return { candidates, cacheStatus: resp.cacheStatus, status: 200 };
}

async function searchItunesApi(
  q: string,
  artist?: string,
  country = 'IN'
): Promise<{ candidates: ExternalCandidateRecord[]; cacheStatus: CacheStatus; error?: string; status: number }> {
  const safeCountry = /^[A-Z]{2}$/.test(country.toUpperCase()) ? country.toUpperCase() : 'IN';
  const term = artist ? `${q} ${artist}` : q;
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${safeCountry}&entity=song&limit=6`;

  const resp = await fetchExternalWithPolicy(url, {
    headers: { Accept: 'application/json' },
  });
  if (resp.status === 429 || resp.status === 403) {
    return {
      candidates: [],
      cacheStatus: resp.cacheStatus,
      status: 429,
      error: `Apple iTunes Search API temporarily rate-limited this request (HTTP ${resp.status}). Please retry shortly.`,
    };
  }
  if (!resp.ok) {
    return {
      candidates: [],
      cacheStatus: resp.cacheStatus,
      status: resp.status,
      error: `iTunes Search API returned HTTP ${resp.status}.`,
    };
  }
  const data = JSON.parse(resp.body) as {
    results?: Array<{
      trackId?: number;
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      releaseDate?: string;
      trackTimeMillis?: number;
      artworkUrl100?: string;
      trackViewUrl?: string;
      primaryGenreName?: string;
    }>;
  };
  const fetchedAt = new Date().toISOString();
  const candidates: ExternalCandidateRecord[] = (data.results ?? []).map((tr) => {
    let imageUrl: string | null = null;
    if (typeof tr.artworkUrl100 === 'string') {
      try {
        const parsed = new URL(tr.artworkUrl100);
        if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase().endsWith('.mzstatic.com')) {
          imageUrl = tr.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x600bb.$1');
        }
      } catch {
        imageUrl = null;
      }
    }
    const yearMatch = typeof tr.releaseDate === 'string' ? /^(\d{4})/.exec(tr.releaseDate) : null;
    const sourceUrl =
      typeof tr.trackViewUrl === 'string' && tr.trackViewUrl.startsWith('https://music.apple.com/')
        ? tr.trackViewUrl
        : `https://itunes.apple.com/search?term=${encodeURIComponent(term)}`;
    return {
      provider: 'itunes',
      externalId: tr.trackId ? String(tr.trackId) : `${tr.trackName ?? 'track'}_${tr.artistName ?? ''}`,
      mbid: null,
      songName: typeof tr.trackName === 'string' ? tr.trackName : '',
      artist: typeof tr.artistName === 'string' ? tr.artistName : '',
      albumOrMovie: typeof tr.collectionName === 'string' ? tr.collectionName : null,
      releaseYear: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
      durationSec:
        typeof tr.trackTimeMillis === 'number' && tr.trackTimeMillis > 0
          ? Math.round(tr.trackTimeMillis / 1000)
          : null,
      imageUrl,
      imageSource: tr.trackId ? `Apple iTunes Search API (trackId ${tr.trackId})` : null,
      tags: typeof tr.primaryGenreName === 'string' && tr.primaryGenreName ? [tr.primaryGenreName] : [],
      sourceUrl,
      provenance: {
        provider: 'Apple iTunes Search API',
        sourceUrl,
        fetchedAt,
        verified: false,
        cacheStatus: resp.cacheStatus,
      },
    };
  });
  return { candidates, cacheStatus: resp.cacheStatus, status: 200 };
}

// Register active providers (keep architecture open for future licensed/regional providers; JioSaavn deferred)
registerExternalProvider({
  id: 'musicbrainz',
  label: 'MusicBrainz WS/2',
  enabled: true,
  search: async ({ q, artist }) => {
    const r = await searchMusicBrainzApi(q, artist);
    return { candidates: r.candidates, cacheStatus: r.cacheStatus, error: r.error };
  },
});

registerExternalProvider({
  id: 'itunes',
  label: 'Apple iTunes Search API',
  enabled: true,
  search: async ({ q, artist, country }) => {
    const r = await searchItunesApi(q, artist, country);
    return { candidates: r.candidates, cacheStatus: r.cacheStatus, error: r.error };
  },
});

function detectScriptLanguage(text: string): string {
  if (/[\u0C80-\u0CFF]/.test(text)) return 'Kannada';
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi / Sanskrit (Devanagari)';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'Tamil';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'Malayalam';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'Telugu';
  return 'Latin / Transliterated';
}

export async function createApp() {
  const app = express();
  // Route-specific 22mb body limit so 15MB raw WAV files encoded in base64 (~20MB)
  // reach the explicit decoded byte-size check instead of failing early with HTTP 413.
  app.post('/api/audio/analyze-wav', express.json({ limit: '22mb' }), (req, res) => {
    const { base64Wav, label, manualTonicSa, method, sourceType, vocalFocus, mode } = (req.body ?? {}) as {
      base64Wav?: string;
      label?: string;
      manualTonicSa?: string | null;
      method?: 'pyin' | 'yin';
      sourceType?: 'uploaded_audio' | 'microphone';
      vocalFocus?: boolean;
      mode?: 'vocal' | 'song';
    };

    if (!base64Wav || typeof base64Wav !== 'string') {
      res.status(400).json({ error: 'base64Wav payload is required.' });
      return;
    }

    try {
      const cleanBase64 = base64Wav.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.byteLength > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'WAV payload exceeds 15MB maximum file size.' });
        return;
      }
      const decoded = decodeWavPcmWithChannels(new Uint8Array(buf));
      const useVocalFocus = Boolean(vocalFocus);
      const processedSamples = useVocalFocus
        ? applyVocalBandFocusFilter(decoded.samples, decoded.sampleRate, decoded.sideSamples)
        : decoded.samples;
      const analysis = analyzePcmAudio(processedSamples, decoded.sampleRate, {
        label: (label || 'Uploaded WAV Recording').slice(0, 140),
        sourceType: sourceType === 'microphone' ? 'microphone' : 'uploaded_audio',
        manualTonicSa: manualTonicSa || null,
        method: method === 'yin' ? 'yin' : 'pyin',
        mode: mode === 'song' ? 'song' : 'vocal',
      });
      res.json({
        analysis,
        preprocessing: {
          channels: decoded.channels,
          vocalFocusDspApplied: useVocalFocus,
          mlSourceSeparationUsed: false,
          note: useVocalFocus
            ? 'Linear DSP stereo center focus & 110Hz–3200Hz 4th-order Butterworth vocal-band filter applied (NOT ML source separation like Demucs/Spleeter).'
            : 'No pre-filter applied. ML source separation (Demucs/Spleeter) is unavailable in this Node runtime.',
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to decode and analyze WAV audio.',
      });
    }
  });

  // Single-song / bulk-item automatic vocal pitch + tempo analysis endpoint.
  // Accepts legally obtained uploaded audio only (no YouTube ripping / URL fetching).
  app.post('/api/audio/analyze-song', express.json({ limit: '22mb' }), async (req, res) => {
    const body = (req.body ?? {}) as {
      songId?: string;
      songName?: string;
      singerCombination?: string;
      fileName?: string;
      base64Audio?: string;
      isolatedVocal?: boolean;
      method?: 'pyin' | 'yin';
      manualTonicSa?: string | null;
      existingFingerprint?: string | null;
      existingReviewStatus?: 'pending' | 'verified' | 'rejected' | null;
      overwriteVerified?: boolean;
    };

    const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
    if (!songId || !/^[a-zA-Z0-9_-]{1,128}$/.test(songId)) {
      res.status(400).json({ error: 'Valid songId (alphanumeric, hyphen, underscore) is required.' });
      return;
    }

    const fileName = typeof body.fileName === 'string' ? path.basename(body.fileName.trim()) : '';
    if (!fileName || !sanitizeAudioExtension(fileName)) {
      res.status(400).json({
        error: 'Supported audio fileName (.wav, .mp3, .m4a, .aac, .flac, .ogg, .opus, .webm) is required.',
      });
      return;
    }

    if (!body.base64Audio || typeof body.base64Audio !== 'string') {
      res.status(400).json({ error: 'base64Audio payload is required.' });
      return;
    }

    // Protect existing verified pitch profiles unless explicitly overridden
    if (body.existingReviewStatus === 'verified' && !body.overwriteVerified) {
      res.status(409).json({
        error: 'Existing song pitch profile is already verified. Enable overwrite to reanalyse.',
        code: 'VERIFIED_PROFILE_PROTECTED',
      });
      return;
    }

    try {
      const cleanBase64 = body.base64Audio.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.byteLength === 0) {
        res.status(400).json({ error: 'Decoded audio payload is empty.' });
        return;
      }
      if (buf.byteLength > MAX_SONG_AUDIO_BYTES) {
        res.status(413).json({
          error: `Audio payload exceeds ${Math.round(MAX_SONG_AUDIO_BYTES / (1024 * 1024))}MB maximum file size.`,
        });
        return;
      }

      const audioFingerprint = computeAudioSha256(buf);
      if (
        body.existingFingerprint &&
        typeof body.existingFingerprint === 'string' &&
        body.existingFingerprint.trim().toLowerCase() === audioFingerprint &&
        !body.overwriteVerified
      ) {
        res.json({
          songId,
          status: 'skipped_unchanged',
          skippedUnchanged: true,
          audioFingerprint,
          pitchProfile: null,
          report: {
            message: 'Audio SHA-256 fingerprint matches the already analyzed recording; skipped.',
          },
        });
        return;
      }

      const isolatedVocal = Boolean(body.isolatedVocal);
      const output = await withAudioTempDir(async (tempDir) => {
        const decoded = await decodeAudioBufferToPcm(buf, fileName, tempDir);
        const sep = await separateVocalStem({
          decoded,
          isolatedVocal,
          inputBuffer: buf,
          fileName,
          tempDir,
        });
        const analysis = analyzeSongPcmPair({
          fullMixSamples: decoded.mono,
          vocalSamples: sep.vocalSamples,
          sampleRate: decoded.sampleRate,
          label: (body.songName ? `${body.songName} (${fileName})` : fileName).slice(0, 120),
          songId,
          singerCombination: body.singerCombination ?? null,
          audioSource: `upload:${fileName}`.slice(0, 120),
          audioFingerprint,
          vocalSeparationModel: sep.model,
          mlVocalSeparationUsed: sep.mlVocalSeparationUsed,
          isolatedVocal,
          method: body.method === 'yin' ? 'yin' : 'pyin',
          manualTonicSa: body.manualTonicSa || null,
        });
        return { analysis, decoder: decoded.decoder, channels: decoded.channels, sep };
      });

      res.json({
        songId,
        status: output.analysis.status,
        skippedUnchanged: false,
        audioFingerprint,
        pitchProfile: output.analysis.pitchProfile,
        error: output.analysis.error,
        report: {
          decoder: output.decoder,
          channels: output.channels,
          durationSec: output.analysis.durationSec,
          voicedFrameCount: output.analysis.voicedFrameCount,
          totalFrameCount: output.analysis.totalFrameCount,
          octaveJumpCount: output.analysis.octaveJumpCount,
          vocalSeparationModel: output.sep.model,
          mlVocalSeparationUsed: output.sep.mlVocalSeparationUsed,
          pitchAlgorithm: output.analysis.pitchAlgorithm,
          tempoAlgorithm: output.analysis.tempoAlgorithm,
          notes: output.analysis.notes,
        },
      });
    } catch (err) {
      res.status(400).json({
        songId,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Unable to decode and analyze song audio.',
      });
    }
  });

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/audio/capabilities', async (_req, res) => {
    const caps = await getAudioPipelineCapabilities();
    res.json(caps);
  });

  app.get('/api/audio/bulk-status', async (_req, res) => {
    const caps = await getAudioPipelineCapabilities();
    const totalSongs = FULL_SONG_CATALOG.length;
    res.json({
      totalSongs,
      localAudioFilesAvailable: 0,
      awaitingAudio: totalSongs,
      ffmpegAvailable: caps.ffmpegAvailable,
      mlVocalSeparationAvailable: caps.mlVocalSeparationAvailable,
      vocalSeparationDefaultModel: caps.vocalSeparationDefaultModel,
      pitchAlgorithm: caps.pitchAlgorithm,
      tempoAlgorithm: caps.tempoAlgorithm,
      youtubeAudioAcquisition: caps.youtubeAudioAcquisition,
      note: 'No local song audio files are bundled in the repository. Upload legally obtained song recordings or isolated vocal stems in Admin Review to run single-song or bulk analysis.',
    });
  });

  app.get('/api/health', (_req, res) => {
    const geminiReady = Boolean(getGeminiClient());
    const ytKeyReady = Boolean(process.env.YOUTUBE_API_KEY?.trim());
    res.json({
      status: 'ok',
      service: 'PitchMatch Backend',
      geminiConfigured: geminiReady,
      youtubeDataApiConfigured: ytKeyReady,
      mlSourceSeparationAvailable: false,
      recommendationAlgorithm: RECOMMENDATION_ALGORITHM_VERSION,
      pitchAlgorithm: PITCH_ALGORITHM_VERSION,
      seedSongCount: CATALOG_COUNTS.seedSongs,
      totalCatalogSongCount: CATALOG_COUNTS.totalSongs,
      eventCategoryCount: EVENT_TAXONOMY.length,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/catalog/summary', (_req, res) => {
    res.json({
      seedSongCount: CATALOG_COUNTS.seedSongs,
      expandedSongCount: CATALOG_COUNTS.expandedSongs,
      totalCatalogSongCount: CATALOG_COUNTS.totalSongs,
      eventCategories: EVENT_TAXONOMY.length,
      subEvents: EVENT_TAXONOMY.reduce((acc, ev) => acc + ev.subEvents.length, 0),
    });
  });

  // Honest Pitch Benchmark Self-Test Endpoint (synthetic waveforms only — labeled clearly)
  app.get('/api/audio/benchmark', (_req, res) => {
    try {
      const pyinMetrics = evaluatePitchBenchmark('pyin');
      const yinMetrics = evaluatePitchBenchmark('yin');
      res.json({
        scope: 'controlled_synthetic_dsp_only',
        disclaimer:
          'These metrics measure DSP accuracy on deterministic synthetic waveforms (including added noise and drone accompaniment). They do NOT measure real-world human singing accuracy on VocalSet or MIR-1K.',
        comparison: PITCH_ALGORITHM_COMPARISON,
        pyin: pyinMetrics,
        yin: yinMetrics,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to execute pitch benchmark.',
      });
    }
  });

  // External API health, cache & rate-limit metrics (JioSaavn intentionally not enabled)
  app.get('/api/external/status', (_req, res) => {
    res.json(getExternalApiStats());
  });

  // Unified discovery across registered active providers (MusicBrainz + Apple iTunes)
  app.get('/api/external/discover', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 140);
    const artist = String(req.query.artist ?? '').trim().slice(0, 100);
    const country = String(req.query.country ?? 'IN').trim().toUpperCase();
    const languageHint = String(req.query.language ?? 'Unknown').trim().slice(0, 48);
    const requestedProviders = String(req.query.providers ?? 'musicbrainz,itunes')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (!q) {
      res.status(400).json({ error: 'Query parameter "q" (song title) is required.' });
      return;
    }

    const active = requestedProviders.filter((p) => p === 'musicbrainz' || p === 'itunes');
    if (active.length === 0) {
      res.status(400).json({ error: 'No enabled providers requested. Supported: musicbrainz, itunes.' });
      return;
    }

    const providerReports: Record<string, { count: number; cacheStatus: CacheStatus; error: string | null }> = {};
    const combined: Array<ExternalCandidateRecord & { duplicateMatchId: string | null; duplicateMatchTitle: string | null }> = [];
    const seenKeys = new Set<string>();

    await Promise.all(
      active.map(async (provider) => {
        try {
          if (provider === 'musicbrainz') {
            const r = await searchMusicBrainzApi(q, artist || undefined);
            providerReports.musicbrainz = {
              count: r.candidates.length,
              cacheStatus: r.cacheStatus,
              error: r.error ?? null,
            };
            for (const c of r.candidates) {
              const key = `${c.provider}:${c.externalId}`;
              if (seenKeys.has(key)) continue;
              seenKeys.add(key);
              combined.push(attachDuplicateMetadata(c, languageHint));
            }
          } else if (provider === 'itunes') {
            const r = await searchItunesApi(q, artist || undefined, country);
            providerReports.itunes = {
              count: r.candidates.length,
              cacheStatus: r.cacheStatus,
              error: r.error ?? null,
            };
            for (const c of r.candidates) {
              const key = `${c.provider}:${c.externalId}`;
              if (seenKeys.has(key)) continue;
              seenKeys.add(key);
              combined.push(attachDuplicateMetadata(c, languageHint));
            }
          }
        } catch (err) {
          providerReports[provider] = {
            count: 0,
            cacheStatus: 'bypass',
            error: err instanceof Error ? err.message : `${provider} lookup failed.`,
          };
        }
      })
    );

    res.json({
      query: { q, artist: artist || null, country, providers: active },
      candidates: combined,
      providers: providerReports,
      fetchedAt: new Date().toISOString(),
    });
  });

  // External Metadata: MusicBrainz Recording Search
  app.get('/api/external/musicbrainz', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 140);
    const artist = String(req.query.artist ?? '').trim().slice(0, 100);
    const languageHint = String(req.query.language ?? 'Unknown').trim().slice(0, 48);
    if (!q) {
      res.status(400).json({ error: 'Query parameter "q" (song title) is required.' });
      return;
    }

    try {
      const r = await searchMusicBrainzApi(q, artist || undefined);
      if (r.error) {
        res.status(502).json({ error: r.error, provider: 'musicbrainz', cacheStatus: r.cacheStatus });
        return;
      }
      const candidates = r.candidates.map((c) => ({
        ...attachDuplicateMetadata(c, languageHint),
        sourceName: 'MusicBrainz',
      }));
      res.json({
        candidates,
        source: 'MusicBrainz WS/2',
        cacheStatus: r.cacheStatus,
        provenance: {
          provider: 'MusicBrainz WS/2',
          fetchedAt: new Date().toISOString(),
          verified: false,
          cacheStatus: r.cacheStatus,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'MusicBrainz lookup failed.',
        provider: 'musicbrainz',
      });
    }
  });

  // External Metadata: Wikidata Entity Search
  app.get('/api/external/wikidata', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 140);
    if (!q) {
      res.status(400).json({ error: 'Query parameter "q" is required.' });
      return;
    }

    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&format=json&limit=6`;
    try {
      const response = await fetchExternalWithPolicy(url, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        res.status(502).json({ error: `Wikidata API returned HTTP ${response.status}.` });
        return;
      }
      const data = JSON.parse(response.body) as {
        search?: Array<{
          id: string;
          label?: string;
          description?: string;
          concepturi?: string;
        }>;
      };
      res.json({
        entities: (data.search ?? []).map((e) => ({
          id: e.id,
          label: e.label ?? e.id,
          description: e.description ?? '',
          url: e.concepturi ?? `https://www.wikidata.org/wiki/${e.id}`,
        })),
        source: 'Wikidata API',
        cacheStatus: response.cacheStatus,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Wikidata lookup failed.',
      });
    }
  });

  // External Lyrics: LRCLIB Search
  app.get('/api/external/lrclib', async (req, res) => {
    const track = String(req.query.track ?? '').trim().slice(0, 140);
    const artist = String(req.query.artist ?? '').trim().slice(0, 100);
    if (!track) {
      res.status(400).json({ error: 'Query parameter "track" is required.' });
      return;
    }

    const params = new URLSearchParams({ track_name: track });
    if (artist) params.set('artist_name', artist);
    const url = `https://lrclib.net/api/search?${params.toString()}`;

    try {
      const response = await fetchExternalWithPolicy(url, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        res.status(502).json({ error: `LRCLIB returned HTTP ${response.status}.` });
        return;
      }
      const records = JSON.parse(response.body) as Array<{
        id: number;
        trackName: string;
        artistName: string;
        albumName?: string;
        duration?: number;
        instrumental?: boolean;
        plainLyrics?: string;
        syncedLyrics?: string;
      }>;
      res.json({
        results: (records ?? []).slice(0, 5).map((r) => ({
          id: r.id,
          trackName: r.trackName,
          artistName: r.artistName,
          albumName: r.albumName ?? null,
          duration: r.duration ?? null,
          instrumental: Boolean(r.instrumental),
          plainLyrics: r.plainLyrics ?? '',
          sourceUrl: `https://lrclib.net/api/get/${r.id}`,
        })),
        source: 'LRCLIB',
        cacheStatus: response.cacheStatus,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'LRCLIB lookup failed.',
      });
    }
  });

  // External Verification: Direct YouTube Recording URL via YouTube oEmbed API
  // Strictly rejects search pages, playlists, channels, and non-YouTube domains before any fetch.
  const ALLOWED_YT_THUMB_HOSTS = new Set([
    'i.ytimg.com',
    'i1.ytimg.com',
    'i2.ytimg.com',
    'i3.ytimg.com',
    'i4.ytimg.com',
    'img.youtube.com',
  ]);
  const MBID_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  app.get('/api/external/verify-youtube', async (req, res) => {
    const rawUrl = String(req.query.url ?? '').trim();
    const check = classifyYouTubeUrl(rawUrl);
    if (check.kind !== 'direct_recording' || !check.normalizedUrl) {
      res.status(400).json({
        verified: false,
        kind: check.kind,
        error: check.note,
      });
      return;
    }

    const oembedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      check.normalizedUrl
    )}&format=json`;

    try {
      const response = await fetchExternalWithPolicy(oembedEndpoint, {
        headers: { Accept: 'application/json' },
      });
      if (response.status === 404 || response.status === 401 || response.status === 403) {
        res.status(404).json({
          verified: false,
          normalizedUrl: check.normalizedUrl,
          error: `YouTube oEmbed could not confirm this recording (HTTP ${response.status} — video may be private, removed, or embedding disabled).`,
        });
        return;
      }
      if (!response.ok) {
        res.status(502).json({
          verified: false,
          normalizedUrl: check.normalizedUrl,
          error: `YouTube oEmbed returned HTTP ${response.status}.`,
        });
        return;
      }
      const data = JSON.parse(response.body) as {
        title?: string;
        author_name?: string;
        author_url?: string;
        thumbnail_url?: string;
      };

      let verifiedThumbnailUrl: string | null = null;
      if (typeof data.thumbnail_url === 'string' && data.thumbnail_url.trim()) {
        try {
          const thumbParsed = new URL(data.thumbnail_url.trim());
          if (
            thumbParsed.protocol === 'https:' &&
            ALLOWED_YT_THUMB_HOSTS.has(thumbParsed.hostname.toLowerCase())
          ) {
            verifiedThumbnailUrl = thumbParsed.toString();
          }
        } catch {
          verifiedThumbnailUrl = null;
        }
      }

      res.json({
        verified: true,
        normalizedUrl: check.normalizedUrl,
        title: typeof data.title === 'string' ? data.title.slice(0, 200) : null,
        authorName: typeof data.author_name === 'string' ? data.author_name.slice(0, 140) : null,
        thumbnailUrl: verifiedThumbnailUrl,
        imageSource: verifiedThumbnailUrl ? 'YouTube oEmbed thumbnail' : null,
        verificationSource: 'youtube_oembed',
        cacheStatus: response.cacheStatus,
        verifiedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        verified: false,
        normalizedUrl: check.normalizedUrl,
        error: err instanceof Error ? err.message : 'YouTube verification request failed.',
      });
    }
  });

  // Authorized YouTube Recording Discovery via YouTube Data API v3 ONLY (never scrapes YouTube HTML).
  // When YOUTUBE_API_KEY is not configured, returns honest manual-assisted instructions + oEmbed workflow.
  app.get('/api/external/youtube-search', async (req, res) => {
    const title = String(req.query.q ?? '').trim().slice(0, 120);
    const artist = String(req.query.artist ?? '').trim().slice(0, 100);
    const language = String(req.query.language ?? '').trim().slice(0, 40);
    const album = String(req.query.album ?? '').trim().slice(0, 100);

    if (!title) {
      res.status(400).json({ error: 'Query parameter "q" (song title) is required.' });
      return;
    }

    const queryParts = [title, artist, language, album, 'official audio'].filter(Boolean);
    const searchQuery = queryParts.join(' ').trim();
    const ytKey = process.env.YOUTUBE_API_KEY?.trim();

    if (!ytKey) {
      res.json({
        configured: false,
        provider: 'youtube_data_api_v3',
        scrapingUsed: false,
        results: [],
        manualAssist: {
          searchQuery,
          recommendedWorkflow:
            'Look up the official recording using your browser, copy its direct https://www.youtube.com/watch?v=... link, paste it below, and run Verify YT (uses official YouTube oEmbed HTTP check).',
          note: 'YOUTUBE_API_KEY is not configured on this server. PitchMatch never scrapes YouTube search pages or fabricates watch URLs.',
        },
      });
      return;
    }

    const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${encodeURIComponent(
      searchQuery
    )}&key=${encodeURIComponent(ytKey)}`;

    try {
      const resp = await fetchExternalWithPolicy(apiUrl, {
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        res.status(502).json({
          configured: true,
          provider: 'youtube_data_api_v3',
          results: [],
          cacheStatus: resp.cacheStatus,
          error: `YouTube Data API v3 returned HTTP ${resp.status}.`,
        });
        return;
      }
      const data = JSON.parse(resp.body) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            publishedAt?: string;
            thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
          };
        }>;
      };
      const results = (data.items ?? [])
        .filter((it) => typeof it.id?.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(it.id.videoId))
        .map((it) => {
          const videoId = it.id!.videoId!;
          const rawThumb = it.snippet?.thumbnails?.medium?.url ?? it.snippet?.thumbnails?.default?.url ?? null;
          let thumbnailUrl: string | null = null;
          if (rawThumb) {
            try {
              const p = new URL(rawThumb);
              if (p.protocol === 'https:' && ALLOWED_YT_THUMB_HOSTS.has(p.hostname.toLowerCase())) {
                thumbnailUrl = p.toString();
              }
            } catch {
              thumbnailUrl = null;
            }
          }
          return {
            videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            title: String(it.snippet?.title ?? '').slice(0, 200),
            channelTitle: String(it.snippet?.channelTitle ?? '').slice(0, 140),
            publishedAt: it.snippet?.publishedAt ?? null,
            thumbnailUrl,
            verificationSource: 'youtube_data_api_v3',
          };
        });

      res.json({
        configured: true,
        provider: 'youtube_data_api_v3',
        scrapingUsed: false,
        cacheStatus: resp.cacheStatus,
        results,
      });
    } catch (err) {
      res.status(502).json({
        configured: true,
        provider: 'youtube_data_api_v3',
        results: [],
        error: err instanceof Error ? err.message : 'YouTube Data API v3 search failed.',
      });
    }
  });

  // External Media: Verified Album Cover Art via MusicBrainz + Cover Art Archive
  app.get('/api/external/cover-art', async (req, res) => {
    const mbid = String(req.query.mbid ?? '').trim();
    const releaseId = String(req.query.releaseId ?? '').trim();

    if (!MBID_UUID_RE.test(mbid) && !MBID_UUID_RE.test(releaseId)) {
      res.status(400).json({
        found: false,
        imageUrl: null,
        error: 'Valid MusicBrainz UUID parameter "mbid" or "releaseId" is required.',
      });
      return;
    }

    try {
      const releaseCandidates: Array<{ id: string; title: string | null }> = [];
      if (MBID_UUID_RE.test(releaseId)) {
        releaseCandidates.push({ id: releaseId, title: null });
      }
      if (MBID_UUID_RE.test(mbid)) {
        const mbUrl = `https://musicbrainz.org/ws/2/recording/${mbid}?inc=releases&fmt=json`;
        const mbRes = await fetchExternalWithPolicy(mbUrl, {
          headers: { Accept: 'application/json' },
        });
        if (!mbRes.ok) {
          if (releaseCandidates.length === 0) {
            res.status(502).json({
              found: false,
              imageUrl: null,
              error: `MusicBrainz release lookup returned HTTP ${mbRes.status}.`,
            });
            return;
          }
        } else {
          const mbData = JSON.parse(mbRes.body) as {
            releases?: Array<{ id?: string; title?: string }>;
          };
          for (const r of mbData.releases ?? []) {
            const rid = String(r.id ?? '');
            if (MBID_UUID_RE.test(rid) && !releaseCandidates.some((c) => c.id === rid)) {
              releaseCandidates.push({ id: rid, title: r.title ?? null });
            }
          }
        }
      }

      for (const rel of releaseCandidates.slice(0, 4)) {
        const caaUrl = `https://coverartarchive.org/release/${rel.id}/front-250`;
        try {
          const caaRes = await fetchExternalWithPolicy(caaUrl, {
            method: 'HEAD',
            redirect: 'follow',
            timeoutMs: 6000,
          });
          if (caaRes.ok && caaRes.finalUrl) {
            const finalParsed = new URL(caaRes.finalUrl);
            const host = finalParsed.hostname.toLowerCase();
            if (
              finalParsed.protocol === 'https:' &&
              (host === 'coverartarchive.org' ||
                host === 'archive.org' ||
                host.endsWith('.archive.org'))
            ) {
              res.json({
                found: true,
                imageUrl: finalParsed.toString(),
                imageSource: `Cover Art Archive (MusicBrainz release ${rel.id})`,
                releaseId: rel.id,
                releaseTitle: rel.title,
                cacheStatus: caaRes.cacheStatus,
              });
              return;
            }
          }
        } catch {
          // Try next candidate release
        }
      }

      res.json({
        found: false,
        imageUrl: null,
        imageSource: null,
        message: 'No verified front cover art found on Cover Art Archive for this recording.',
      });
    } catch (err) {
      res.status(502).json({
        found: false,
        imageUrl: null,
        error: err instanceof Error ? err.message : 'Cover Art Archive lookup failed.',
      });
    }
  });

  // External Metadata & Artwork: Apple iTunes Search API (strict allowlist + host validation)
  app.get('/api/external/itunes', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 140);
    const artist = String(req.query.artist ?? '').trim().slice(0, 100);
    const rawCountry = String(req.query.country ?? 'IN').trim().toUpperCase();
    const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'IN';
    const languageHint = String(req.query.language ?? 'Unknown').trim().slice(0, 48);

    if (!q) {
      res.status(400).json({ error: 'Query parameter "q" (song title) is required.' });
      return;
    }

    try {
      const r = await searchItunesApi(q, artist || undefined, country);
      if (r.error) {
        res.status(r.status === 429 ? 429 : 502).json({
          error: r.error,
          candidates: [],
          provider: 'itunes',
          cacheStatus: r.cacheStatus,
        });
        return;
      }

      const candidates = r.candidates.map((tr) => ({
        ...attachDuplicateMetadata(tr, languageHint),
        trackId: tr.externalId && /^\d+$/.test(tr.externalId) ? Number(tr.externalId) : null,
      }));

      res.json({
        candidates,
        source: 'Apple iTunes Search API',
        country,
        cacheStatus: r.cacheStatus,
        provenance: {
          provider: 'Apple iTunes Search API',
          fetchedAt: new Date().toISOString(),
          verified: false,
          cacheStatus: r.cacheStatus,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'iTunes lookup failed.',
        candidates: [],
        provider: 'itunes',
      });
    }
  });

  // (POST /api/audio/analyze-wav is registered before global express.json with a 22mb limit.)

  // Server-Side Gemini Interactions API: Lyrics Intelligence
  app.post('/api/nlp/analyze-lyrics', async (req, res) => {
    const { lyrics, songName, artist } = (req.body ?? {}) as {
      lyrics?: string;
      songName?: string;
      artist?: string;
    };

    if (!lyrics || typeof lyrics !== 'string' || lyrics.trim().length < 20) {
      res.status(400).json({
        error: 'Please provide at least 20 characters of genuine song lyrics for analysis.',
      });
      return;
    }

    const scriptLanguage = detectScriptLanguage(lyrics);
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in environment secrets. Please configure GEMINI_API_KEY in Settings > Secrets.',
        scriptDetected: scriptLanguage,
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a musicologist evaluating song lyrics for live Indian and international event performances. Return structured JSON with concise tags and grounded rationale.',
        input: `Analyze the following real song lyrics for event performance suitability.
Song Title: ${(songName || 'Unknown').slice(0, 140)}
Artist: ${(artist || 'Unknown').slice(0, 140)}
Detected Script: ${scriptLanguage}

Lyrics:
"""
${lyrics.slice(0, 6000)}
"""

Be conservative and factual. Do not invent raga or devotional suitability unless the lyrics clearly support it. Mark everything as unverified suggestions for human review.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedLanguage: { type: 'string' },
              suggestedThemes: { type: 'array', items: { type: 'string' } },
              suggestedMoods: { type: 'array', items: { type: 'string' } },
              suggestedEvents: { type: 'array', items: { type: 'string' } },
              suggestedAudience: { type: 'array', items: { type: 'string' } },
              rationale: { type: 'string' },
            },
            required: [
              'detectedLanguage',
              'suggestedThemes',
              'suggestedMoods',
              'suggestedEvents',
              'suggestedAudience',
              'rationale',
            ],
          },
        },
      });

      const raw = (interaction.output_text ?? '{}').trim();
      const parsed = JSON.parse(raw) as {
        detectedLanguage: string;
        suggestedThemes: string[];
        suggestedMoods: string[];
        suggestedEvents: string[];
        suggestedAudience: string[];
        rationale: string;
      };

      res.json({
        verificationStatus: 'ai_suggested',
        scriptDetected: scriptLanguage,
        ...parsed,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Gemini lyrics analysis error: ${err.message}`
            : 'Gemini lyrics analysis failed.',
      });
    }
  });

  // Server-Side Gemini Interactions API: Stage Performance Brief
  app.post('/api/recommendations/explain-set', async (req, res) => {
    const { eventName, subEventName, songs } = (req.body ?? {}) as {
      eventName?: string;
      subEventName?: string;
      songs?: Array<{
        songName: string;
        artist: string;
        language: string;
        compatibilityScore: number;
      }>;
    };

    if (!Array.isArray(songs) || songs.length === 0) {
      res.status(400).json({ error: 'At least one recommended song is required.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in environment secrets.',
      });
      return;
    }

    try {
      const listSummary = songs
        .slice(0, 5)
        .map(
          (s, i) =>
            `${i + 1}. "${String(s.songName).slice(0, 120)}" by ${String(s.artist).slice(0, 100)} (${String(s.language).slice(0, 40)}, compatibility ${Number(s.compatibilityScore)}%)`
        )
        .join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a practical live-stage vocal coach. Give clear, concise, actionable guidance in under 140 words.',
        input: `Create a concise 3-bullet stage preparation & sequencing note for a performer preparing for:
Event: ${String(eventName || 'Live Programme').slice(0, 120)}
Sub-event: ${String(subEventName || 'General Stage').slice(0, 120)}

Recommended shortlist:
${listSummary}

Focus on practical vocal warm-up, ordering/pacing between songs, and audience engagement.`,
      });

      res.json({
        notes: (interaction.output_text ?? '').trim(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to generate stage brief.',
      });
    }
  });

  // Vite dev middleware or production static serving
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else if (process.env.NODE_ENV !== 'test') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  createApp().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`PitchMatch full-stack server running on http://0.0.0.0:${PORT}`);
    });
  });
}
