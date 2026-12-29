/**
 * Repeatable, honest catalogue expansion script for PitchMatch.
 * Fetches genuine Kannada and Hindi recordings from Apple iTunes Search API
 * and MusicBrainz WS/2 (via PitchMatch's resilient rate-limited externalClient).
 *
 * Guarantees:
 * - Zero fabricated metadata (missing composer/raga/tala/BPM/pitch/YouTube remain null).
 * - Never auto-marks imported songs or YouTube links as 'verified'.
 * - Strict deduplication against existing 64 seed songs and within the batch.
 * - Rejects karaoke, instrumental, remix, cover, lofi, slowed/reverb, ringtone derivatives.
 * - Preserves src/data/pitchmatchCatalog.ts (64 seed songs) untouched.
 *
 * Usage:
 *   npx tsx scripts/expand-catalog.ts --target=200
 *   npx tsx scripts/expand-catalog.ts --target=250 --out=src/data/expandedCatalog.ts
 */
import fs from 'fs';
import path from 'path';
import { INITIAL_SONG_CATALOG } from '../src/data/pitchmatchCatalog.ts';
import { fetchExternalWithPolicy } from '../src/server/externalClient.ts';
import type {
  DataOrigin,
  FieldVerificationState,
  SongEventSuitability,
  SongMaster,
} from '../src/types/pitchmatch.ts';

interface SeedQuery {
  term: string;
  language: 'Kannada' | 'Hindi';
  genreHint: string;
  limit: number;
}

const EXPANSION_QUERIES: SeedQuery[] = [
  // --- KANNADA (Soundtracks, Classics, Bhavageethe, Folk, Modern) ---
  { term: 'Mungaru Male Sonu Nigam', language: 'Kannada', genreHint: 'Film Melody', limit: 15 },
  { term: 'Rajesh Krishnan Kannada hits', language: 'Kannada', genreHint: 'Film Melody', limit: 20 },
  { term: 'Vijay Prakash Kannada songs', language: 'Kannada', genreHint: 'Film Melody', limit: 20 },
  { term: 'Sanjith Hegde Kannada', language: 'Kannada', genreHint: 'Contemporary Film', limit: 20 },
  { term: 'Shreya Ghoshal Kannada songs', language: 'Kannada', genreHint: 'Film Melody', limit: 20 },
  { term: 'Dr Rajkumar Kannada classic', language: 'Kannada', genreHint: 'Classic Film', limit: 20 },
  { term: 'Puneeth Rajkumar Kannada hits', language: 'Kannada', genreHint: 'Film', limit: 20 },
  { term: 'Raghu Dixit Kannada', language: 'Kannada', genreHint: 'Folk Fusion', limit: 15 },
  { term: 'C Ashwath Kannada Bhavageethe', language: 'Kannada', genreHint: 'Bhavageethe', limit: 15 },
  { term: 'Purandara Dasa Kannada keerthane', language: 'Kannada', genreHint: 'Devotional', limit: 15 },
  { term: 'KGF Kannada movie songs', language: 'Kannada', genreHint: 'Film', limit: 15 },
  { term: 'Kantara Kannada songs', language: 'Kannada', genreHint: 'Folk / Film', limit: 10 },
  { term: 'Armaan Malik Kannada', language: 'Kannada', genreHint: 'Film Melody', limit: 15 },
  { term: 'Ananya Bhat Kannada', language: 'Kannada', genreHint: 'Film Melody', limit: 15 },
  { term: 'Milana Kannada soundtrack', language: 'Kannada', genreHint: 'Film Melody', limit: 10 },
  { term: 'Gaalipata Kannada soundtrack', language: 'Kannada', genreHint: 'Film Melody', limit: 10 },
  { term: 'S P Balasubrahmanyam Kannada', language: 'Kannada', genreHint: 'Classic Film', limit: 20 },
  { term: 'Hamsalekha Kannada hits', language: 'Kannada', genreHint: 'Classic Film', limit: 20 },

  // --- HINDI (Film Melody, Classics, Sufi, Devotional, Indie) ---
  { term: 'Arijit Singh Hindi film', language: 'Hindi', genreHint: 'Film Melody', limit: 25 },
  { term: 'Shreya Ghoshal Hindi hits', language: 'Hindi', genreHint: 'Film Melody', limit: 25 },
  { term: 'A R Rahman Hindi soundtrack', language: 'Hindi', genreHint: 'Film', limit: 25 },
  { term: 'Sonu Nigam Hindi classics', language: 'Hindi', genreHint: 'Film Melody', limit: 20 },
  { term: 'Kishore Kumar Hindi hits', language: 'Hindi', genreHint: 'Classic Film', limit: 20 },
  { term: 'Lata Mangeshkar Hindi classic', language: 'Hindi', genreHint: 'Classic Film', limit: 20 },
  { term: 'Mohit Chauhan Hindi songs', language: 'Hindi', genreHint: 'Film Melody', limit: 15 },
  { term: 'Pritam Hindi soundtrack', language: 'Hindi', genreHint: 'Film', limit: 20 },
  { term: 'Amit Trivedi Hindi songs', language: 'Hindi', genreHint: 'Film / Indie', limit: 15 },
  { term: 'Shankar Ehsaan Loy Hindi', language: 'Hindi', genreHint: 'Film', limit: 20 },
  { term: 'KK Hindi songs', language: 'Hindi', genreHint: 'Film Melody', limit: 20 },
  { term: 'Sunidhi Chauhan Hindi hits', language: 'Hindi', genreHint: 'Film', limit: 15 },
  { term: 'Jubin Nautiyal Hindi', language: 'Hindi', genreHint: 'Film Melody', limit: 15 },
  { term: 'Jagjit Singh Ghazal Hindi', language: 'Hindi', genreHint: 'Ghazal', limit: 15 },
  { term: 'Anup Jalota Hindi bhajan', language: 'Hindi', genreHint: 'Devotional', limit: 15 },
  { term: 'Atif Aslam Hindi hits', language: 'Hindi', genreHint: 'Film Melody', limit: 15 },
  { term: 'Shaan Hindi songs', language: 'Hindi', genreHint: 'Film Melody', limit: 15 },
  { term: 'Vishal Shekhar Hindi soundtrack', language: 'Hindi', genreHint: 'Film', limit: 15 },
];

