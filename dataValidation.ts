import type {
  DataOrigin,
  DifficultyLevel,
  FieldVerificationState,
  PitchClass,
  SingerCombination,
  SongEventSuitability,
  SongMaster,
  SongPitchProfile,
  SuitabilityLevel,
  VerificationStatus,
  YouTubeLinkKind,
} from '../types/pitchmatch';

export const CURRENT_SONG_SCHEMA_VERSION = 2;
export const MAX_FIRESTORE_PAYLOAD_CHARS = 15800;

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

const VALID_VERIFICATION: ReadonlySet<VerificationStatus> = new Set([
  'verified',
  'partially_verified',
  'ai_suggested',
  'unverified',
  'rejected',
]);

const VALID_FIELD_VERIFICATION: ReadonlySet<FieldVerificationState> = new Set([
  'verified',
  'partially_verified',
  'ai_suggested',
  'unverified',
  'rejected',
  'missing',
]);

const VALID_ORIGINS: ReadonlySet<DataOrigin> = new Set([
  'measured',
  'sourced',
  'estimated',
  'unknown',
]);

const VALID_SUITABILITY: ReadonlySet<SuitabilityLevel> = new Set([
  'highly_suitable',
  'suitable',
  'conditionally_suitable',
  'not_suitable',
  'unknown',
]);

const VALID_DIFFICULTY: ReadonlySet<DifficultyLevel> = new Set([
  'beginner',
  'intermediate',
  'advanced',
  'virtuoso',
  'unknown',
]);

const VALID_COMBOS: ReadonlySet<SingerCombination> = new Set([
  'solo_male',
  'solo_female',
  'duet_mixed',
  'duet_male',
  'duet_female',
  'group',
  'unknown',
]);

const VALID_ARTWORK_KEYS = new Set(['ambient', 'jazz', 'indie', 'electronic', 'svg']);

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function classifyYouTubeUrl(raw: string | null | undefined): {
  kind: YouTubeLinkKind;
  normalizedUrl: string | null;
  note: string;
} {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return { kind: 'missing', normalizedUrl: null, note: 'No YouTube recording URL recorded.' };
  }
  const trimmed = raw.trim();
  if (!isSafeHttpUrl(trimmed)) {
    return {
      kind: 'invalid',
      normalizedUrl: null,
      note: 'URL must start with https:// or http://.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'invalid', normalizedUrl: null, note: 'Malformed URL.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const isYouTubeHost =
    host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com';
  if (!isYouTubeHost) {
    return {
      kind: 'invalid',
      normalizedUrl: null,
      note: 'Host is not a YouTube domain (expected youtube.com, music.youtube.com, or youtu.be).',
    };
  }

  if (parsed.pathname.startsWith('/results') || parsed.searchParams.has('search_query')) {
    return {
      kind: 'search_page',
      normalizedUrl: null,
      note: 'This is a YouTube search results page, not a verified direct recording URL.',
    };
  }

  if (host === 'youtu.be') {
    const id = parsed.pathname.slice(1).split('/')[0];
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return {
        kind: 'direct_recording',
        normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
        note: 'Direct YouTube recording link format validated (content still requires human verification).',
      };
    }
    return {
      kind: 'invalid',
      normalizedUrl: null,
      note: 'Short youtu.be URL does not contain a valid 11-character video ID.',
    };
  }

  if (parsed.pathname === '/watch') {
    const vid = parsed.searchParams.get('v') ?? '';
    if (/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
      const canonical =
        host === 'music.youtube.com'
          ? `https://music.youtube.com/watch?v=${vid}`
          : `https://www.youtube.com/watch?v=${vid}`;
      return {
        kind: 'direct_recording',
        normalizedUrl: canonical,
        note: 'Direct YouTube watch URL format validated (content still requires human verification).',
      };
    }
  }

  if (parsed.pathname.startsWith('/embed/')) {
    const id = parsed.pathname.replace('/embed/', '').split('/')[0];
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return {
        kind: 'direct_recording',
        normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
        note: 'Converted embed URL to direct watch URL.',
      };
    }
  }

  return {
    kind: 'invalid',
    normalizedUrl: null,
    note: 'Link does not point to a specific YouTube video ID.',
  };
}

function asCleanString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function asNullableString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const t = val.trim();
  return t.length > 0 ? t : null;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((s) => s.trim())
    .filter(Boolean);
}

function asFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function extractPitchClassFromNote(note: string | null | undefined): PitchClass | null {
  if (!note || typeof note !== 'string') return null;
  const trimmed = note.trim().toUpperCase();
  const match = /^([A-G])(#|B)?(?:-?\d)?/.exec(trimmed);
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
  const candidate = acc === 'B' ? (flatMap[`${letter}B`] ?? (letter as PitchClass)) : (`${letter}${acc}` as PitchClass);
  return (PITCH_CLASSES as readonly string[]).includes(candidate) ? candidate : null;
}

export function computeMissingFields(song: Partial<SongMaster>): string[] {
  const missing: string[] = [];
  if (!song.composer?.trim()) missing.push('composer');
  if (!song.lyricist?.trim()) missing.push('lyricist');
  if (!song.albumOrMovie?.trim()) missing.push('albumOrMovie');
  if (song.releaseYear === null || song.releaseYear === undefined) missing.push('releaseYear');
  if (song.durationSec === null || song.durationSec === undefined) missing.push('durationSec');
  if (!song.raga?.trim()) missing.push('raga');
  if (!song.tala?.trim()) missing.push('tala');
  if (!song.tonicSa?.trim()) missing.push('tonicSa');
  if (song.tempoBpm === null || song.tempoBpm === undefined) missing.push('tempoBpm');
  if (!song.pitchProfile) missing.push('pitchProfile');
  if (!song.singerCombination || song.singerCombination === 'unknown') missing.push('singerCombination');
  if (!song.difficulty || song.difficulty === 'unknown') missing.push('difficulty');
  if (!song.eventSuitability || song.eventSuitability.length === 0) missing.push('eventSuitability');
  if (!song.seasonTags || song.seasonTags.length === 0) missing.push('seasonTags');
  if (!song.occasionTags || song.occasionTags.length === 0) missing.push('occasionTags');
  if (!song.imageUrl) missing.push('imageUrl');
  if (!song.youtubeUrl) missing.push('youtubeUrl');
  return missing;
}

export function inferDefaultFieldOrigins(song: SongMaster): Record<string, DataOrigin> {
  const existing = song.fieldOrigins ?? {};
  const out: Record<string, DataOrigin> = { ...existing };

  const setIfUnset = (field: string, origin: DataOrigin) => {
    if (!out[field] || !VALID_ORIGINS.has(out[field])) {
      out[field] = origin;
    }
  };

  const hasSource = Boolean(song.sourceAttribution?.trim());
  setIfUnset('songName', hasSource ? 'sourced' : 'unknown');
  setIfUnset('artist', hasSource ? 'sourced' : 'unknown');
  setIfUnset('language', hasSource ? 'sourced' : 'unknown');
  setIfUnset('composer', song.composer ? (hasSource ? 'sourced' : 'unknown') : 'unknown');
  setIfUnset('lyricist', song.lyricist ? (hasSource ? 'sourced' : 'unknown') : 'unknown');
  setIfUnset('raga', song.raga ? (hasSource ? 'sourced' : 'unknown') : 'unknown');
  setIfUnset('tala', song.tala ? (hasSource ? 'sourced' : 'unknown') : 'unknown');
  setIfUnset(
    'pitchProfile',
    song.pitchProfile
      ? song.pitchProfile.sourceType === 'uploaded_audio' || song.pitchProfile.sourceType === 'microphone'
        ? 'measured'
        : 'estimated'
      : 'unknown'
  );
  setIfUnset('tempoBpm', song.tempoBpm !== null ? 'measured' : 'unknown');
  setIfUnset('durationSec', song.durationSec !== null ? 'sourced' : 'unknown');
  setIfUnset('imageUrl', song.imageUrl && isSafeHttpUrl(song.imageUrl) ? 'sourced' : 'unknown');
  const yt = classifyYouTubeUrl(song.youtubeUrl);
  setIfUnset('youtubeUrl', yt.kind === 'direct_recording' ? 'sourced' : 'unknown');

  return out;
}

function sanitizeEventSuitability(raw: unknown, warnings: string[]): SongEventSuitability[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) {
      warnings.push('eventSuitability was not an array; reset to empty array pending review.');
    }
    return [];
  }

  const out: SongEventSuitability[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') {
      warnings.push(`Skipped malformed eventSuitability entry at index ${i}.`);
      continue;
    }
    const obj = item as Record<string, unknown>;
    const eventId = asCleanString(obj.eventId);
    if (!eventId) {
      warnings.push(`Skipped eventSuitability entry at index ${i} without eventId.`);
      continue;
    }
    const rawSuit = asCleanString(obj.suitability, 'unknown') as SuitabilityLevel;
    const suitability: SuitabilityLevel = VALID_SUITABILITY.has(rawSuit) ? rawSuit : 'unknown';

    const rawVer = asCleanString(obj.verificationStatus, 'unverified') as VerificationStatus;
    // Never silently upgrade unknown/malformed verification state to verified
    const verificationStatus: VerificationStatus = VALID_VERIFICATION.has(rawVer)
      ? rawVer
      : 'unverified';

    const rawConf = asFiniteNumber(obj.confidence);
    const confidence =
      rawConf !== null && rawConf >= 0 && rawConf <= 1 ? Number(rawConf.toFixed(3)) : null;

    out.push({
      eventId,
      subEventId: asNullableString(obj.subEventId),
      suitability,
      reason: asCleanString(obj.reason, 'Pending verification.'),
      characteristics: asStringArray(obj.characteristics),
      evidenceSource: asCleanString(obj.evidenceSource, 'Pending evidence source.'),
      verificationStatus,
      confidence,
      reviewer: asNullableString(obj.reviewer),
      lastReviewedDate: asNullableString(obj.lastReviewedDate),
    });
  }
  return out;
}

