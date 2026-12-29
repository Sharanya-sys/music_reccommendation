export type VerificationStatus =
  | 'verified'
  | 'partially_verified'
  | 'ai_suggested'
  | 'unverified'
  | 'rejected';

export type DataOrigin = 'measured' | 'sourced' | 'estimated' | 'unknown';

export type PitchClass =
  | 'C'
  | 'C#'
  | 'D'
  | 'D#'
  | 'E'
  | 'F'
  | 'F#'
  | 'G'
  | 'G#'
  | 'A'
  | 'A#'
  | 'B';

export type YouTubeLinkKind = 'direct_recording' | 'search_page' | 'invalid' | 'missing';

export type FieldVerificationState =
  | 'verified'
  | 'partially_verified'
  | 'ai_suggested'
  | 'unverified'
  | 'rejected'
  | 'missing';

export type SuitabilityLevel =
  | 'highly_suitable'
  | 'suitable'
  | 'conditionally_suitable'
  | 'not_suitable'
  | 'unknown';

export type DifficultyLevel =
  | 'beginner'
  | 'intermediate'
  | 'advanced'
  | 'virtuoso'
  | 'unknown';

export type SingerCombination =
  | 'solo_male'
  | 'solo_female'
  | 'duet_mixed'
  | 'duet_male'
  | 'duet_female'
  | 'group'
  | 'unknown';

export type VocalRegister = 'low' | 'mid' | 'high' | 'wide' | 'unspecified';

export type FeedbackCategory =
  | 'suitable'
  | 'unsuitable'
  | 'wrong_event'
  | 'wrong_pitch'
  | 'wrong_difficulty'
  | 'wrong_singer_combo'
  | 'wrong_mood'
  | 'wrong_audience'
  | 'other_metadata';

export interface SubEvent {
  subEventId: string;
  name: string;
  description: string;
  typicalAudience: string[];
  recommendedFormats: SingerCombination[];
}

export interface EventCategory {
  eventId: string;
  name: string;
  description: string;
  subEvents: SubEvent[];
  isCustom?: boolean;
}

export interface SongEventSuitability {
  eventId: string;
  subEventId: string | null;
  suitability: SuitabilityLevel;
  reason: string;
  characteristics: string[];
  evidenceSource: string;
  verificationStatus: VerificationStatus;
  confidence: number | null; // 0..1 when assessed by reviewer, null while pending
  reviewer: string | null;
  lastReviewedDate: string | null;
}

export type SongAnalysisStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'needs_review'
  | 'failed';

export type SongTempoStatus = 'measured' | 'variable_tempo' | 'low_confidence' | 'unmeasured';

export interface SongPitchProfile {
  minHz: number;
  maxHz: number;
  medianHz: number;
  tonicSa: string;
  swaraSummary: string[];
  pitchStabilityCents: number | null;
  confidence: number; // 0..1
  algorithmVersion: string;
  sourceType: 'uploaded_audio' | 'microphone' | 'synthetic_reference' | 'curated_reference';
  recordedAt: string;
  tempoBpm?: number | null;
  tempoConfidence?: number | null;
  tempoMethod?: string | null;
  reviewStatus?: 'pending' | 'verified' | 'rejected';
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  sourceLabel?: string | null;
  suitabilityStatus?: 'suitable' | 'caution' | 'unsuitable';
  voicedRatio?: number | null;
  audioProvenance?: string | null;
  // Additive automatic song-audio analysis fields (optional, compact for Firestore payloadJson)
  dominantPitchClass?: PitchClass | null;
  lowestNote?: string | null;
  highestNote?: string | null;
  pitchDistribution?: Partial<Record<PitchClass, number>>;
  analysisStatus?: SongAnalysisStatus;
  audioSource?: string | null;
  audioFingerprint?: string | null;
  vocalSeparationModel?: string | null;
  mlVocalSeparationUsed?: boolean;
  tempoStatus?: SongTempoStatus;
  tempoCandidates?: {
    halfTimeBpm?: number | null;
    doubleTimeBpm?: number | null;
    windowBpms?: number[];
  };
  multiSingerFlag?: boolean;
  analysisNotes?: string[];
  analysisError?: string | null;
}

export interface SongMaster {
  schemaVersion?: number;
  songId: string;
  songName: string;
  alternativeNames: string[];
  language: string;
  artist: string;
  singers: string[];
  composer: string | null;
  lyricist: string | null;
  musicDirector: string | null;
  albumOrMovie: string | null;
  releaseYear: number | null;
  durationSec: number | null;
  sourceLink: string | null;
  verificationStatus: VerificationStatus;

