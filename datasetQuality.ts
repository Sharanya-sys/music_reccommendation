import type {
  DataOrigin,
  DatasetCompletenessReport,
  DifficultyLevel,
  FieldCompletenessRow,
  SingerCombination,
  SongEventSuitability,
  SongMaster,
} from '../types/pitchmatch';
import {
  classifyYouTubeUrl,
  CURRENT_SONG_SCHEMA_VERSION,
  inferDefaultFieldOrigins,
  isSafeHttpUrl,
  validateSongRecord,
} from './dataValidation.ts';

interface FieldSpec {
  field: string;
  label: string;
  isPopulated: (song: SongMaster) => boolean;
}

const FIELD_SPECS: FieldSpec[] = [
  { field: 'songName', label: 'Song Title', isPopulated: (s) => Boolean(s.songName?.trim()) },
  { field: 'language', label: 'Language', isPopulated: (s) => Boolean(s.language?.trim()) },
  { field: 'artist', label: 'Lead Artist / Performer', isPopulated: (s) => Boolean(s.artist?.trim()) },
  { field: 'composer', label: 'Composer', isPopulated: (s) => Boolean(s.composer?.trim()) },
  { field: 'lyricist', label: 'Lyricist', isPopulated: (s) => Boolean(s.lyricist?.trim()) },
  { field: 'albumOrMovie', label: 'Album / Movie / Corpus', isPopulated: (s) => Boolean(s.albumOrMovie?.trim()) },
  { field: 'releaseYear', label: 'Release Year', isPopulated: (s) => s.releaseYear !== null },
  { field: 'durationSec', label: 'Duration (sec)', isPopulated: (s) => s.durationSec !== null },
  { field: 'category', label: 'Category & Classification', isPopulated: (s) => Boolean(s.category && s.songForm) },
  { field: 'raga', label: 'Raga (Classical / Semi-Classical)', isPopulated: (s) => Boolean(s.raga?.trim()) },
  { field: 'tala', label: 'Tala', isPopulated: (s) => Boolean(s.tala?.trim()) },
  { field: 'tempoBpm', label: 'Measured Tempo (BPM)', isPopulated: (s) => s.tempoBpm !== null },
  { field: 'pitchProfile', label: 'Pitch Range / F0 Profile', isPopulated: (s) => s.pitchProfile !== null },
  { field: 'singerCombination', label: 'Singer Combination', isPopulated: (s) => s.singerCombination !== 'unknown' },
  { field: 'difficulty', label: 'Performance Difficulty', isPopulated: (s) => s.difficulty !== 'unknown' },
  { field: 'eventSuitability', label: 'Event & Sub-Event Suitability', isPopulated: (s) => s.eventSuitability.length > 0 },
  { field: 'moodTags', label: 'Mood Tags', isPopulated: (s) => s.moodTags.length > 0 },
  { field: 'themeTags', label: 'Theme Tags', isPopulated: (s) => s.themeTags.length > 0 },
  { field: 'audienceTags', label: 'Audience Suitability', isPopulated: (s) => s.audienceTags.length > 0 },
  { field: 'seasonTags', label: 'Season / Festival Tags', isPopulated: (s) => s.seasonTags.length > 0 },
  { field: 'occasionTags', label: 'Occasion Tags', isPopulated: (s) => s.occasionTags.length > 0 },
  { field: 'lyricsSource', label: 'Lyrics Source & Availability', isPopulated: (s) => s.lyricsAvailable && Boolean(s.lyricsSource) },
  { field: 'karaokeSource', label: 'Karaoke Source & Availability', isPopulated: (s) => s.karaokeAvailable && Boolean(s.karaokeSource) },
  { field: 'imageUrl', label: 'Song-Specific Image URL', isPopulated: (s) => Boolean(s.imageUrl && isSafeHttpUrl(s.imageUrl)) },
  { field: 'youtubeUrl', label: 'Verified Direct YouTube Recording URL', isPopulated: (s) => classifyYouTubeUrl(s.youtubeUrl).kind === 'direct_recording' },
];