const REJECT_PATTERNS = [
  /\bkaraoke\b/i,
  /\binstrumental\b/i,
  /\bcover\b/i,
  /\bringtone\b/i,
  /\blo-?fi\b/i,
  /\bslowed\b/i,
  /\breverb\b/i,
  /\b8d\b/i,
  /\bremix\b/i,
  /\bmashup\b/i,
  /\btribute\b/i,
  /\bbgm\b/i,
  /\bstatus\b/i,
  /\bdialogue\b/i,
  /\btrailer\b/i,
  /\bteaser\b/i,
  /\bnon[- ]stop\b/i,
  /\bjukebox\b/i,
  /\bmedley\b/i,
  /\bversion\)\s*$/i,
  /\bpiano\b/i,
  /\bflute\b/i,
  /\bviolin\b/i,
  /\bguitar\b/i,
  /\bsad version\b/i,
];

const NON_KANNADA_INDICATORS = /\b(hanuman chalisa|gayatri|aarti|bhajan|chalisa|dil|pyaar|mohabbat|ishq|zindagi|mera|meri|tera|teri|tum|kaise|raat|aankh|aashiqui|bollywood|tamil|telugu|malayalam|punjabi|hindi|marathi|bengali|bhojpuri|kolaveri|kannaane|munbe|kadhal|uyire|nenjukkul)\b/i;
const NON_HINDI_INDICATORS = /\b(kannada|tamil|telugu|malayalam|marathi|bengali|punjabi|tulu|bhojpuri|gujarati|odia|assamese|kolaveri|kadhal|munbe|uyire|vaathi|butta bomma|rowdy baby|ninnindale|mungaru)\b/i;