  // Classification
  category: string;
  genre: string;
  subgenre: string | null;
  songForm: string;
  musicalStyle: string;
  traditionalOrFilm: 'traditional' | 'film' | 'independent' | 'classical' | 'unknown';
  devotionalClassification: 'devotional' | 'semi_devotional' | 'non_devotional' | 'unknown';

  // Musical characteristics (explicit null when unverified/unmeasured)
  raga: string | null;
  tala: string | null;
  tonicSa: string | null;
  keySignature: string | null;
  melodicCharacteristics: string | null;
  tempoBpm: number | null;

  // Performance suitability
  soloSuitability: boolean | null;
  duetSuitability: boolean | null;
  groupSuitability: boolean | null;
  singerCombination: SingerCombination;
  difficulty: DifficultyLevel;
  difficultyCriteriaNote: string;
  stageSuitability: string | null;
  audienceEngagement: 'high' | 'moderate' | 'contemplative' | 'unknown';

  // Context
  moodTags: string[];
  themeTags: string[];
  audienceTags: string[];
  ageSuitability: string | null;
  seasonTags: string[];
  occasionTags: string[];

  // Practical availability & song-specific media
  lyricsAvailable: boolean;
  lyricsSource: string | null;
  lyricsUrl: string | null;
  karaokeAvailable: boolean;
  karaokeSource: string | null;
  audioAvailable: boolean;
  audioSource: string | null;
  artworkKey: 'ambient' | 'jazz' | 'indie' | 'electronic' | 'svg';
  imageUrl?: string | null;
  imageSource?: string | null;
  youtubeUrl?: string | null;
  youtubeTitle?: string | null;
  youtubeSource?: string | null;
  youtubeVerificationStatus?: VerificationStatus;

  // Data quality & provenance
  sourceAttribution: string;
  fieldVerifications: Record<string, FieldVerificationState>;
  fieldOrigins?: Record<string, DataOrigin>;
  reviewerNotes: string;
  lastReviewedDate: string;
  missingFields: string[];

  // Core associations
  eventSuitability: SongEventSuitability[];
  pitchProfile: SongPitchProfile | null;
}

export interface SingerVocalProfile {
  displayName: string;
  lowHz: number;
  highHz: number;
  preferredSa: string;
  preferredPitchClass?: PitchClass | null;
  pitchSource?:
    | 'microphone'
    | 'uploaded_audio'
    | 'manual_pitch_class'
    | 'manual_range'
    | 'default';
  pitchConfirmedAt?: string | null;
  registerComfort: VocalRegister;
  experienceLevel: 'beginner' | 'intermediate' | 'advanced' | 'professional' | 'unspecified';
}

export interface DimensionWeights {
  event: number;
  language: number;
  singerCombination: number;
  pitch: number;
  mood: number;
  theme: number;
  audience: number;
  difficulty: number;
  classification: number;
  season: number;
  occasion: number;
  tempo: number;
  duration: number;
  tala: number;
  practical: number;
}

export type TempoRangeFilter = 'any' | 'slow' | 'moderate' | 'fast';
export type DurationRangeFilter = 'any' | 'short' | 'medium' | 'long';

export interface RecommendationQuery {
  eventId: string;
  subEventId: string;
  language: string;
  category: string;
  genre: string;
  songForm: string;
  singerCombination: string;
  raga: string;
  tala: string;
  difficulty: string;
  audience: string;
  mood: string;
  theme: string;
  season: string;
  occasion: string;
  tempoRange: TempoRangeFilter;
  durationRange: DurationRangeFilter;
  preferredPitchClass: PitchClass | 'any';
  performanceFormat: 'any' | 'solo' | 'duet' | 'group';
  requireLyrics: boolean;
  requireKaraoke: boolean;
  searchText: string;
  strictLanguage: boolean;
  strictSingerCombination: boolean;
  usePitchCompatibility: boolean;
  singerProfile: SingerVocalProfile | null;
  weights: DimensionWeights;
  likedSongIds: string[];
  dislikedSongIds: string[];
}

export interface DimensionContribution {
  dimension: string;
  status: 'matched' | 'partial' | 'mismatch' | 'missing' | 'not_requested';
  score: number; // 0..100
  weight: number;
  detail: string;
}

export interface SongSingerCompatibility {
  compatible: boolean;
  score: number; // 0..100
  confidence: 'high' | 'moderate' | 'low' | 'unmeasured';
  mode?: 'full_range' | 'pitch_class_only' | 'unmeasured';
  optimalTranspositionSemitones: number;
  transposedMinHz: number | null;
  transposedMaxHz: number | null;
  registerOverlapPct: number | null;
  summary: string;
  limitations: string[];
}