export function computeDatasetCompleteness(songs: SongMaster[]): DatasetCompletenessReport {
  const totalSongs = songs.length;
  const originBreakdown: Record<DataOrigin, number> = {
    measured: 0,
    sourced: 0,
    estimated: 0,
    unknown: 0,
  };

  for (const song of songs) {
    const origins = inferDefaultFieldOrigins(song);
    for (const val of Object.values(origins)) {
      originBreakdown[val] = (originBreakdown[val] ?? 0) + 1;
    }
  }

  const rows: FieldCompletenessRow[] = FIELD_SPECS.map((spec) => {
    let populatedCount = 0;
    let verifiedCount = 0;
    let partiallyVerifiedCount = 0;
    let aiSuggestedCount = 0;
    let unverifiedCount = 0;
    let rejectedCount = 0;
    let sourcedCount = 0;

    for (const song of songs) {
      const pop = spec.isPopulated(song);
      if (pop) {
        populatedCount++;
        const state =
          song.fieldVerifications[spec.field] ??
          (song.verificationStatus === 'verified'
            ? 'verified'
            : song.verificationStatus === 'partially_verified'
              ? 'partially_verified'
              : song.verificationStatus === 'ai_suggested'
                ? 'ai_suggested'
                : song.verificationStatus === 'rejected'
                  ? 'rejected'
                  : 'unverified');
        if (state === 'verified') verifiedCount++;
        else if (state === 'partially_verified') partiallyVerifiedCount++;
        else if (state === 'ai_suggested') aiSuggestedCount++;
        else if (state === 'rejected') rejectedCount++;
        else unverifiedCount++;
      }
      if (song.sourceAttribution?.trim()) {
        sourcedCount++;
      }
    }

    const missingCount = Math.max(0, totalSongs - populatedCount);
    const completenessPct = totalSongs > 0 ? Number(((populatedCount / totalSongs) * 100).toFixed(1)) : 0;
    const sourceCoveragePct = totalSongs > 0 ? Number(((sourcedCount / totalSongs) * 100).toFixed(1)) : 0;

    return {
      field: spec.field,
      label: spec.label,
      totalCount: totalSongs,
      populatedCount,
      missingCount,
      completenessPct,
      verifiedCount,
      partiallyVerifiedCount,
      aiSuggestedCount,
      unverifiedCount,
      rejectedCount,
      sourceCoveragePct,
    };
  });

  const overallCompletenessPct =
    rows.length > 0
      ? Number((rows.reduce((sum, r) => sum + r.completenessPct, 0) / rows.length).toFixed(1))
      : 0;

  return {
    totalSongs,
    overallCompletenessPct,
    verifiedSongsCount: songs.filter((s) => s.verificationStatus === 'verified').length,
    partiallyVerifiedSongsCount: songs.filter((s) => s.verificationStatus === 'partially_verified').length,
    unverifiedSongsCount: songs.filter((s) => s.verificationStatus === 'unverified').length,
    rejectedSongsCount: songs.filter((s) => s.verificationStatus === 'rejected').length,
    originBreakdown,
    rows,
    generatedAt: new Date().toISOString(),
  };
}

export function normalizeSongKey(songName: string, artist: string, language: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return `${clean(songName)}::${clean(artist)}::${clean(language)}`;
}