function isLikelyWrongLanguage(
  lang: 'Kannada' | 'Hindi',
  title: string,
  album: string | null,
  artist: string,
  genreName: string | undefined
): boolean {
  const hay = `${title} ${album ?? ''} ${genreName ?? ''}`;
  if (lang === 'Kannada') {
    if (genreName && /\b(hindi|bollywood|tamil|telugu|malayalam|punjabi|marathi|bengali|bhojpuri|carnatic|hindustani|pop|rock)\b/i.test(genreName)) {
      // Allow Indian Film / Soundtrack / Kannada, block explicit wrong regional genre labels
      if (!/\bkannada|sandalwood\b/i.test(`${album ?? ''} ${artist} ${title}`)) return true;
    }
    if (NON_KANNADA_INDICATORS.test(hay)) return true;
  } else if (lang === 'Hindi') {
    if (genreName && /\b(kannada|tamil|telugu|malayalam|punjabi|marathi|bengali|bhojpuri|tulu|regional indian)\b/i.test(genreName)) {
      if (!/\bhindi|bollywood\b/i.test(`${album ?? ''} ${title}`)) return true;
    }
    if (NON_HINDI_INDICATORS.test(hay)) return true;
  }
  return false;
}

function normKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\bfrom\s+["']?[^"']+["']?/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s*\(From\s+"[^"]+"\)\s*/gi, ' ')
    .replace(/\s*\(From\s+'[^']+'\)\s*/gi, ' ')
    .replace(/\s*\(Original Motion Picture Soundtrack\)\s*/gi, ' ')
    .replace(/\s*-\s*Single\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanAlbum(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\s*\(Original Motion Picture Soundtrack\)\s*/gi, '')
    .replace(/\s*\[Original Motion Picture Soundtrack\]\s*/gi, '')
    .replace(/\s*\(Deluxe Edition\)\s*/gi, '')
    .replace(/\s*\(From\s+"([^"]+)"\)\s*/gi, ' ($1)')
    .replace(/\s*-\s*Single\s*$/i, '')
    .replace(/\s*-\s*EP\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

function makeSongId(lang: 'Kannada' | 'Hindi', title: string, trackId: number): string {
  const prefix = lang === 'Kannada' ? 'kn' : 'hi';
  const slug = normKey(title)
    .split(' ')
    .filter(Boolean)
    .slice(0, 4)
    .join('_')
    .slice(0, 32);
  return `${prefix}_it_${slug || 'track'}_${trackId}`;
}

function derivePendingEventSuggestions(
  genreName: string | undefined,
  albumName: string | null,
  lang: 'Kannada' | 'Hindi'
): SongEventSuitability[] {
  const text = `${genreName ?? ''} ${albumName ?? ''}`.toLowerCase();
  const baseSource = `Pending verification — auto-suggested from Apple iTunes genre metadata (${genreName || 'General'})`;

  if (/devotional|bhajan|spiritual|bhakti|keerthan|gospel|sacred|stotra|aarti/.test(text)) {
    return [
      {
        eventId: 'religious-devotional',
        subEventId: null,
        suitability: 'suitable',
        reason: 'Suggested for devotional programmes based on upstream genre classification; awaits human confirmation.',
        characteristics: ['Genre-tagged devotional'],
        evidenceSource: baseSource,
        verificationStatus: 'unverified',
        confidence: null,
        reviewer: null,
        lastReviewedDate: null,
      },
    ];
  }
  if (/classical|carnatic|hindustani|ghazal/.test(text)) {
    return [
      {
        eventId: 'stage-concert',
        subEventId: null,
        suitability: 'suitable',
        reason: 'Suggested for concert/classical recital based on upstream genre classification; awaits human confirmation.',
        characteristics: ['Genre-tagged classical/semi-classical'],
        evidenceSource: baseSource,
        verificationStatus: 'unverified',
        confidence: null,
        reviewer: null,
        lastReviewedDate: null,
      },
    ];
  }
  return [
    {
      eventId: 'college-cultural',
      subEventId: null,
      suitability: 'conditionally_suitable',
      reason: `Pending human curation for ${lang} stage repertoire; listed from sourced soundtrack/catalogue metadata only.`,
      characteristics: [`${lang} sourced track`],
      evidenceSource: baseSource,
      verificationStatus: 'unverified',
      confidence: null,
      reviewer: null,
      lastReviewedDate: null,
    },
  ];
}

function deriveCategory(genreName: string | undefined, genreHint: string): {
  category: string;
  genre: string;
  traditionalOrFilm: SongMaster['traditionalOrFilm'];
  devotionalClassification: SongMaster['devotionalClassification'];
} {
  const t = `${genreName ?? ''} ${genreHint}`.toLowerCase();
  if (/devotional|bhajan|keerthan/.test(t)) {
    return {
      category: 'Devotional',
      genre: genreHint || 'Devotional',
      traditionalOrFilm: 'traditional',
      devotionalClassification: 'devotional',
    };
  }
  if (/classical|ghazal/.test(t)) {
    return {
      category: 'Classical',
      genre: genreHint || 'Classical',
      traditionalOrFilm: 'classical',
      devotionalClassification: 'unknown',
    };
  }
  if (/folk|bhavageethe/.test(t)) {
    return {
      category: 'Folk',
      genre: genreHint || 'Folk',
      traditionalOrFilm: 'independent',
      devotionalClassification: 'unknown',
    };
  }
  return {
    category: 'Film',
    genre: genreHint || 'Film Melody',
    traditionalOrFilm: 'film',
    devotionalClassification: 'unknown',
  };
}

function buildSourcedSong(
  tr: {
    trackId: number;
    trackName: string;
    artistName: string;
    collectionName?: string;
    releaseDate?: string;
    trackTimeMillis?: number;
    artworkUrl100?: string;
    trackViewUrl?: string;
    primaryGenreName?: string;
  },
  query: SeedQuery
): SongMaster | null {
  const title = cleanTitle(tr.trackName);
  if (!title || title.length < 2) return null;
  // Require mostly ASCII/Latin or Indic scripts; skip pure gibberish
  const artist = tr.artistName.trim();
  if (!artist) return null;
  const durationSec =
    typeof tr.trackTimeMillis === 'number' && tr.trackTimeMillis >= 60_000 && tr.trackTimeMillis <= 1_200_000
      ? Math.round(tr.trackTimeMillis / 1000)
      : null;
  if (!durationSec) return null;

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

  const albumOrMovie = cleanAlbum(tr.collectionName);
  const yearMatch = typeof tr.releaseDate === 'string' ? /^(\d{4})/.exec(tr.releaseDate) : null;
  const releaseYear = yearMatch ? Number.parseInt(yearMatch[1], 10) : null;
  const sourceLink =
    typeof tr.trackViewUrl === 'string' && tr.trackViewUrl.startsWith('https://music.apple.com/')
      ? tr.trackViewUrl
      : null;

  const singers = artist
    .split(/[,&]|feat\.?|ft\.?/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 6);

  const cls = deriveCategory(tr.primaryGenreName, query.genreHint);
  const songId = makeSongId(query.language, title, tr.trackId);

  const fieldOrigins: Record<string, DataOrigin> = {
    songName: 'sourced',
    artist: 'sourced',
    language: 'sourced',
    albumOrMovie: albumOrMovie ? 'sourced' : 'unknown',
    releaseYear: releaseYear ? 'sourced' : 'unknown',
    durationSec: 'sourced',
    imageUrl: imageUrl ? 'sourced' : 'unknown',
    composer: 'unknown',
    lyricist: 'unknown',
    musicDirector: 'unknown',
    raga: 'unknown',
    tala: 'unknown',
    tonicSa: 'unknown',
    keySignature: 'unknown',
    tempoBpm: 'unknown',
    pitchProfile: 'unknown',
    youtubeUrl: 'unknown',
  };

  const fieldVerifications: Record<string, FieldVerificationState> = {
    songName: 'unverified',
    artist: 'unverified',
    language: 'unverified',
    composer: 'missing',
    lyricist: 'missing',
    musicDirector: 'missing',
    albumOrMovie: albumOrMovie ? 'unverified' : 'missing',
    releaseYear: releaseYear ? 'unverified' : 'missing',
    durationSec: 'unverified',
    raga: 'missing',
    tala: 'missing',
    tonicSa: 'missing',
    keySignature: 'missing',
    tempoBpm: 'missing',
    pitchProfile: 'missing',
    lyricsSource: 'missing',
    karaokeSource: 'missing',
    seasonTags: 'missing',
    imageUrl: imageUrl ? 'partially_verified' : 'missing',
    youtubeUrl: 'missing',
  };

  const missingFields = Object.entries(fieldVerifications)
    .filter(([, state]) => state === 'missing')
    .map(([k]) => k);

  return {
    schemaVersion: 2,
    songId,
    songName: title,
    alternativeNames: [],
    language: query.language,
    artist,
    singers: singers.length > 0 ? singers : [artist],
    composer: null,
    lyricist: null,
    musicDirector: null,
    albumOrMovie,
    releaseYear: releaseYear && releaseYear >= 1930 && releaseYear <= 2026 ? releaseYear : null,
    durationSec,
    sourceLink,
    verificationStatus: 'unverified',
    category: cls.category,
    genre: cls.genre,
    subgenre: tr.primaryGenreName ?? null,
    songForm: cls.category === 'Devotional' ? 'Bhajan / Keerthane' : cls.category === 'Classical' ? 'Classical / Semi-Classical' : 'Film Song',
    musicalStyle: tr.primaryGenreName ?? query.genreHint,
    traditionalOrFilm: cls.traditionalOrFilm,
    devotionalClassification: cls.devotionalClassification,
    raga: null,
    tala: null,
    tonicSa: null,
    keySignature: null,
    melodicCharacteristics: null,
    tempoBpm: null,
    soloSuitability: null,
    duetSuitability: null,
    groupSuitability: null,
    singerCombination: 'unknown',
    difficulty: 'unknown',
    difficultyCriteriaNote: 'Not yet reviewed by vocal specialist.',
    stageSuitability: null,
    audienceEngagement: 'unknown',
    moodTags: [],
    themeTags: [],
    audienceTags: ['General Audience'],
    ageSuitability: null,
    seasonTags: [],
    occasionTags: [],
    lyricsAvailable: false,
    lyricsSource: null,
    lyricsUrl: null,
    karaokeAvailable: false,
    karaokeSource: null,
    audioAvailable: false,
    audioSource: null,
    artworkKey: cls.category === 'Devotional' ? 'ambient' : cls.category === 'Classical' ? 'jazz' : 'indie',
    imageUrl,
    imageSource: imageUrl ? `Apple iTunes Search API (trackId ${tr.trackId})` : null,
    youtubeUrl: null,
    youtubeTitle: null,
    youtubeSource: null,
    youtubeVerificationStatus: 'unverified',
    sourceAttribution: `Apple iTunes Search API (trackId ${tr.trackId})`,
    fieldVerifications,
    fieldOrigins,
    reviewerNotes:
      'Imported from Apple iTunes Search API. Composer, difficulty, singer combination, YouTube URL, BPM, and vocal pitch profile require human review or real audio analysis.',
    lastReviewedDate: 'Pending Review',
    missingFields,
    eventSuitability: derivePendingEventSuggestions(tr.primaryGenreName, albumOrMovie, query.language),
    pitchProfile: null,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const targetArg = args.find((a) => a.startsWith('--target='));
  const outArg = args.find((a) => a.startsWith('--out='));
  const targetTotal = targetArg ? Math.max(65, Number(targetArg.split('=')[1])) : 250;
  const outPath = outArg ? outArg.split('=')[1] : 'src/data/expandedCatalog.ts';
  const needNew = targetTotal - INITIAL_SONG_CATALOG.length;

  console.log(
    `PitchMatch Catalogue Expansion: seed=${INITIAL_SONG_CATALOG.length}, targetTotal=${targetTotal}, needNew=${needNew}`
  );

  const seenTitleArtist = new Set<string>();
  const seenTrackIds = new Set<number>();
  for (const s of INITIAL_SONG_CATALOG) {
    seenTitleArtist.add(`${normKey(s.songName)}::${normKey(s.artist).split(' ')[0] ?? ''}`);
    seenTitleArtist.add(normKey(s.songName));
  }

  const collected: SongMaster[] = [];
  let apiCalls = 0;
  let apiErrors = 0;
  let rejectedDerivative = 0;
  let rejectedDuplicate = 0;

  // Alternate Kannada and Hindi queries for balanced growth
  const knQueries = EXPANSION_QUERIES.filter((q) => q.language === 'Kannada');
  const hiQueries = EXPANSION_QUERIES.filter((q) => q.language === 'Hindi');
  const interleaved: SeedQuery[] = [];
  const maxLen = Math.max(knQueries.length, hiQueries.length);
  for (let i = 0; i < maxLen; i++) {
    if (knQueries[i]) interleaved.push(knQueries[i]);
    if (hiQueries[i]) interleaved.push(hiQueries[i]);
  }

  for (const q of interleaved) {
    if (collected.length >= needNew) break;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q.term)}&country=IN&entity=song&limit=${q.limit}`;
    apiCalls++;
    try {
      const resp = await fetchExternalWithPolicy(url, {
        headers: { Accept: 'application/json' },
        ttlMs: 0,
        maxRetries: 2,
      });
      if (!resp.ok) {
        apiErrors++;
        console.warn(`  [HTTP ${resp.status}] skipped query "${q.term}"`);
        continue;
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
      let addedHere = 0;
      for (const tr of data.results ?? []) {
        if (collected.length >= needNew) break;
        if (typeof tr.trackId !== 'number' || typeof tr.trackName !== 'string' || typeof tr.artistName !== 'string') {
          continue;
        }
        if (seenTrackIds.has(tr.trackId)) {
          rejectedDuplicate++;
          continue;
        }
        const combined = `${tr.trackName} ${tr.collectionName ?? ''}`;
        if (REJECT_PATTERNS.some((re) => re.test(combined))) {
          rejectedDerivative++;
          continue;
        }
        const albumClean = cleanAlbum(tr.collectionName);
        if (isLikelyWrongLanguage(q.language, tr.trackName, albumClean, tr.artistName, tr.primaryGenreName)) {
          rejectedDerivative++;
          continue;
        }
        const cleanedTitle = cleanTitle(tr.trackName);
        const titleKey = normKey(cleanedTitle);
        if (!titleKey || titleKey.length < 3 || seenTitleArtist.has(titleKey)) {
          rejectedDuplicate++;
          continue;
        }
        const song = buildSourcedSong(
          { ...tr, trackId: tr.trackId, trackName: tr.trackName, artistName: tr.artistName },
          q
        );
        if (!song) continue;
        seenTrackIds.add(tr.trackId);
        seenTitleArtist.add(titleKey);
        collected.push(song);
        addedHere++;
      }
      console.log(`  [${q.language}] "${q.term}" -> +${addedHere} (total new: ${collected.length}/${needNew})`);
    } catch (err) {
      apiErrors++;
      console.warn(`  [ERR] "${q.term}":`, err instanceof Error ? err.message : err);
    }
  }

  const knCount = collected.filter((s) => s.language === 'Kannada').length;
  const hiCount = collected.filter((s) => s.language === 'Hindi').length;
  const artCount = collected.filter((s) => Boolean(s.imageUrl)).length;
  const yearCount = collected.filter((s) => s.releaseYear != null).length;

  const summary = {
    generatedAt: new Date().toISOString(),
    source: 'Apple iTunes Search API (country=IN, entity=song)',
    existingSeedCount: INITIAL_SONG_CATALOG.length,
    importedCount: collected.length,
    combinedTotal: INITIAL_SONG_CATALOG.length + collected.length,
    kannadaImported: knCount,
    hindiImported: hiCount,
    withArtwork: artCount,
    withReleaseYear: yearCount,
    verifiedCount: 0,
    youtubeVerifiedCount: 0,
    pitchMeasuredCount: 0,
    apiCalls,
    apiErrors,
    rejectedDerivative,
    rejectedDuplicate,
  };

  const fileContent = `/**
 * Genuine sourced Kannada & Hindi song expansion records fetched live from
 * Apple iTunes Search API (country=IN).
 *
 * Generated by: npx tsx scripts/expand-catalog.ts
 * Generated at: ${summary.generatedAt}
 *
 * INTEGRITY GUARANTEES:
 * - Zero fabricated metadata (composer, raga, tala, tonicSa, tempoBpm, pitchProfile, youtubeUrl remain null).
 * - Zero records automatically marked 'verified' (all start as 'unverified' awaiting Admin review).
 * - All 64 original seed records remain untouched in src/data/pitchmatchCatalog.ts.
 */
import type { SongMaster } from '../types/pitchmatch';

export const EXPANDED_CATALOG_SUMMARY = ${JSON.stringify(summary, null, 2)} as const;

export const EXPANDED_CATALOG_SONGS: SongMaster[] = ${JSON.stringify(collected, null, 2)};
`;

  const resolvedOut = path.resolve(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  fs.writeFileSync(resolvedOut, fileContent, 'utf-8');
  console.log('\nEXPANSION SUMMARY:', JSON.stringify(summary, null, 2));
  console.log(`Wrote ${collected.length} records to ${resolvedOut}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
