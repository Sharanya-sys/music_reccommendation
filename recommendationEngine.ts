import type {
  DimensionContribution,
  DimensionWeights,
  DurationRangeFilter,
  PitchClass,
  RecommendationQuery,
  RecommendationResult,
  SongMaster,
  TempoRangeFilter,
} from '../types/pitchmatch';
import { computeMissingFields, PITCH_CLASSES } from './dataValidation.ts';
import { computeSongSingerCompatibility, extractPitchClassFromNote } from './pitchAnalysis.ts';

export const RECOMMENDATION_ALGORITHM_VERSION = 'v2.0-weighted-cov';

export const DEFAULT_DIMENSION_WEIGHTS: DimensionWeights = {
  event: 0.22,
  language: 0.11,
  singerCombination: 0.10,
  pitch: 0.13,
  mood: 0.08,
  theme: 0.06,
  audience: 0.06,
  difficulty: 0.06,
  classification: 0.05,
  season: 0.02,
  occasion: 0.03,
  tempo: 0.03,
  duration: 0.02,
  tala: 0.02,
  practical: 0.01,
};

export const DEFAULT_RECOMMENDATION_QUERY: RecommendationQuery = {
  eventId: 'any',
  subEventId: 'any',
  language: 'any',
  category: 'any',
  genre: 'any',
  songForm: 'any',
  singerCombination: 'any',
  raga: 'any',
  tala: 'any',
  difficulty: 'any',
  audience: 'any',
  mood: 'any',
  theme: 'any',
  season: 'any',
  occasion: 'any',
  tempoRange: 'any',
  durationRange: 'any',
  preferredPitchClass: 'any',
  performanceFormat: 'any',
  requireLyrics: false,
  requireKaraoke: false,
  searchText: '',
  strictLanguage: false,
  strictSingerCombination: false,
  usePitchCompatibility: true,
  singerProfile: null,
  weights: { ...DEFAULT_DIMENSION_WEIGHTS },
  likedSongIds: [],
  dislikedSongIds: [],
};

function isActive(val: string | undefined | null): boolean {
  return Boolean(val && val !== 'any' && val.trim() !== '');
}