export function findDuplicateSong(
  candidate: { songName: string; artist: string; language: string },
  existingSongs: SongMaster[]
): SongMaster | null {
  const cleanTitle = (s: string) =>
    s
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const targetTitle = cleanTitle(candidate.songName);
  if (!targetTitle) return null;

  const targetLang = candidate.language.toLowerCase().trim();
  const targetArtist = cleanTitle(candidate.artist);

  for (const song of existingSongs) {
    const sTitle = cleanTitle(song.songName);
    if (sTitle !== targetTitle) continue;

    const sLang = song.language.toLowerCase().trim();
    const sArtist = cleanTitle(song.artist);
    const sameKnownLang = Boolean(
      targetLang &&
        sLang &&
        targetLang !== 'unknown' &&
        !targetLang.startsWith('unspecified') &&
        sLang === targetLang
    );
    const sameKnownArtist = Boolean(
      targetArtist.length >= 2 &&
        sArtist.length >= 2 &&
        (sArtist.includes(targetArtist) || targetArtist.includes(sArtist))
    );
    if (sameKnownLang || sameKnownArtist) {
      return song;
    }
  }
  return null;
}

const CSV_HEADERS = [
  'songId',
  'songName',
  'language',
  'artist',
  'composer',
  'lyricist',
  'albumOrMovie',
  'releaseYear',
  'durationSec',
  'category',
  'genre',
  'songForm',
  'raga',
  'tala',
  'tonicSa',
  'tempoBpm',
  'singerCombination',
  'difficulty',
  'moodTags',
  'themeTags',
  'audienceTags',
  'seasonTags',
  'occasionTags',
  'lyricsAvailable',
  'lyricsSource',
  'karaokeAvailable',
  'karaokeSource',
  'imageUrl',
  'youtubeUrl',
  'youtubeSource',
  'verificationStatus',
  'sourceAttribution',
  'eventSuitabilityJson',
] as const;

