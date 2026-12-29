/**
 * Conservative, traceable live enrichment runner for PitchMatch's 64 seed songs.
 * - Uses Apple iTunes Search API (strict normalized title + artist/album matching)
 *   for verified album artwork (is1-ssl.mzstatic.com) and 30s audio preview BPM measurement.
 * - Uses ffmpeg + PitchMatch's own onset-acf-v1.0 estimator (real audio only).
 * - Leaves pitchProfile strictly null on all songs (studio mixes are polyphonic).
 * - Checks Wikidata P1651 claims for direct YouTube IDs and verifies via YouTube oEmbed HTTP 200.
 * - Writes audit output to /tmp/enrichment_results.json and src/data/enrichmentAudit.ts.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/enrich-catalog.ts
 *   node node_modules/tsx/dist/cli.mjs scripts/enrich-catalog.ts --apply
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { INITIAL_SONG_CATALOG } from '../src/data/pitchmatchCatalog.ts';
import {
  decodeWavPcm,
  estimateTempoBpmFromPcm,
  MIN_TEMPO_CONFIDENCE,
  TEMPO_ALGORITHM_VERSION,
} from '../src/engine/pitchAnalysis.ts';
import type { SongMaster } from '../src/types/pitchmatch.ts';

interface ItunesTrack {
  trackId: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
}

export interface EnrichmentEntry {
  songId: string;
  songName: string;
  artist: string;
  language: string;
  itunesStatus: 'matched' | 'not_found' | 'rejected_low_match' | 'error';
  itunesNote: string;
  itunesTrackId: number | null;
  itunesMatchedTitle: string | null;
  itunesMatchedArtist: string | null;
  itunesMatchedAlbum: string | null;
  imageUrl: string | null;
  imageSource: string | null;
  filledReleaseYear: number | null;
  filledDurationSec: number | null;
  filledAlbumOrMovie: string | null;
  bpmStatus: 'measured' | 'low_confidence' | 'no_preview' | 'skipped_no_match' | 'error';
  tempoBpm: number | null;
  tempoConfidence: number | null;
  bpmNote: string;
  youtubeStatus: 'verified' | 'not_found' | 'oembed_failed' | 'title_mismatch' | 'error';
  youtubeUrl: string | null;
  youtubeTitle: string | null;
  youtubeSource: string | null;
  youtubeNote: string;
  pitchStatus: 'not_measured_polyphonic_only';
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'to', 'for', 'with', 'and', 'or', 'from',
  'feat', 'ft', 'song', 'full', 'audio', 'video', 'original', 'motion', 'picture',
  'soundtrack', 'version', 'remastered', 'live', 'traditional', 'female', 'male',
  'duet', 'title', 'track', 'film', 'movie', 'ost', 'album',
]);

const REJECT_VERSION_WORDS = [
  'karaoke', 'instrumental', 'cover', 'ringtone', 'lofi', 'lo-fi', 'slowed',
  'reverb', '8d', 'remix', 'mashup', 'unplugged', 'tribute', 'piano version',
  'flute version', 'guitar version', 'violin version', 'status', 'bgm',
];

function foldIndic(s: string): string {
  return s
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/ph/g, 'p')
    .replace(/ck/g, 'k')
    .replace(/z/g, 'j')
    .replace(/x/g, 'ks')
    .replace(/([a-z])\1+/g, '$1');
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(s: string): string[] {
  return norm(s)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function primaryArtist(artist: string): string {
  return artist
    .replace(/\([^)]*\)/g, '')
    .split(/[\/,&]|feat\.?|ft\.?/i)[0]
    .trim();
}

function scoreMatch(song: SongMaster, track: ItunesTrack): { score: number; reason: string; ok: boolean } {
  const rawTitle = track.trackName ?? '';
  const rawArtist = track.artistName ?? '';
  const rawAlbum = track.collectionName ?? '';
  const combinedLower = `${rawTitle} ${rawAlbum}`.toLowerCase();

  const songIsInstrumental = /instrumental|karaoke|flute|violin|remix/i.test(
    `${song.songName} ${song.genre} ${song.category}`
  );
  if (!songIsInstrumental) {
    for (const bad of REJECT_VERSION_WORDS) {
      if (combinedLower.includes(bad) && !song.songName.toLowerCase().includes(bad)) {
        return { score: 0, reason: `Rejected derivative version (${bad}): "${rawTitle}"`, ok: false };
      }
    }
  }

  const candidateTitles = [song.songName, ...song.alternativeNames];
  let bestTitleRecall = 0;
  let exactTitle = false;
  for (const ct of candidateTitles) {
    const nCt = norm(ct);
    const nRt = norm(rawTitle);
    if (!nCt || !nRt) continue;
    if (nCt === nRt || foldIndic(nCt) === foldIndic(nRt)) {
      bestTitleRecall = 1;
      exactTitle = true;
      break;
    }
    const ctTok = tokens(ct);
    const rtTok = tokens(rawTitle);
    const rtFold = new Set(rtTok.map(foldIndic));
    if (ctTok.length === 0) continue;
    const hit = ctTok.filter((t) => {
      const ft = foldIndic(t);
      return rtFold.has(ft) || (ft.length >= 4 && rtTok.some((r) => foldIndic(r).startsWith(ft) || ft.startsWith(foldIndic(r))));
    }).length;
    const recall = hit / ctTok.length;
    if (recall > bestTitleRecall) bestTitleRecall = recall;
    if (nRt.includes(nCt) || nCt.includes(nRt)) {
      bestTitleRecall = Math.max(bestTitleRecall, 0.85);
    }
  }

  const songArtistFold = new Set([
    ...tokens(song.artist),
    ...song.singers.flatMap((s) => tokens(s)),
    ...(song.composer ? tokens(song.composer) : []),
    ...(song.musicDirector ? tokens(song.musicDirector) : []),
  ].map(foldIndic));
  const trackArtistTokens = tokens(rawArtist);
  const artistHits = trackArtistTokens.filter((t) => songArtistFold.has(foldIndic(t))).length;
  const artistMatch = artistHits > 0;

  let albumMatch = false;
  if (song.albumOrMovie && !/traditional|public domain|devotional/i.test(song.albumOrMovie)) {
    const albTok = tokens(song.albumOrMovie);
    const rtAlb = new Set(tokens(rawAlbum).map(foldIndic));
    const hits = albTok.filter((t) => rtAlb.has(foldIndic(t))).length;
    if (albTok.length > 0 && hits / albTok.length >= 0.6) albumMatch = true;
  }

  let yearOk = true;
  let yearBonus = 0;
  if (song.releaseYear && track.releaseDate) {
    const m = /^(\d{4})/.exec(track.releaseDate);
    if (m) {
      const ty = Number(m[1]);
      if (ty < song.releaseYear - 2) {
        yearOk = false;
      } else if (Math.abs(ty - song.releaseYear) <= 2) {
        yearBonus = 0.15;
      }
    }
  }
  const livePenalty = /\(live\)|\blive at\b|\blive from\b/i.test(rawTitle) ? 0.08 : 0;

  const score =
    bestTitleRecall * 0.6 +
    (artistMatch ? 0.28 : 0) +
    (albumMatch ? 0.2 : 0) +
    yearBonus -
    livePenalty;

  const ok =
    yearOk &&
    ((exactTitle && (artistMatch || albumMatch)) ||
      (bestTitleRecall >= 0.75 && (artistMatch || albumMatch)));

  return {
    score: Number(score.toFixed(3)),
    ok,
    reason: `titleRecall=${bestTitleRecall.toFixed(2)}, artist=${artistMatch}, album=${albumMatch}, yearOk=${yearOk}`,
  };
}

async function fetchJson<T>(
  url: string,
  headers: Record<string, string> = {},
  retries = 2
): Promise<{ data: T | null; status: number }> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'PitchMatch/2.0 (https://pitchmatch.app)', Accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(10000),
      });
      lastStatus = res.status;
      if (res.status === 429 || res.status === 403 || res.status >= 500) {
        if (attempt < retries) {
          await sleep(1200 * (attempt + 1));
          continue;
        }
        return { data: null, status: res.status };
      }
      if (!res.ok) return { data: null, status: res.status };
      return { data: (await res.json()) as T, status: res.status };
    } catch {
      lastStatus = 0;
      if (attempt < retries) {
        await sleep(800 * (attempt + 1));
      }
    }
  }
  return { data: null, status: lastStatus };
}

async function searchItunes(song: SongMaster): Promise<{
  status: EnrichmentEntry['itunesStatus'];
  track: ItunesTrack | null;
  note: string;
}> {
  const artist = primaryArtist(song.artist);
  const queries = [
    { term: `${song.songName} ${artist}`, country: 'IN' },
    { term: song.songName, country: 'IN' },
  ];
  if (song.albumOrMovie && !/traditional|devotional|bhajan/i.test(song.albumOrMovie)) {
    queries.splice(1, 0, { term: `${song.songName} ${song.albumOrMovie}`, country: 'IN' });
  }
  if (song.language === 'English') {
    queries.push({ term: `${song.songName} ${artist}`, country: 'US' });
  }

  let bestTrack: ItunesTrack | null = null;
  let bestScore = -1;
  let bestNote = '';
  let sawAny = false;
  let sawErrorStatus = 0;

  for (const q of queries) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q.term)}&country=${q.country}&entity=song&limit=6`;
    const resp = await fetchJson<{ results?: ItunesTrack[] }>(url);
    if (resp.status === 429 || resp.status === 403 || resp.status >= 500 || resp.status === 0) {
      sawErrorStatus = resp.status;
    }
    const results = resp.data?.results ?? [];
    if (results.length > 0) sawAny = true;
    for (const tr of results) {
      const m = scoreMatch(song, tr);
      if (m.ok && m.score > bestScore) {
        bestScore = m.score;
        bestTrack = tr;
        bestNote = `Matched (${m.score}): "${tr.trackName}" / "${tr.artistName}" [${m.reason}]`;
      } else if (!bestTrack && m.score > bestScore) {
        bestScore = m.score;
        bestNote = `Best rejected (${m.score}): "${tr.trackName}" / "${tr.artistName}" [${m.reason}]`;
      }
    }
    if (bestTrack && bestScore >= 0.85) break;
    await sleep(350);
  }

  if (bestTrack) return { status: 'matched', track: bestTrack, note: bestNote };
  if (!sawAny && sawErrorStatus !== 0) {
    return {
      status: 'error',
      track: null,
      note: `iTunes Search API request failed or rate-limited (HTTP ${sawErrorStatus || 'timeout'})`,
    };
  }
  if (!sawAny) return { status: 'not_found', track: null, note: 'No iTunes Search API results returned' };
  return { status: 'rejected_low_match', track: null, note: bestNote || 'No candidate met strict title+artist/album match' };
}

async function measureBpmFromPreview(songId: string, previewUrl: string): Promise<{
  status: EnrichmentEntry['bpmStatus'];
  bpm: number | null;
  confidence: number | null;
  note: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL(previewUrl);
  } catch {
    return { status: 'error', bpm: null, confidence: null, note: 'Invalid preview URL' };
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname.toLowerCase().endsWith('.itunes.apple.com')) {
    return { status: 'error', bpm: null, confidence: null, note: `Disallowed preview host: ${parsed.hostname}` };
  }

  const tmpDir = os.tmpdir();
  const inFile = path.join(tmpDir, `pm_${songId}_${Date.now()}.m4a`);
  const outFile = path.join(tmpDir, `pm_${songId}_${Date.now()}.wav`);

  try {
    const res = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'PitchMatch/2.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      return { status: 'error', bpm: null, confidence: null, note: `Preview download failed (HTTP ${res.status})` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 8000) {
      return { status: 'error', bpm: null, confidence: null, note: 'Preview audio too small to analyze' };
    }
    fs.writeFileSync(inFile, buf);
    execFileSync('/usr/bin/ffmpeg', ['-y', '-v', 'error', '-i', inFile, '-ac', '1', '-ar', '16000', '-f', 'wav', outFile], {
      timeout: 10000,
    });
    const wavBytes = new Uint8Array(fs.readFileSync(outFile));
    const decoded = decodeWavPcm(wavBytes);
    const tempo = estimateTempoBpmFromPcm(decoded.samples, decoded.sampleRate);
    if (tempo.tempoBpm != null && tempo.tempoConfidence >= MIN_TEMPO_CONFIDENCE) {
      return {
        status: 'measured',
        bpm: tempo.tempoBpm,
        confidence: tempo.tempoConfidence,
        note: `Measured ${tempo.tempoBpm} BPM (conf=${tempo.tempoConfidence}) from 30s iTunes preview excerpt via ${TEMPO_ALGORITHM_VERSION}`,
      };
    }
    return {
      status: 'low_confidence',
      bpm: null,
      confidence: tempo.tempoConfidence,
      note: `Preview analyzed (${decoded.samples.length} samples) but tempo confidence ${tempo.tempoConfidence} < ${MIN_TEMPO_CONFIDENCE} threshold (unpulsed or free-tempo excerpt)`,
    };
  } catch (err) {
    return {
      status: 'error',
      bpm: null,
      confidence: null,
      note: err instanceof Error ? err.message.slice(0, 140) : 'BPM analysis error',
    };
  } finally {
    try { if (fs.existsSync(inFile)) fs.unlinkSync(inFile); } catch {}
    try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
  }
}

async function findWikidataYouTube(song: SongMaster): Promise<{
  status: EnrichmentEntry['youtubeStatus'];
  url: string | null;
  title: string | null;
  source: string | null;
  note: string;
}> {
  const qids: string[] = [];
  if (song.sourceLink) {
    const m = /wikidata\.org\/wiki\/(Q\d+)/i.exec(song.sourceLink);
    if (m) qids.push(m[1]);
  }
  if (qids.length === 0) {
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(song.songName)}&language=en&format=json&limit=4`;
    const sResp = await fetchJson<{ search?: Array<{ id: string; label?: string; description?: string }> }>(searchUrl);
    for (const item of sResp.data?.search ?? []) {
      const desc = (item.description ?? '').toLowerCase();
      const lbl = norm(item.label ?? '');
      const sLbl = norm(song.songName);
      const isMusic = /song|single|track|composition|hymn|bhajan|keerthana|ghazal|poem|anthem|music|qawwali|film song|soundtrack/.test(desc);
      if (isMusic && (lbl === sLbl || lbl.includes(sLbl) || sLbl.includes(lbl))) {
        qids.push(item.id);
      }
    }
  }
  if (qids.length === 0) {
    return { status: 'not_found', url: null, title: null, source: null, note: 'No matching Wikidata song entity found' };
  }

  for (const qid of qids.slice(0, 3)) {
    const entUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=claims&format=json`;
    const entResp = await fetchJson<{
      entities?: Record<string, { claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: string } } }>> }>;
    }>(entUrl);
    const claims = entResp.data?.entities?.[qid]?.claims?.P1651 ?? [];
    for (const c of claims) {
      const vid = c?.mainsnak?.datavalue?.value;
      if (typeof vid !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(vid)) continue;
      const ytUrl = `https://www.youtube.com/watch?v=${vid}`;
      const oResp = await fetchJson<{ title?: string; author_name?: string }>(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(ytUrl)}&format=json`
      );
      const oembed = oResp.data;
      if (!oembed?.title) {
        return {
          status: 'oembed_failed',
          url: null,
          title: null,
          source: null,
          note: `Wikidata ${qid} P1651=${vid} failed YouTube oEmbed check (HTTP ${oResp.status || 'timeout'})`,
        };
      }
      const oTok = new Set(tokens(oembed.title));
      const sTok = tokens(song.songName);
      const anyHit = sTok.some((t) => oTok.has(t) || norm(oembed.title!).includes(t.slice(0, 4)));
      if (!anyHit && sTok.length > 0) {
        return {
          status: 'title_mismatch',
          url: null,
          title: null,
          source: null,
          note: `Wikidata ${qid} P1651=${vid} oEmbed title "${oembed.title}" did not match song title`,
        };
      }
      return {
        status: 'verified',
        url: ytUrl,
        title: oembed.title.slice(0, 200),
        source: `Wikidata ${qid} (P1651) + YouTube oEmbed HTTP 200`,
        note: `Verified direct recording via Wikidata ${qid} P1651 and YouTube oEmbed`,
      };
    }
  }
  return {
    status: 'not_found',
    url: null,
    title: null,
    source: null,
    note: `Checked Wikidata ${qids.slice(0, 3).join(', ')} — no P1651 YouTube video ID claim`,
  };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function enrichOne(song: SongMaster): Promise<EnrichmentEntry> {
  const itRes = await searchItunes(song);

  let imageUrl: string | null = null;
  let imageSource: string | null = null;
  let filledReleaseYear: number | null = null;
  let filledDurationSec: number | null = null;
  let filledAlbumOrMovie: string | null = null;
  let bpmStatus: EnrichmentEntry['bpmStatus'] = 'skipped_no_match';
  let tempoBpm: number | null = null;
  let tempoConfidence: number | null = null;
  let bpmNote = 'Skipped BPM measurement because no high-confidence audio preview match was found';

  if (itRes.track) {
    const tr = itRes.track;
    if (typeof tr.artworkUrl100 === 'string') {
      try {
        const awParsed = new URL(tr.artworkUrl100);
        if (awParsed.protocol === 'https:' && awParsed.hostname.toLowerCase().endsWith('.mzstatic.com')) {
          imageUrl = tr.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x600bb.$1');
          imageSource = `Apple iTunes Search API (trackId ${tr.trackId})`;
        }
      } catch {
        imageUrl = null;
      }
    }
    if (song.releaseYear == null && tr.releaseDate) {
      const ym = /^(\d{4})/.exec(tr.releaseDate);
      if (ym) {
        const y = Number(ym[1]);
        if (y >= 1900 && y <= 2026) filledReleaseYear = y;
      }
    }
    if (song.durationSec == null && tr.trackTimeMillis && tr.trackTimeMillis >= 30000) {
      filledDurationSec = Math.round(tr.trackTimeMillis / 1000);
    }
    if (song.albumOrMovie == null && tr.collectionName) {
      filledAlbumOrMovie = tr.collectionName.slice(0, 140);
    }
    if (tr.previewUrl) {
      const b = await measureBpmFromPreview(song.songId, tr.previewUrl);
      bpmStatus = b.status;
      tempoBpm = b.bpm;
      tempoConfidence = b.confidence;
      bpmNote = b.note;
    } else {
      bpmStatus = 'no_preview';
      bpmNote = 'Matched iTunes track does not expose a previewUrl';
    }
  }

  const ytRes = await findWikidataYouTube(song);

  return {
    songId: song.songId,
    songName: song.songName,
    artist: song.artist,
    language: song.language,
    itunesStatus: itRes.status,
    itunesNote: itRes.note,
    itunesTrackId: itRes.track?.trackId ?? null,
    itunesMatchedTitle: itRes.track?.trackName ?? null,
    itunesMatchedArtist: itRes.track?.artistName ?? null,
    itunesMatchedAlbum: itRes.track?.collectionName ?? null,
    imageUrl,
    imageSource,
    filledReleaseYear,
    filledDurationSec,
    filledAlbumOrMovie,
    bpmStatus,
    tempoBpm,
    tempoConfidence,
    bpmNote,
    youtubeStatus: ytRes.status,
    youtubeUrl: ytRes.url,
    youtubeTitle: ytRes.title,
    youtubeSource: ytRes.source,
    youtubeNote: ytRes.note,
    pitchStatus: 'not_measured_polyphonic_only',
  };
}

async function main() {
  const args = process.argv.slice(2);
  const startArg = args.find((a) => a.startsWith('--start='));
  const countArg = args.find((a) => a.startsWith('--count='));
  const start = startArg ? Math.max(0, Number(startArg.split('=')[1])) : 0;
  const count = countArg ? Math.max(1, Number(countArg.split('=')[1])) : INITIAL_SONG_CATALOG.length;
  const slice = INITIAL_SONG_CATALOG.slice(start, start + count);
  const outPath = args.find((a) => a.startsWith('--out='))?.split('=')[1] ?? '/tmp/enrichment_results.json';

  const results: EnrichmentEntry[] = new Array(slice.length);
  const concurrency = 2;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < slice.length) {
      const idx = nextIdx++;
      results[idx] = await enrichOne(slice[idx]);
    }
  }

  console.log(`Enriching songs [${start}..${start + slice.length - 1}] (${slice.length} total, concurrency=${concurrency})...`);
  await Promise.all(Array.from({ length: Math.min(concurrency, slice.length) }, () => worker()));

  const summary = {
    auditedAt: new Date().toISOString(),
    totalSongs: results.length,
    artworkFound: results.filter((r) => Boolean(r.imageUrl)).length,
    bpmMeasured: results.filter((r) => r.bpmStatus === 'measured').length,
    bpmLowConfidence: results.filter((r) => r.bpmStatus === 'low_confidence').length,
    youtubeVerified: results.filter((r) => r.youtubeStatus === 'verified').length,
    releaseYearFilled: results.filter((r) => r.filledReleaseYear != null).length,
    durationFilled: results.filter((r) => r.filledDurationSec != null).length,
    itunesNotMatched: results.filter((r) => r.itunesStatus !== 'matched').length,
    pitchMeasured: 0,
    tempoMethod: `${TEMPO_ALGORITHM_VERSION} (30s iTunes preview excerpt)`,
  };

  fs.writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2));
  console.log('SUMMARY:', JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