function textMatches(haystack: string | null | undefined, needle: string): boolean {
  if (!haystack) return false;
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

function languageMatches(songLanguage: string, requested: string): 'exact' | 'partial' | 'none' {
  const s = songLanguage.toLowerCase().trim();
  const r = requested.toLowerCase().trim();
  if (s === r) return 'exact';
  const tokens = s
    .split(/[/,&]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.includes(r)) return 'partial';
  return 'none';
}

function arrayMatches(items: string[], target: string): boolean {
  const t = target.toLowerCase();
  return items.some((item) => item.toLowerCase() === t || item.toLowerCase().includes(t));
}

export function classifyTempoBucket(bpm: number): Exclude<TempoRangeFilter, 'any'> {
  if (bpm < 85) return 'slow';
  if (bpm <= 120) return 'moderate';
  return 'fast';
}

export function classifyDurationBucket(durationSec: number): Exclude<DurationRangeFilter, 'any'> {
  if (durationSec <= 210) return 'short';
  if (durationSec <= 330) return 'medium';
  return 'long';
}

export function extractDynamicFilterOptions(songs: SongMaster[]) {
  const uniqueSorted = (vals: Array<string | null | undefined>) =>
    Array.from(
      new Set(
        vals
          .map((v) => v?.trim())
          .filter((v): v is string => Boolean(v && v.toLowerCase() !== 'unknown'))
      )
    ).sort((a, b) => a.localeCompare(b));

  const tempoCount = songs.filter((s) => s.tempoBpm !== null).length;
  const durationCount = songs.filter((s) => s.durationSec !== null).length;
  const pitchCount = songs.filter((s) => s.pitchProfile !== null).length;

  return {
    languages: uniqueSorted(songs.map((s) => s.language)),
    categories: uniqueSorted(songs.map((s) => s.category)),
    genres: uniqueSorted(songs.map((s) => s.genre)),
    songForms: uniqueSorted(songs.map((s) => s.songForm)),
    ragas: uniqueSorted(songs.map((s) => s.raga)),
    talas: uniqueSorted(songs.map((s) => s.tala)),
    moods: uniqueSorted(songs.flatMap((s) => s.moodTags)),
    themes: uniqueSorted(songs.flatMap((s) => s.themeTags)),
    audiences: uniqueSorted(songs.flatMap((s) => s.audienceTags)),
    seasons: uniqueSorted(songs.flatMap((s) => s.seasonTags)),
    occasions: uniqueSorted(songs.flatMap((s) => s.occasionTags)),
    difficulties: (['beginner', 'intermediate', 'advanced', 'virtuoso'] as const).filter((d) =>
      songs.some((s) => s.difficulty === d)
    ),
    // User-facing singer combinations exclude legacy 'group' while preserving existing song records
    singerCombinations: (
      ['solo_male', 'solo_female', 'duet_mixed', 'duet_male', 'duet_female'] as const
    ).filter((c) => songs.some((s) => s.singerCombination === c)),
    pitchClasses: [...PITCH_CLASSES] as PitchClass[],
    tempoBuckets: tempoCount > 0 ? (['slow', 'moderate', 'fast'] as const) : ([] as const),
    durationBuckets: durationCount > 0 ? (['short', 'medium', 'long'] as const) : ([] as const),
    counts: {
      tempoPopulated: tempoCount,
      durationPopulated: durationCount,
      pitchMeasured: pitchCount,
      talaPopulated: songs.filter((s) => Boolean(s.tala?.trim())).length,
      ragaPopulated: songs.filter((s) => Boolean(s.raga?.trim())).length,
      occasionPopulated: songs.filter((s) => s.occasionTags.length > 0).length,
      seasonPopulated: songs.filter((s) => s.seasonTags.length > 0).length,
      lyricsAvailable: songs.filter((s) => s.lyricsAvailable).length,
      karaokeAvailable: songs.filter((s) => s.karaokeAvailable).length,
    },
  };
}

export function recommendSongs(
  songs: SongMaster[],
  query: RecommendationQuery
): {
  results: RecommendationResult[];
  excludedByHardConstraints: Array<{ songId: string; songName: string; reason: string }>;
} {
  const excludedByHardConstraints: Array<{ songId: string; songName: string; reason: string }> = [];
  const scored: RecommendationResult[] = [];
  const seenIds = new Set<string>();

  const searchLower = query.searchText.trim().toLowerCase();

  for (const song of songs) {
    // Guarantee zero duplicate recommendations even if upstream contains duplicates
    if (seenIds.has(song.songId)) continue;
    seenIds.add(song.songId);

    // Exclude explicitly rejected song records from recommendations
    if (song.verificationStatus === 'rejected') {
      excludedByHardConstraints.push({
        songId: song.songId,
        songName: song.songName,
        reason: 'Record marked rejected during admin verification review.',
      });
      continue;
    }

    // 1. Search filter (hard text match across song identity)
    if (searchLower) {
      const searchable = [
        song.songName,
        ...song.alternativeNames,
        song.artist,
        song.composer ?? '',
        song.lyricist ?? '',
        song.albumOrMovie ?? '',
        song.language,
        song.raga ?? '',
        song.tala ?? '',
        ...song.moodTags,
        ...song.themeTags,
        ...song.occasionTags,
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(searchLower)) {
        continue;
      }
    }

    // 2. Hard Constraints
    if (query.strictLanguage && isActive(query.language)) {
      if (languageMatches(song.language, query.language) === 'none') {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: `Language (${song.language}) does not match strictly required ${query.language}.`,
        });
        continue;
      }
    }

    if (query.strictSingerCombination && isActive(query.singerCombination)) {
      if (song.singerCombination !== query.singerCombination) {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: `Singer combination (${song.singerCombination}) does not match strictly required ${query.singerCombination}.`,
        });
        continue;
      }
    }

    if (query.performanceFormat !== 'any') {
      if (query.performanceFormat === 'solo' && song.soloSuitability === false) {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: 'Marked unsuitable for solo presentation.',
        });
        continue;
      }
      if (query.performanceFormat === 'duet' && song.duetSuitability === false) {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: 'Marked unsuitable for duet presentation.',
        });
        continue;
      }
      if (query.performanceFormat === 'group' && song.groupSuitability === false) {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: 'Marked unsuitable for group presentation.',
        });
        continue;
      }
    }

    if (query.requireLyrics && !song.lyricsAvailable) {
      excludedByHardConstraints.push({
        songId: song.songId,
        songName: song.songName,
        reason: 'Lyrics source unavailable.',
      });
      continue;
    }

    if (query.requireKaraoke && !song.karaokeAvailable) {
      excludedByHardConstraints.push({
        songId: song.songId,
        songName: song.songName,
        reason: 'Karaoke/backing track unavailable.',
      });
      continue;
    }

    // Strict event restriction: if explicitly marked 'not_suitable' for requested event/sub-event, exclude!
    if (isActive(query.eventId)) {
      const explicitNotSuitable = song.eventSuitability.find(
        (e) =>
          e.eventId === query.eventId &&
          (!isActive(query.subEventId) || e.subEventId === query.subEventId || e.subEventId === null) &&
          e.suitability === 'not_suitable'
      );
      if (explicitNotSuitable) {
        excludedByHardConstraints.push({
          songId: song.songId,
          songName: song.songName,
          reason: `Explicitly unsuitable for selected event: ${explicitNotSuitable.reason}`,
        });
        continue;
      }
    }

    // 3. Multi-Dimensional Scoring
    const breakdown: DimensionContribution[] = [];
    const mismatches: string[] = [];
    const missingDimensions: string[] = [];

    // Dimension A: Event & Sub-Event Compatibility
    if (isActive(query.eventId)) {
      const exactSub = isActive(query.subEventId)
        ? song.eventSuitability.find(
            (e) => e.eventId === query.eventId && e.subEventId === query.subEventId
          )
        : undefined;
      const mainEventMatch = song.eventSuitability.find((e) => e.eventId === query.eventId);
      const chosen = exactSub ?? mainEventMatch;

      if (!chosen) {
        if (song.eventSuitability.length === 0) {
          missingDimensions.push('Event Suitability');
          breakdown.push({
            dimension: 'Event & Sub-Event',
            status: 'missing',
            score: 0,
            weight: query.weights.event,
            detail: 'No event suitability assessments recorded yet.',
          });
        } else {
          mismatches.push(`Not mapped to requested event (${query.eventId})`);
          breakdown.push({
            dimension: 'Event & Sub-Event',
            status: 'mismatch',
            score: 5,
            weight: query.weights.event,
            detail: 'Song has event associations for other programmes, not this event.',
          });
        }
      } else {
        const baseMap = {
          highly_suitable: 100,
          suitable: 82,
          conditionally_suitable: 58,
          not_suitable: 0,
          unknown: 0,
        };
        const subFactor = exactSub ? 1 : isActive(query.subEventId) ? 0.85 : 1;
        const verFactor =
          chosen.verificationStatus === 'verified'
            ? 1
            : chosen.verificationStatus === 'partially_verified'
              ? 0.95
              : 0.85;
        const rawScore = baseMap[chosen.suitability] * subFactor * verFactor;
        const verNote =
          chosen.verificationStatus === 'unverified'
            ? ' [Pending verification]'
            : chosen.verificationStatus === 'partially_verified'
              ? ' [Source-attributed]'
              : '';
        breakdown.push({
          dimension: 'Event & Sub-Event',
          status:
            chosen.suitability === 'unknown'
              ? 'missing'
              : chosen.suitability === 'conditionally_suitable'
                ? 'partial'
                : 'matched',
          score: Math.round(rawScore),
          weight: query.weights.event,
          detail: `${chosen.suitability.replace('_', ' ')}${verNote}: ${chosen.reason}`,
        });
        if (chosen.suitability === 'unknown') {
          missingDimensions.push('Event Suitability');
        }
      }
    }

    // Dimension B: Language
    if (isActive(query.language)) {
      const langMatch = languageMatches(song.language, query.language);
      const score = langMatch === 'exact' ? 100 : langMatch === 'partial' ? 75 : 0;
      if (langMatch === 'none') mismatches.push(`Language is ${song.language} (requested ${query.language})`);
      breakdown.push({
        dimension: 'Language',
        status: langMatch === 'exact' ? 'matched' : langMatch === 'partial' ? 'partial' : 'mismatch',
        score,
        weight: query.weights.language,
        detail:
          langMatch === 'exact'
            ? `Exact match (${song.language})`
            : langMatch === 'partial'
              ? `Multi-lingual includes ${query.language}`
              : `Song is in ${song.language}`,
      });
    }

    // Dimension C: Singer Combination & Format
    if (isActive(query.singerCombination) || query.performanceFormat !== 'any') {
      if (song.singerCombination === 'unknown') {
        missingDimensions.push('Singer Combination');
        breakdown.push({
          dimension: 'Singer Format',
          status: 'missing',
          score: 0,
          weight: query.weights.singerCombination,
          detail: 'Singer combination metadata missing.',
        });
      } else {
        let score = 100;
        let status: DimensionContribution['status'] = 'matched';
        let detail = `Format: ${song.singerCombination.replace('_', ' ')}`;

        if (isActive(query.singerCombination) && song.singerCombination !== query.singerCombination) {
          const sameFamily =
            (query.singerCombination.startsWith('solo') && song.soloSuitability) ||
            (query.singerCombination.startsWith('duet') && song.duetSuitability);
          score = sameFamily ? 55 : 10;
          status = sameFamily ? 'partial' : 'mismatch';
          if (!sameFamily) mismatches.push(`Singer combo is ${song.singerCombination.replace('_', ' ')}`);
          detail = `Song is ${song.singerCombination.replace('_', ' ')} (requested ${query.singerCombination.replace('_', ' ')})`;
        }
        breakdown.push({
          dimension: 'Singer Format',
          status,
          score,
          weight: query.weights.singerCombination,
          detail,
        });
      }
    }

    // Dimension D: Pitch & Vocal Compatibility (supports full Hz range OR simple pitch class C..B)
    // Unconfirmed placeholder defaults (pitchSource === 'default') never act as real singer pitch.
    const explicitPitchClass =
      query.preferredPitchClass !== 'any' ? query.preferredPitchClass : null;
    const hasConfirmedSingerPitch =
      Boolean(query.singerProfile) && query.singerProfile?.pitchSource !== 'default';
    const shouldEvaluatePitch =
      Boolean(explicitPitchClass) || (query.usePitchCompatibility && hasConfirmedSingerPitch);

    const pitchComp = shouldEvaluatePitch
      ? computeSongSingerCompatibility(song, query.singerProfile, explicitPitchClass)
      : null;

    if (pitchComp) {
      if (pitchComp.confidence === 'unmeasured') {
        missingDimensions.push('Song Pitch Profile');
        breakdown.push({
          dimension: 'Vocal Pitch Match',
          status: 'missing',
          score: 0,
          weight: query.weights.pitch,
          detail: pitchComp.summary,
        });
      } else {
        const songPc =
          extractPitchClassFromNote(song.pitchProfile?.tonicSa) ??
          extractPitchClassFromNote(song.tonicSa) ??
          extractPitchClassFromNote(song.keySignature);
        if (!pitchComp.compatible) {
          mismatches.push(
            pitchComp.mode === 'pitch_class_only'
              ? `Song reference key (${songPc ?? 'unrecorded'}) differs from ${explicitPitchClass ?? query.singerProfile?.preferredPitchClass ?? 'your pitch'}`
              : `Vocal range overlap is ${pitchComp.registerOverlapPct}%`
          );
        }
        breakdown.push({
          dimension:
            pitchComp.mode === 'pitch_class_only' ? 'Pitch Class Alignment' : 'Vocal Pitch Match',
          status: pitchComp.score >= 75 ? 'matched' : pitchComp.score >= 45 ? 'partial' : 'mismatch',
          score: pitchComp.score,
          weight: query.weights.pitch,
          detail: pitchComp.summary,
        });
      }
    }

    // Dimension E: Mood
    if (isActive(query.mood)) {
      if (song.moodTags.length === 0) {
        missingDimensions.push('Mood Tags');
        breakdown.push({
          dimension: 'Mood',
          status: 'missing',
          score: 0,
          weight: query.weights.mood,
          detail: 'Mood tags missing.',
        });
      } else {
        const matched = arrayMatches(song.moodTags, query.mood);
        if (!matched) mismatches.push(`Mood (${song.moodTags.join(', ')}) differs from ${query.mood}`);
        breakdown.push({
          dimension: 'Mood',
          status: matched ? 'matched' : 'mismatch',
          score: matched ? 100 : 15,
          weight: query.weights.mood,
          detail: matched ? `Matches ${query.mood}` : `Tagged as ${song.moodTags.join(', ')}`,
        });
      }
    }

    // Dimension F: Theme
    if (isActive(query.theme)) {
      if (song.themeTags.length === 0) {
        missingDimensions.push('Theme Tags');
        breakdown.push({
          dimension: 'Theme',
          status: 'missing',
          score: 0,
          weight: query.weights.theme,
          detail: 'Lyrical theme tags missing.',
        });
      } else {
        const matched = arrayMatches(song.themeTags, query.theme);
        if (!matched) mismatches.push(`Theme (${song.themeTags.join(', ')}) differs from ${query.theme}`);
        breakdown.push({
          dimension: 'Theme',
          status: matched ? 'matched' : 'mismatch',
          score: matched ? 100 : 10,
          weight: query.weights.theme,
          detail: matched ? `Theme aligns with ${query.theme}` : `Themes: ${song.themeTags.join(', ')}`,
        });
      }
    }

    // Dimension G: Audience Suitability
    if (isActive(query.audience)) {
      if (song.audienceTags.length === 0) {
        missingDimensions.push('Audience Tags');
        breakdown.push({
          dimension: 'Audience',
          status: 'missing',
          score: 0,
          weight: query.weights.audience,
          detail: 'Audience suitability unrecorded.',
        });
      } else {
        const matched = arrayMatches(song.audienceTags, query.audience);
        const generalFallback = !matched && arrayMatches(song.audienceTags, 'General Audience');
        const score = matched ? 100 : generalFallback ? 65 : 10;
        if (!matched && !generalFallback) mismatches.push(`Audience targets ${song.audienceTags.join(', ')}`);
        breakdown.push({
          dimension: 'Audience',
          status: matched ? 'matched' : generalFallback ? 'partial' : 'mismatch',
          score,
          weight: query.weights.audience,
          detail: matched ? `Suited for ${query.audience}` : `Suited for ${song.audienceTags.join(', ')}`,
        });
      }
    }

    // Dimension H: Difficulty
    if (isActive(query.difficulty)) {
      if (song.difficulty === 'unknown') {
        missingDimensions.push('Difficulty');
        breakdown.push({
          dimension: 'Difficulty',
          status: 'missing',
          score: 0,
          weight: query.weights.difficulty,
          detail: 'Difficulty level unverified.',
        });
      } else {
        const order = ['beginner', 'intermediate', 'advanced', 'virtuoso'];
        const diffDist = Math.abs(order.indexOf(song.difficulty) - order.indexOf(query.difficulty));
        const score = diffDist === 0 ? 100 : diffDist === 1 ? 60 : 15;
        if (diffDist >= 2) mismatches.push(`Difficulty is ${song.difficulty} (requested ${query.difficulty})`);
        breakdown.push({
          dimension: 'Difficulty',
          status: diffDist === 0 ? 'matched' : diffDist === 1 ? 'partial' : 'mismatch',
          score,
          weight: query.weights.difficulty,
          detail: `${song.difficulty} — ${song.difficultyCriteriaNote}`,
        });
      }
    }

    // Dimension I: Classification (Category, Genre, Song Form, Raga)
    if (
      isActive(query.category) ||
      isActive(query.genre) ||
      isActive(query.songForm) ||
      isActive(query.raga)
    ) {
      let checks = 0;
      let pts = 0;
      const notes: string[] = [];

      if (isActive(query.category)) {
        checks++;
        if (song.category.toLowerCase() === query.category.toLowerCase()) {
          pts += 100;
          notes.push(song.category);
        } else {
          mismatches.push(`Category is ${song.category}`);
        }
      }
      if (isActive(query.genre)) {
        checks++;
        if (textMatches(song.genre, query.genre)) {
          pts += 100;
          notes.push(song.genre);
        } else {
          mismatches.push(`Genre is ${song.genre}`);
        }
      }
      if (isActive(query.songForm)) {
        checks++;
        if (textMatches(song.songForm, query.songForm)) {
          pts += 100;
          notes.push(song.songForm);
        } else {
          mismatches.push(`Form is ${song.songForm}`);
        }
      }
      if (isActive(query.raga)) {
        if (!song.raga) {
          missingDimensions.push('Raga');
        } else {
          checks++;
          if (textMatches(song.raga, query.raga)) {
            pts += 100;
            notes.push(`Raga ${song.raga}`);
          } else {
            mismatches.push(`Raga is ${song.raga}`);
          }
        }
      }

      if (checks === 0) {
        breakdown.push({
          dimension: 'Musical Classification',
          status: 'missing',
          score: 0,
          weight: query.weights.classification,
          detail: 'Requested raga/classification field is missing on this record.',
        });
      } else {
        const avg = Math.round(pts / checks);
        breakdown.push({
          dimension: 'Musical Classification',
          status: avg >= 80 ? 'matched' : avg >= 40 ? 'partial' : 'mismatch',
          score: avg,
          weight: query.weights.classification,
          detail: notes.length > 0 ? `Matched: ${notes.join(', ')}` : `${song.category} · ${song.genre}`,
        });
      }
    }

    // Dimension J: Tala (explicitly separate, only when verified/populated)
    if (isActive(query.tala)) {
      if (!song.tala?.trim()) {
        missingDimensions.push('Tala');
        breakdown.push({
          dimension: 'Tala',
          status: 'missing',
          score: 0,
          weight: query.weights.tala,
          detail: 'Tala metadata not recorded for this song.',
        });
      } else {
        const matched = textMatches(song.tala, query.tala);
        if (!matched) mismatches.push(`Tala is ${song.tala} (requested ${query.tala})`);
        breakdown.push({
          dimension: 'Tala',
          status: matched ? 'matched' : 'mismatch',
          score: matched ? 100 : 10,
          weight: query.weights.tala,
          detail: matched ? `Matches ${song.tala}` : `Tala: ${song.tala}`,
        });
      }
    }

    // Dimension K: Season / Festival
    if (isActive(query.season)) {
      if (song.seasonTags.length === 0) {
        missingDimensions.push('Season Suitability');
        breakdown.push({
          dimension: 'Season / Festival',
          status: 'missing',
          score: 0,
          weight: query.weights.season,
          detail: 'No seasonal metadata recorded.',
        });
      } else {
        const matched = arrayMatches(song.seasonTags, query.season);
        if (!matched) mismatches.push(`Seasons (${song.seasonTags.join(', ')}) differ from ${query.season}`);
        breakdown.push({
          dimension: 'Season / Festival',
          status: matched ? 'matched' : 'mismatch',
          score: matched ? 100 : 15,
          weight: query.weights.season,
          detail: matched ? `Suited for ${query.season}` : `Seasons: ${song.seasonTags.join(', ')}`,
        });
      }
    }

    // Dimension L: Occasion
    if (isActive(query.occasion)) {
      if (song.occasionTags.length === 0) {
        missingDimensions.push('Occasion Tags');
        breakdown.push({
          dimension: 'Occasion',
          status: 'missing',
          score: 0,
          weight: query.weights.occasion,
          detail: 'Occasion metadata not recorded.',
        });
      } else {
        const matched = arrayMatches(song.occasionTags, query.occasion);
        if (!matched) mismatches.push(`Occasions (${song.occasionTags.join(', ')}) differ from ${query.occasion}`);
        breakdown.push({
          dimension: 'Occasion',
          status: matched ? 'matched' : 'mismatch',
          score: matched ? 100 : 15,
          weight: query.weights.occasion,
          detail: matched ? `Matches occasion: ${query.occasion}` : `Occasions: ${song.occasionTags.join(', ')}`,
        });
      }
    }

    // Dimension M: Tempo / BPM
    if (query.tempoRange !== 'any') {
      if (song.tempoBpm === null || !Number.isFinite(song.tempoBpm)) {
        missingDimensions.push('Tempo (BPM)');
        breakdown.push({
          dimension: 'Tempo / BPM',
          status: 'missing',
          score: 0,
          weight: query.weights.tempo,
          detail: 'Tempo (BPM) has not been measured for this song.',
        });
      } else {
        const bucket = classifyTempoBucket(song.tempoBpm);
        const exact = bucket === query.tempoRange;
        const adjacent =
          (bucket === 'moderate' && (query.tempoRange === 'slow' || query.tempoRange === 'fast')) ||
          (query.tempoRange === 'moderate' && (bucket === 'slow' || bucket === 'fast'));
        const score = exact ? 100 : adjacent ? 50 : 10;
        if (!exact) mismatches.push(`Tempo is ${song.tempoBpm} BPM (${bucket})`);
        breakdown.push({
          dimension: 'Tempo / BPM',
          status: exact ? 'matched' : adjacent ? 'partial' : 'mismatch',
          score,
          weight: query.weights.tempo,
          detail: `${song.tempoBpm} BPM (${bucket})`,
        });
      }
    }

    // Dimension N: Duration
    if (query.durationRange !== 'any') {
      if (song.durationSec === null || !Number.isFinite(song.durationSec)) {
        missingDimensions.push('Duration');
        breakdown.push({
          dimension: 'Duration',
          status: 'missing',
          score: 0,
          weight: query.weights.duration,
          detail: 'Duration not recorded for this song.',
        });
      } else {
        const bucket = classifyDurationBucket(song.durationSec);
        const mins = Math.floor(song.durationSec / 60);
        const secs = String(Math.round(song.durationSec % 60)).padStart(2, '0');
        const exact = bucket === query.durationRange;
        const adjacent =
          (bucket === 'medium' && (query.durationRange === 'short' || query.durationRange === 'long')) ||
          (query.durationRange === 'medium' && (bucket === 'short' || bucket === 'long'));
        const score = exact ? 100 : adjacent ? 55 : 15;
        if (!exact) mismatches.push(`Duration is ${mins}:${secs} (${bucket})`);
        breakdown.push({
          dimension: 'Duration',
          status: exact ? 'matched' : adjacent ? 'partial' : 'mismatch',
          score,
          weight: query.weights.duration,
          detail: `${mins}:${secs} (${bucket})`,
        });
      }
    }

    // Dimension O: Practical Availability (Lyrics / Karaoke)
    if (query.requireLyrics || query.requireKaraoke) {
      const checks: string[] = [];
      if (query.requireLyrics) checks.push('lyrics verified available');
      if (query.requireKaraoke) checks.push('karaoke/backing track available');
      breakdown.push({
        dimension: 'Lyrics & Karaoke Availability',
        status: 'matched',
        score: 100,
        weight: query.weights.practical,
        detail: `Satisfies hard requirement: ${checks.join(' & ')}.`,
      });
    }

    // Fallback baseline if user has NO active filters at all ("Explore All")
    if (breakdown.length === 0) {
      const dynamicMissing = computeMissingFields(song);
      const richness = Math.max(0, 100 - dynamicMissing.length * 4);
      const verBonus =
        song.verificationStatus === 'verified'
          ? 95
          : song.verificationStatus === 'partially_verified'
            ? 75
            : 50;
      const verifiedEvents = song.eventSuitability.filter((e) => e.verificationStatus === 'verified').length;
      const pendingEvents = song.eventSuitability.length - verifiedEvents;
      breakdown.push({
        dimension: 'Catalogue Readiness & Verification',
        status: song.verificationStatus === 'verified' ? 'matched' : 'partial',
        score: Math.round((richness + verBonus) / 2),
        weight: 1,
        detail: `${song.verificationStatus.replace('_', ' ')} record · ${verifiedEvents} verified event link${verifiedEvents === 1 ? '' : 's'}, ${pendingEvents} pending review.`,
      });
    }

    // 4. Separate Data Coverage & Compatibility Scoring
    const activeWeightSum = breakdown.reduce((sum, b) => sum + b.weight, 0);
    const observedDims = breakdown.filter((b) => b.status !== 'missing');
    const observedWeightSum = observedDims.reduce((sum, b) => sum + b.weight, 0);

    const dataCoveragePct =
      activeWeightSum > 0 ? Math.round((observedWeightSum / activeWeightSum) * 100) : 100;

    // Raw compatibility calculated ONLY over observed dimensions (missing metadata is never counted as a match!)
    const rawCompatibility =
      observedWeightSum > 0
        ? observedDims.reduce((sum, b) => sum + b.score * b.weight, 0) / observedWeightSum
        : 0;

    // Verification reliability bonus/penalty
    const verificationBonus =
      song.verificationStatus === 'verified'
        ? 3
        : song.verificationStatus === 'partially_verified'
          ? 0
          : -5;

    // Personal feedback adjustment (deterministic, bounded strictly within [-8, +8])
    let personalAdjustment = 0;
    if (query.likedSongIds.includes(song.songId)) personalAdjustment += 6;
    if (query.dislikedSongIds.includes(song.songId)) personalAdjustment -= 8;

    const compatibilityScore = Math.max(0, Math.min(100, Math.round(rawCompatibility)));

    // Coverage-damped ranking score prevents sparse 1-field records from beating complete records.
    // Guard to 0 when ZERO requested dimensions have observed metadata (no phantom bonuses).
    const coverageFactor = 0.55 + 0.45 * (dataCoveragePct / 100);
    const rankingScore =
      observedWeightSum === 0
        ? 0
        : Number(
            Math.max(
              0,
              Math.min(100, rawCompatibility * coverageFactor + verificationBonus + personalAdjustment)
            ).toFixed(1)
          );

    const confidenceLabel: RecommendationResult['confidenceLabel'] =
      dataCoveragePct >= 75 && song.verificationStatus === 'verified'
        ? 'High'
        : dataCoveragePct >= 45
          ? 'Moderate'
          : 'Low';

    const matchedLabels = breakdown
      .filter((b) => b.status === 'matched')
      .map((b) => b.dimension);
    const explanation =
      matchedLabels.length > 0
        ? `Ranked #0 with ${compatibilityScore}% compatibility across ${matchedLabels.join(', ')} (${dataCoveragePct}% metadata coverage).`
        : `Compatibility ${compatibilityScore}% (${dataCoveragePct}% metadata coverage; ${missingDimensions.length} unmeasured dimension${missingDimensions.length === 1 ? '' : 's'}).`;

    scored.push({
      song,
      rank: 0,
      compatibilityScore,
      rankingScore,
      dataCoveragePct,
      confidenceLabel,
      dimensionBreakdown: breakdown,
      mismatches,
      missingDimensions,
      pitchCompatibility: pitchComp,
      personalAdjustment,
      explanation,
    });
  }

  // Deterministic stable sort: rankingScore DESC -> compatibilityScore DESC -> dataCoveragePct DESC -> songId ASC
  scored.sort((a, b) => {
    if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
    if (b.compatibilityScore !== a.compatibilityScore) return b.compatibilityScore - a.compatibilityScore;
    if (b.dataCoveragePct !== a.dataCoveragePct) return b.dataCoveragePct - a.dataCoveragePct;
    return a.song.songId.localeCompare(b.song.songId);
  });

  scored.forEach((item, idx) => {
    item.rank = idx + 1;
    item.explanation = item.explanation.replace('Ranked #0', `Ranked #${item.rank}`);
  });

  return {
    results: scored,
    excludedByHardConstraints,
  };
}