export function exportCatalogToCsv(songs: SongMaster[]): string {
  const escapeCsv = (val: unknown): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [CSV_HEADERS.join(',')];
  for (const song of songs) {
    const row = [
      song.songId,
      song.songName,
      song.language,
      song.artist,
      song.composer ?? '',
      song.lyricist ?? '',
      song.albumOrMovie ?? '',
      song.releaseYear ?? '',
      song.durationSec ?? '',
      song.category,
      song.genre,
      song.songForm,
      song.raga ?? '',
      song.tala ?? '',
      song.tonicSa ?? '',
      song.tempoBpm ?? '',
      song.singerCombination,
      song.difficulty,
      song.moodTags.join('; '),
      song.themeTags.join('; '),
      song.audienceTags.join('; '),
      song.seasonTags.join('; '),
      song.occasionTags.join('; '),
      song.lyricsAvailable ? 'yes' : 'no',
      song.lyricsSource ?? '',
      song.karaokeAvailable ? 'yes' : 'no',
      song.karaokeSource ?? '',
      song.imageUrl ?? '',
      song.youtubeUrl ?? '',
      song.youtubeSource ?? '',
      song.verificationStatus,
      song.sourceAttribution,
      song.eventSuitability.length > 0 ? JSON.stringify(song.eventSuitability) : '',
    ].map(escapeCsv);
    lines.push(row.join(','));
  }
  return lines.join('\n');
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

const ALLOWED_COMBOS: ReadonlySet<SingerCombination> = new Set([
  'solo_male',
  'solo_female',
  'duet_mixed',
  'duet_male',
  'duet_female',
  'group',
  'unknown',
]);

const ALLOWED_DIFFICULTIES: ReadonlySet<DifficultyLevel> = new Set([
  'beginner',
  'intermediate',
  'advanced',
  'virtuoso',
  'unknown',
]);

export interface BatchImportReport {
  candidates: Array<Partial<SongMaster>>;
  errors: string[];
  warnings: string[];
}

export function parseCsvCandidatesWithReport(csvText: string): BatchImportReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    errors.push('CSV requires a header row and at least one data row.');
    return { candidates: [], errors, warnings };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  const out: Array<Partial<SongMaster>> = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitCsvLine(lines[i]);
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = values[idx] ?? '';
    });

    if (!record.songName || !record.artist || !record.language) {
      errors.push(`Row ${i + 1}: missing required column (songName, artist, or language).`);
      continue;
    }

    const splitList = (val: string) =>
      val
        ? val
            .split(/[;|]/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];

    const yearParsed = record.releaseYear ? Number.parseInt(record.releaseYear, 10) : NaN;
    const durParsed = record.durationSec ? Number.parseInt(record.durationSec, 10) : NaN;
    const bpmParsed = record.tempoBpm ? Number(record.tempoBpm) : NaN;

    const rawCombo = (record.singerCombination || 'unknown').trim() as SingerCombination;
    const singerCombination: SingerCombination = ALLOWED_COMBOS.has(rawCombo) ? rawCombo : 'unknown';

    const rawDiff = (record.difficulty || 'unknown').trim() as DifficultyLevel;
    const difficulty: DifficultyLevel = ALLOWED_DIFFICULTIES.has(rawDiff) ? rawDiff : 'unknown';

    let imageUrl: string | null = null;
    if (record.imageUrl) {
      if (isSafeHttpUrl(record.imageUrl)) {
        imageUrl = record.imageUrl.trim();
      } else {
        warnings.push(`Row ${i + 1}: ignored unsafe imageUrl.`);
      }
    }

    let youtubeUrl: string | null = null;
    if (record.youtubeUrl) {
      const yt = classifyYouTubeUrl(record.youtubeUrl);
      if (yt.kind === 'direct_recording') {
        youtubeUrl = yt.normalizedUrl;
      } else {
        warnings.push(`Row ${i + 1} (${record.songName}): ignored youtubeUrl — ${yt.note}`);
      }
    }

    let eventSuitability: SongEventSuitability[] = [];
    if (record.eventSuitabilityJson) {
      try {
        const parsed = JSON.parse(record.eventSuitabilityJson);
        if (Array.isArray(parsed)) {
          eventSuitability = parsed.map((es) => ({
            eventId: String(es.eventId ?? '').trim(),
            subEventId: es.subEventId ? String(es.subEventId) : null,
            suitability: es.suitability ?? 'unknown',
            reason: String(es.reason ?? 'Imported pending review.'),
            characteristics: Array.isArray(es.characteristics) ? es.characteristics : [],
            evidenceSource: String(es.evidenceSource ?? 'CSV import (pending verification)'),
            verificationStatus: 'unverified' as const,
            confidence: null,
            reviewer: null,
            lastReviewedDate: null,
          })).filter((es) => Boolean(es.eventId));
        }
      } catch {
        warnings.push(`Row ${i + 1} (${record.songName}): invalid eventSuitabilityJson ignored.`);
      }
    }

    const candidate: Partial<SongMaster> = {
      schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
      songName: record.songName,
      language: record.language,
      artist: record.artist,
      singers: [record.artist],
      composer: record.composer || null,
      lyricist: record.lyricist || null,
      albumOrMovie: record.albumOrMovie || null,
      releaseYear: Number.isFinite(yearParsed) ? yearParsed : null,
      durationSec: Number.isFinite(durParsed) && durParsed > 0 ? durParsed : null,
      tempoBpm: Number.isFinite(bpmParsed) && bpmParsed >= 30 && bpmParsed <= 260 ? bpmParsed : null,
      category: record.category || 'Film',
      genre: record.genre || 'General',
      songForm: record.songForm || 'Melody',
      raga: record.raga || null,
      tala: record.tala || null,
      tonicSa: record.tonicSa || null,
      singerCombination,
      difficulty,
      moodTags: splitList(record.moodTags),
      themeTags: splitList(record.themeTags),
      audienceTags: splitList(record.audienceTags),
      seasonTags: splitList(record.seasonTags),
      occasionTags: splitList(record.occasionTags),
      lyricsAvailable: record.lyricsAvailable?.toLowerCase() === 'yes',
      lyricsSource: record.lyricsSource || null,
      karaokeAvailable: record.karaokeAvailable?.toLowerCase() === 'yes',
      karaokeSource: record.karaokeSource || null,
      imageUrl,
      youtubeUrl,
      youtubeSource: record.youtubeSource || null,
      youtubeVerificationStatus: 'unverified',
      eventSuitability,
      sourceAttribution: record.sourceAttribution || 'CSV Import (Pending Review)',
      // Imported rows ALWAYS enter as unverified until human review
      verificationStatus: 'unverified',
    };

    const check = validateSongRecord(candidate);
    if (!check.valid) {
      errors.push(`Row ${i + 1} (${record.songName}): ${check.errors.join(' ')}`);
      continue;
    }
    if (check.warnings.length > 0) {
      warnings.push(`Row ${i + 1} (${record.songName}): ${check.warnings.join(' ')}`);
    }
    out.push(candidate);
  }
  return { candidates: out, errors, warnings };
}