function sanitizePitchProfile(raw: unknown, warnings: string[]): SongPitchProfile | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') {
    warnings.push('pitchProfile was malformed and discarded (set to null).');
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const minHz = asFiniteNumber(obj.minHz);
  const maxHz = asFiniteNumber(obj.maxHz);
  const medianHz = asFiniteNumber(obj.medianHz);
  if (
    minHz === null ||
    maxHz === null ||
    medianHz === null ||
    minHz <= 0 ||
    maxHz <= 0 ||
    maxHz < minHz ||
    maxHz > 2500
  ) {
    warnings.push('pitchProfile had invalid Hz bounds and was quarantined (set to null).');
    return null;
  }

  const rawConf = asFiniteNumber(obj.confidence);
  const confidence = rawConf !== null && rawConf >= 0 && rawConf <= 1 ? rawConf : 0;
  const rawSource = asCleanString(obj.sourceType, 'uploaded_audio');
  const sourceType: SongPitchProfile['sourceType'] =
    rawSource === 'uploaded_audio' ||
    rawSource === 'microphone' ||
    rawSource === 'synthetic_reference' ||
    rawSource === 'curated_reference'
      ? rawSource
      : 'curated_reference';

  if (sourceType === 'synthetic_reference') {
    warnings.push('Rejected synthetic_reference pitchProfile attached to song record.');
    return null;
  }

  const rawTempo = asFiniteNumber(obj.tempoBpm);
  const tempoBpm =
    rawTempo !== null && rawTempo >= 30 && rawTempo <= 260 ? Math.round(rawTempo) : null;
  const rawTempoConf = asFiniteNumber(obj.tempoConfidence);
  const tempoConfidence =
    rawTempoConf !== null && rawTempoConf >= 0 && rawTempoConf <= 1
      ? Number(rawTempoConf.toFixed(3))
      : null;

  const rawReviewStatus = asCleanString(obj.reviewStatus, '');
  const reviewStatus: SongPitchProfile['reviewStatus'] =
    rawReviewStatus === 'pending' || rawReviewStatus === 'verified' || rawReviewStatus === 'rejected'
      ? rawReviewStatus
      : undefined;
  const rawSuitStatus = asCleanString(obj.suitabilityStatus, '');
  const suitabilityStatus: SongPitchProfile['suitabilityStatus'] =
    rawSuitStatus === 'suitable' || rawSuitStatus === 'caution' || rawSuitStatus === 'unsuitable'
      ? rawSuitStatus
      : undefined;
  const rawVoicedRatio = asFiniteNumber(obj.voicedRatio);
  const voicedRatio =
    rawVoicedRatio !== null && rawVoicedRatio >= 0 && rawVoicedRatio <= 1
      ? Number(rawVoicedRatio.toFixed(3))
      : undefined;

  const validPitchClasses = new Set([
    'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
  ]);
  const rawDomPc = asCleanString(obj.dominantPitchClass, '');
  const dominantPitchClass = validPitchClasses.has(rawDomPc)
    ? (rawDomPc as NonNullable<SongPitchProfile['dominantPitchClass']>)
    : undefined;

  let pitchDistribution: SongPitchProfile['pitchDistribution'] | undefined;
  if (obj.pitchDistribution && typeof obj.pitchDistribution === 'object' && !Array.isArray(obj.pitchDistribution)) {
    const cleanedDist: NonNullable<SongPitchProfile['pitchDistribution']> = {};
    let hasAny = false;
    for (const [k, v] of Object.entries(obj.pitchDistribution as Record<string, unknown>)) {
      if (!validPitchClasses.has(k)) continue;
      const num = asFiniteNumber(v);
      if (num !== null && num >= 0 && num <= 100) {
        cleanedDist[k as keyof typeof cleanedDist] = Number(num.toFixed(1));
        hasAny = true;
      }
    }
    if (hasAny) pitchDistribution = cleanedDist;
  }

  const rawAnalysisStatus = asCleanString(obj.analysisStatus, '');
  const analysisStatus: SongPitchProfile['analysisStatus'] =
    rawAnalysisStatus === 'pending' ||
    rawAnalysisStatus === 'processing' ||
    rawAnalysisStatus === 'completed' ||
    rawAnalysisStatus === 'needs_review' ||
    rawAnalysisStatus === 'failed'
      ? rawAnalysisStatus
      : undefined;

  const rawTempoStatus = asCleanString(obj.tempoStatus, '');
  const tempoStatus: SongPitchProfile['tempoStatus'] =
    rawTempoStatus === 'measured' ||
    rawTempoStatus === 'variable_tempo' ||
    rawTempoStatus === 'low_confidence' ||
    rawTempoStatus === 'unmeasured'
      ? rawTempoStatus
      : undefined;

  let tempoCandidates: SongPitchProfile['tempoCandidates'] | undefined;
  if (obj.tempoCandidates && typeof obj.tempoCandidates === 'object' && !Array.isArray(obj.tempoCandidates)) {
    const tc = obj.tempoCandidates as Record<string, unknown>;
    const halfTimeBpm = asFiniteNumber(tc.halfTimeBpm);
    const doubleTimeBpm = asFiniteNumber(tc.doubleTimeBpm);
    const windowBpms = Array.isArray(tc.windowBpms)
      ? tc.windowBpms
          .map((n) => asFiniteNumber(n))
          .filter((n): n is number => n !== null && n >= 30 && n <= 260)
          .slice(0, 6)
          .map((n) => Math.round(n))
      : undefined;
    tempoCandidates = {
      ...(halfTimeBpm !== null && halfTimeBpm >= 30 && halfTimeBpm <= 260
        ? { halfTimeBpm: Math.round(halfTimeBpm) }
        : {}),
      ...(doubleTimeBpm !== null && doubleTimeBpm >= 30 && doubleTimeBpm <= 260
        ? { doubleTimeBpm: Math.round(doubleTimeBpm) }
        : {}),
      ...(windowBpms && windowBpms.length > 0 ? { windowBpms } : {}),
    };
    if (Object.keys(tempoCandidates).length === 0) tempoCandidates = undefined;
  }

  const analysisNotes = Array.isArray(obj.analysisNotes)
    ? asStringArray(obj.analysisNotes).slice(0, 8).map((s) => s.slice(0, 220))
    : undefined;

  return {
    minHz,
    maxHz,
    medianHz,
    tonicSa: asCleanString(obj.tonicSa, 'C4'),
    swaraSummary: asStringArray(obj.swaraSummary),
    pitchStabilityCents: asFiniteNumber(obj.pitchStabilityCents),
    confidence,
    algorithmVersion: asCleanString(obj.algorithmVersion, 'unknown'),
    sourceType,
    recordedAt: asCleanString(obj.recordedAt, new Date().toISOString()),
    ...(tempoBpm !== null ? { tempoBpm } : {}),
    ...(tempoConfidence !== null ? { tempoConfidence } : {}),
    ...(typeof obj.tempoMethod === 'string' && obj.tempoMethod.trim()
      ? { tempoMethod: obj.tempoMethod.trim() }
      : {}),
    ...(reviewStatus ? { reviewStatus } : {}),
    ...(asNullableString(obj.reviewedBy) ? { reviewedBy: asNullableString(obj.reviewedBy) } : {}),
    ...(asNullableString(obj.reviewedAt) ? { reviewedAt: asNullableString(obj.reviewedAt) } : {}),
    ...(asNullableString(obj.sourceLabel) ? { sourceLabel: asNullableString(obj.sourceLabel) } : {}),
    ...(suitabilityStatus ? { suitabilityStatus } : {}),
    ...(voicedRatio !== undefined ? { voicedRatio } : {}),
    ...(asNullableString(obj.audioProvenance)
      ? { audioProvenance: asNullableString(obj.audioProvenance) }
      : {}),
    ...(dominantPitchClass ? { dominantPitchClass } : {}),
    ...(asNullableString(obj.lowestNote) ? { lowestNote: asNullableString(obj.lowestNote) } : {}),
    ...(asNullableString(obj.highestNote) ? { highestNote: asNullableString(obj.highestNote) } : {}),
    ...(pitchDistribution ? { pitchDistribution } : {}),
    ...(analysisStatus ? { analysisStatus } : {}),
    ...(asNullableString(obj.audioSource)
      ? { audioSource: asNullableString(obj.audioSource)!.slice(0, 120) }
      : {}),
    ...(asNullableString(obj.audioFingerprint)
      ? { audioFingerprint: asNullableString(obj.audioFingerprint)!.slice(0, 64) }
      : {}),
    ...(asNullableString(obj.vocalSeparationModel)
      ? { vocalSeparationModel: asNullableString(obj.vocalSeparationModel)!.slice(0, 80) }
      : {}),
    ...(typeof obj.mlVocalSeparationUsed === 'boolean'
      ? { mlVocalSeparationUsed: obj.mlVocalSeparationUsed }
      : {}),
    ...(tempoStatus ? { tempoStatus } : {}),
    ...(tempoCandidates ? { tempoCandidates } : {}),
    ...(typeof obj.multiSingerFlag === 'boolean' ? { multiSingerFlag: obj.multiSingerFlag } : {}),
    ...(analysisNotes && analysisNotes.length > 0 ? { analysisNotes } : {}),
    ...(asNullableString(obj.analysisError)
      ? { analysisError: asNullableString(obj.analysisError)!.slice(0, 220) }
      : {}),
  };
}