export interface RecommendationResult {
  song: SongMaster;
  rank: number;
  compatibilityScore: number; // 0..100 across observed active dimensions
  rankingScore: number; // coverage-damped score used for ordering
  dataCoveragePct: number; // 0..100% of requested dimensions populated
  confidenceLabel: 'High' | 'Moderate' | 'Low';
  dimensionBreakdown: DimensionContribution[];
  mismatches: string[];
  missingDimensions: string[];
  pitchCompatibility: SongSingerCompatibility | null;
  personalAdjustment: number;
  explanation: string;
}

export interface FieldCompletenessRow {
  field: string;
  label: string;
  totalCount: number;
  populatedCount: number;
  missingCount: number;
  completenessPct: number;
  verifiedCount: number;
  partiallyVerifiedCount: number;
  aiSuggestedCount: number;
  unverifiedCount: number;
  rejectedCount: number;
  sourceCoveragePct: number;
}

export interface DatasetCompletenessReport {
  totalSongs: number;
  overallCompletenessPct: number;
  verifiedSongsCount: number;
  partiallyVerifiedSongsCount: number;
  unverifiedSongsCount: number;
  rejectedSongsCount: number;
  originBreakdown: Record<DataOrigin, number>;
  rows: FieldCompletenessRow[];
  generatedAt: string;
}

export interface ParseIssue {
  collection: string;
  docId: string;
  reason: string;
  rawPreview?: string;
}

export interface CatalogLoadResult {
  songs: SongMaster[];
  parseErrors: ParseIssue[];
  migratedCount: number;
  totalDocs: number;
  hasMore: boolean;
}

export interface PitchContourPoint {
  timeSec: number;
  f0Hz: number | null;
  confidence: number;
  rms: number;
  voiced: boolean;
  swara: string | null;
  centsFromSa: number | null;
}

export interface SwaraStat {
  swara: string;
  label: string;
  count: number;
  sharePct: number;
}

export interface PitchDiagnostics {
  snrEstimateDb: number | null;
  spectralFlatness: number;
  clippingRatio: number;
  harmonicityScore: number;
  voicedFrameCount: number;
  totalFrameCount: number;
  noiseFloorRms?: number;
  highPassApplied?: boolean;
}

export interface PitchAnalysisResult {
  analysisId: string;
  label: string;
  sourceType: 'uploaded_audio' | 'microphone' | 'synthetic_reference';
  algorithmVersion: string;
  method?: 'pyin' | 'yin';
  sampleRate: number;
  durationSec: number;
  minHz: number;
  maxHz: number;
  medianHz: number;
  minNote: string;
  maxNote: string;
  medianNote: string;
  suggestedPitchClass?: PitchClass;
  voicedRatio: number;
  confidence: number;
  pitchStabilityCents: number | null;
  octaveJumpCount: number;
  tonicSa: string;
  tonicHz: number;
  suitabilityStatus?: 'suitable' | 'caution' | 'unsuitable';
  suitabilityWarnings?: string[];
  diagnostics?: PitchDiagnostics;
  tempoBpm?: number | null;
  tempoConfidence?: number | null;
  tempoMethod?: string | null;
  tempoWarnings?: string[];
  swaraStats: SwaraStat[];
  contour: PitchContourPoint[];
  limitations: string[];
  createdAt: string;
}

export interface FeedbackRecord {
  feedbackId: string;
  userId: string;
  songId: string;
  songName: string;
  eventId: string;
  feedbackCategory: FeedbackCategory;
  explanation: string;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  reviewerNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface CorrectionHistoryEntry {
  correctionId: string;
  songId: string;
  songName: string;
  field: string;
  previousValue: string;
  newValue: string;
  sourceFeedbackId: string;
  approvedByUid: string;
  createdAt: string;
}

export interface SongCandidateRecord {
  candidateId: string;
  submittedBy: string;
  songName: string;
  artist: string;
  language: string;
  sourceName: string;
  sourceUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewerNote: string;
  duplicateMatchId: string | null;
  proposedSong: Partial<SongMaster>;
  createdAt: string;
  updatedAt: string;
}

export interface LyricsReviewRecord {
  reviewId: string;
  submittedBy: string;
  songId: string;
  songName: string;
  lyricsSource: string;
  lyricsExcerpt: string;
  detectedLanguage: string;
  suggestedThemes: string[];
  suggestedMoods: string[];
  suggestedEvents: string[];
  suggestedAudience: string[];
  rationale: string;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export interface RecentRecommendationRun {
  runId: string;
  label: string;
  eventId: string;
  topSongId: string;
  topSongName: string;
  topCompatibility: number;
  totalMatches: number;
  createdAt: string;
}