export function parseCsvCandidates(csvText: string): Array<Partial<SongMaster>> {
  return parseCsvCandidatesWithReport(csvText).candidates;
}

export function exportCatalogToJson(songs: SongMaster[]): string {
  return JSON.stringify(
    {
      schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      songCount: songs.length,
      songs,
    },
    null,
    2
  );
}

export function parseJsonCandidatesWithReport(jsonText: string): BatchImportReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    errors.push(`Invalid JSON file: ${err instanceof Error ? err.message : 'parse failed'}`);
    return { candidates: [], errors, warnings };
  }

  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { songs?: unknown[] }).songs)
      ? (parsed as { songs: unknown[] }).songs
      : [];

  if (rawItems.length === 0) {
    errors.push('JSON must be an array of song objects or an object with a non-empty "songs" array.');
    return { candidates: [], errors, warnings };
  }

  const candidates: Array<Partial<SongMaster>> = [];
  rawItems.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`Item ${idx + 1}: expected a song object.`);
      return;
    }
    const obj = raw as Record<string, unknown>;
    const songName = typeof obj.songName === 'string' ? obj.songName.trim() : '';
    const artist = typeof obj.artist === 'string' ? obj.artist.trim() : '';
    const language = typeof obj.language === 'string' ? obj.language.trim() : '';
    if (!songName || !artist || !language) {
      errors.push(`Item ${idx + 1}: missing songName, artist, or language.`);
      return;
    }

    let youtubeUrl: string | null = null;
    if (typeof obj.youtubeUrl === 'string' && obj.youtubeUrl.trim()) {
      const yt = classifyYouTubeUrl(obj.youtubeUrl);
      if (yt.kind === 'direct_recording') {
        youtubeUrl = yt.normalizedUrl;
      } else {
        warnings.push(`Item ${idx + 1} (${songName}): stripped youtubeUrl — ${yt.note}`);
      }
    }

    let imageUrl: string | null = null;
    if (typeof obj.imageUrl === 'string' && obj.imageUrl.trim()) {
      if (isSafeHttpUrl(obj.imageUrl)) {
        imageUrl = obj.imageUrl.trim();
      } else {
        warnings.push(`Item ${idx + 1} (${songName}): stripped unsafe imageUrl.`);
      }
    }

    const candidate: Partial<SongMaster> = {
      ...(obj as Partial<SongMaster>),
      schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
      songName,
      artist,
      language,
      imageUrl,
      youtubeUrl,
      youtubeVerificationStatus: 'unverified',
      // Imported JSON candidates ALWAYS enter pending review as unverified
      verificationStatus: 'unverified',
      sourceAttribution:
        typeof obj.sourceAttribution === 'string' && obj.sourceAttribution.trim()
          ? obj.sourceAttribution.trim()
          : 'JSON Import (Pending Review)',
    };

    const check = validateSongRecord(candidate);
    if (!check.valid) {
      errors.push(`Item ${idx + 1} (${songName}): ${check.errors.join(' ')}`);
      return;
    }
    candidates.push(candidate);
  });

  return { candidates, errors, warnings };
}