export function validateSongRecord(song: Partial<SongMaster>): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!song.songName?.trim()) errors.push('songName is required.');
  if (!song.artist?.trim()) errors.push('artist is required.');
  if (!song.language?.trim()) errors.push('language is required.');

  if (song.releaseYear !== undefined && song.releaseYear !== null) {
    if (!Number.isInteger(song.releaseYear) || song.releaseYear < 1200 || song.releaseYear > new Date().getFullYear() + 1) {
      errors.push(`releaseYear (${song.releaseYear}) is out of valid range.`);
    }
  }
  if (song.durationSec !== undefined && song.durationSec !== null) {
    if (!Number.isFinite(song.durationSec) || song.durationSec <= 0 || song.durationSec > 7200) {
      errors.push(`durationSec (${song.durationSec}) must be between 1 and 7200 seconds.`);
    }
  }
  if (song.tempoBpm !== undefined && song.tempoBpm !== null) {
    if (!Number.isFinite(song.tempoBpm) || song.tempoBpm < 30 || song.tempoBpm > 260) {
      errors.push(`tempoBpm (${song.tempoBpm}) must be between 30 and 260 BPM.`);
    }
  }
  if (song.imageUrl && !isSafeHttpUrl(song.imageUrl)) {
    errors.push('imageUrl must be a valid http:// or https:// URL.');
  }
  if (song.youtubeUrl) {
    const yt = classifyYouTubeUrl(song.youtubeUrl);
    if (yt.kind === 'search_page') {
      errors.push('youtubeUrl cannot be a search results page; provide a direct recording URL or leave blank.');
    } else if (yt.kind === 'invalid') {
      errors.push(yt.note);
    }
  }
  if (song.sourceLink && !isSafeHttpUrl(song.sourceLink)) {
    warnings.push('sourceLink is not a valid http(s) URL.');
  }
  if (song.pitchProfile) {
    if (song.pitchProfile.maxHz < song.pitchProfile.minHz || song.pitchProfile.minHz <= 0) {
      errors.push('pitchProfile Hz bounds are invalid.');
    }
    if (song.pitchProfile.sourceType === 'synthetic_reference') {
      errors.push('Synthetic calibration signals cannot be saved as a song pitch profile.');
    }
    if (song.pitchProfile.reviewStatus === 'verified' && !song.pitchProfile.reviewedBy?.trim()) {
      warnings.push('pitchProfile marked verified without reviewedBy attribution.');
    }
  }
  if (song.verificationStatus === 'verified' && !song.sourceAttribution?.trim()) {
    warnings.push('Record marked verified without sourceAttribution.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Safely parses and migrates legacy or current Firestore SongMaster JSON records.
 * Never silently discards parse failures and never promotes malformed metadata to verified.
 */
export function parseStoredSongRecord(
  rawJson: unknown,
  fallbackId = 'unknown'
):
  | { ok: true; song: SongMaster; warnings: string[]; migratedFromVersion: number | null }
  | { ok: false; error: string; docId: string; rawPreview: string } {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {
      ok: false,
      docId: fallbackId,
      error: 'Missing or empty payloadJson string.',
      rawPreview: String(rawJson ?? '').slice(0, 140),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      docId: fallbackId,
      error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse failure'}`,
      rawPreview: rawJson.slice(0, 140),
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      docId: fallbackId,
      error: 'payloadJson did not decode to a JSON object.',
      rawPreview: rawJson.slice(0, 140),
    };
  }

  const obj = parsed as Record<string, unknown>;
  const warnings: string[] = [];
  const rawVersion = asFiniteNumber(obj.schemaVersion);
  const migratedFromVersion =
    rawVersion === null ? 1 : rawVersion < CURRENT_SONG_SCHEMA_VERSION ? rawVersion : null;

  const songId = asCleanString(obj.songId, fallbackId);
  const songName = asCleanString(obj.songName);
  const artist = asCleanString(obj.artist);
  const language = asCleanString(obj.language);

  if (!songName || !artist || !language) {
    return {
      ok: false,
      docId: songId || fallbackId,
      error: 'Record is missing required identity field(s): songName, artist, or language.',
      rawPreview: rawJson.slice(0, 140),
    };
  }

  // Verification status — if legacy/malformed, downgrade safely to unverified
  const rawVer = asCleanString(obj.verificationStatus, 'unverified') as VerificationStatus;
  let verificationStatus: VerificationStatus = VALID_VERIFICATION.has(rawVer)
    ? rawVer
    : 'unverified';
  if (!VALID_VERIFICATION.has(rawVer)) {
    warnings.push(`Unknown verificationStatus "${rawVer}" reset to "unverified".`);
  }

  const rawCombo = asCleanString(obj.singerCombination, 'unknown') as SingerCombination;
  const singerCombination: SingerCombination = VALID_COMBOS.has(rawCombo) ? rawCombo : 'unknown';

  const rawDiff = asCleanString(obj.difficulty, 'unknown') as DifficultyLevel;
  const difficulty: DifficultyLevel = VALID_DIFFICULTY.has(rawDiff) ? rawDiff : 'unknown';

  const rawArtwork = asCleanString(obj.artworkKey, 'svg');
  const artworkKey = (VALID_ARTWORK_KEYS.has(rawArtwork)
    ? rawArtwork
    : 'svg') as SongMaster['artworkKey'];

  // Validate image URL safely
  const rawImageUrl = asNullableString(obj.imageUrl);
  let imageUrl: string | null = null;
  if (rawImageUrl) {
    if (isSafeHttpUrl(rawImageUrl)) {
      imageUrl = rawImageUrl;
    } else {
      warnings.push('Unsafe or malformed imageUrl was stripped.');
    }
  }

  // Validate YouTube URL — never promote search page as direct recording
  const rawYoutubeUrl = asNullableString(obj.youtubeUrl);
  let youtubeUrl: string | null = null;
  if (rawYoutubeUrl) {
    const yt = classifyYouTubeUrl(rawYoutubeUrl);
    if (yt.kind === 'direct_recording') {
      youtubeUrl = yt.normalizedUrl;
    } else {
      warnings.push(`youtubeUrl quarantined: ${yt.note}`);
    }
  }

  // Field verification map sanitization
  const fieldVerifications: Record<string, FieldVerificationState> = {};
  if (obj.fieldVerifications && typeof obj.fieldVerifications === 'object' && !Array.isArray(obj.fieldVerifications)) {
    for (const [k, v] of Object.entries(obj.fieldVerifications as Record<string, unknown>)) {
      if (typeof v === 'string' && VALID_FIELD_VERIFICATION.has(v as FieldVerificationState)) {
        fieldVerifications[k] = v as FieldVerificationState;
      }
    }
  }

  // Field origins sanitization
  const fieldOrigins: Record<string, DataOrigin> = {};
  if (obj.fieldOrigins && typeof obj.fieldOrigins === 'object' && !Array.isArray(obj.fieldOrigins)) {
    for (const [k, v] of Object.entries(obj.fieldOrigins as Record<string, unknown>)) {
      if (typeof v === 'string' && VALID_ORIGINS.has(v as DataOrigin)) {
        fieldOrigins[k] = v as DataOrigin;
      }
    }
  }

  const eventSuitability = sanitizeEventSuitability(obj.eventSuitability, warnings);
  const pitchProfile = sanitizePitchProfile(obj.pitchProfile, warnings);

  // If warnings stripped critical metadata from a "verified" record, downgrade to partially_verified
  if (warnings.length > 0 && verificationStatus === 'verified') {
    verificationStatus = 'partially_verified';
    warnings.push('Record verificationStatus lowered to partially_verified due to sanitized fields.');
  }

  const releaseYearRaw = asFiniteNumber(obj.releaseYear);
  const releaseYear =
    releaseYearRaw !== null && Number.isInteger(releaseYearRaw) && releaseYearRaw >= 1200 && releaseYearRaw <= 2100
      ? releaseYearRaw
      : null;

  const durationRaw = asFiniteNumber(obj.durationSec);
  const durationSec = durationRaw !== null && durationRaw > 0 && durationRaw <= 7200 ? durationRaw : null;

  const tempoRaw = asFiniteNumber(obj.tempoBpm);
  const tempoBpm = tempoRaw !== null && tempoRaw >= 30 && tempoRaw <= 260 ? tempoRaw : null;

  const singers = asStringArray(obj.singers);
  const song: SongMaster = {
    schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
    songId,
    songName,
    alternativeNames: asStringArray(obj.alternativeNames),
    language,
    artist,
    singers: singers.length > 0 ? singers : [artist],
    composer: asNullableString(obj.composer),
    lyricist: asNullableString(obj.lyricist),
    musicDirector: asNullableString(obj.musicDirector),
    albumOrMovie: asNullableString(obj.albumOrMovie),
    releaseYear,
    durationSec,
    sourceLink: isSafeHttpUrl(asNullableString(obj.sourceLink)) ? asNullableString(obj.sourceLink) : null,
    verificationStatus,
    category: asCleanString(obj.category, 'Film'),
    genre: asCleanString(obj.genre, 'General'),
    subgenre: asNullableString(obj.subgenre),
    songForm: asCleanString(obj.songForm, 'Melody'),
    musicalStyle: asCleanString(obj.musicalStyle, asCleanString(obj.genre, 'General')),
    traditionalOrFilm: (['traditional', 'film', 'independent', 'classical', 'unknown'].includes(
      asCleanString(obj.traditionalOrFilm)
    )
      ? asCleanString(obj.traditionalOrFilm)
      : 'unknown') as SongMaster['traditionalOrFilm'],
    devotionalClassification: (['devotional', 'semi_devotional', 'non_devotional', 'unknown'].includes(
      asCleanString(obj.devotionalClassification)
    )
      ? asCleanString(obj.devotionalClassification)
      : 'unknown') as SongMaster['devotionalClassification'],
    raga: asNullableString(obj.raga),
    tala: asNullableString(obj.tala),
    tonicSa: asNullableString(obj.tonicSa),
    keySignature: asNullableString(obj.keySignature),
    melodicCharacteristics: asNullableString(obj.melodicCharacteristics),
    tempoBpm,
    soloSuitability: typeof obj.soloSuitability === 'boolean' ? obj.soloSuitability : null,
    duetSuitability: typeof obj.duetSuitability === 'boolean' ? obj.duetSuitability : null,
    groupSuitability: typeof obj.groupSuitability === 'boolean' ? obj.groupSuitability : null,
    singerCombination,
    difficulty,
    difficultyCriteriaNote: asCleanString(obj.difficultyCriteriaNote, 'Legacy record migrated without difficulty note.'),
    stageSuitability: asNullableString(obj.stageSuitability),
    audienceEngagement: (['high', 'moderate', 'contemplative', 'unknown'].includes(
      asCleanString(obj.audienceEngagement)
    )
      ? asCleanString(obj.audienceEngagement)
      : 'unknown') as SongMaster['audienceEngagement'],
    moodTags: asStringArray(obj.moodTags),
    themeTags: asStringArray(obj.themeTags),
    audienceTags: asStringArray(obj.audienceTags),
    ageSuitability: asNullableString(obj.ageSuitability),
    seasonTags: asStringArray(obj.seasonTags),
    occasionTags: asStringArray(obj.occasionTags),
    lyricsAvailable: Boolean(obj.lyricsAvailable),
    lyricsSource: asNullableString(obj.lyricsSource),
    lyricsUrl: isSafeHttpUrl(asNullableString(obj.lyricsUrl)) ? asNullableString(obj.lyricsUrl) : null,
    karaokeAvailable: Boolean(obj.karaokeAvailable),
    karaokeSource: asNullableString(obj.karaokeSource),
    audioAvailable: Boolean(obj.audioAvailable),
    audioSource: asNullableString(obj.audioSource),
    artworkKey,
    imageUrl,
    imageSource: asNullableString(obj.imageSource),
    youtubeUrl,
    youtubeTitle: asNullableString(obj.youtubeTitle),
    youtubeSource: asNullableString(obj.youtubeSource),
    youtubeVerificationStatus: VALID_VERIFICATION.has(
      asCleanString(obj.youtubeVerificationStatus) as VerificationStatus
    )
      ? (asCleanString(obj.youtubeVerificationStatus) as VerificationStatus)
      : 'unverified',
    sourceAttribution: asCleanString(obj.sourceAttribution, 'Legacy Firestore Record'),
    fieldVerifications,
    fieldOrigins,
    reviewerNotes: asCleanString(obj.reviewerNotes),
    lastReviewedDate: asCleanString(obj.lastReviewedDate, new Date().toISOString().slice(0, 10)),
    missingFields: [],
    eventSuitability,
    pitchProfile,
  };

  song.fieldOrigins = inferDefaultFieldOrigins(song);
  song.missingFields = computeMissingFields(song);

  return { ok: true, song, warnings, migratedFromVersion };
}

export function parseStoredCandidateRecord(rawJson: unknown):
  | { ok: true; proposedSong: Partial<SongMaster>; warnings: string[] }
  | { ok: false; error: string } {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Empty candidate payload.' };
  }
  try {
    const obj = JSON.parse(rawJson);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, error: 'Candidate payload is not a JSON object.' };
    }
    const warnings: string[] = [];
    const copy = { ...(obj as Record<string, unknown>) };
    if (copy.youtubeUrl) {
      const yt = classifyYouTubeUrl(String(copy.youtubeUrl));
      if (yt.kind !== 'direct_recording') {
        warnings.push(`Removed invalid/search YouTube link: ${yt.note}`);
        copy.youtubeUrl = null;
      } else {
        copy.youtubeUrl = yt.normalizedUrl;
      }
    }
    if (copy.imageUrl && !isSafeHttpUrl(String(copy.imageUrl))) {
      warnings.push('Removed unsafe imageUrl.');
      copy.imageUrl = null;
    }
    return { ok: true, proposedSong: copy as Partial<SongMaster>, warnings };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid candidate JSON: ${err instanceof Error ? err.message : 'parse error'}`,
    };
  }
}

/**
 * Safely serializes a song record for Firestore storage WITHOUT mid-string truncation.
 */
export function serializeSongForStorage(
  song: Partial<SongMaster>,
  maxChars = MAX_FIRESTORE_PAYLOAD_CHARS
): { ok: true; json: string; byteLength: number } | { ok: false; error: string; byteLength: number } {
  const payload = {
    ...song,
    schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
  };
  const json = JSON.stringify(payload);
  const byteLength = json.length;
  if (byteLength > maxChars) {
    return {
      ok: false,
      byteLength,
      error: `Song payload (${byteLength} chars) exceeds the ${maxChars}-char Firestore limit. Trim long notes or extra metadata before saving.`,
    };
  }
  return { ok: true, json, byteLength };
}

export function formatUserError(err: unknown): string {
  if (err instanceof Error) {
    // Handle structured JSON errors emitted by handleFirestoreError cleanly
    if (err.message.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string; operationType?: string; path?: string };
        if (parsed.error) {
          return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        // fall through
      }
    }
    return err.message;
  }
  return 'An unexpected error occurred.';
}
