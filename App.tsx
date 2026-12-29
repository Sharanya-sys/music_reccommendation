import { useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  FileAudio,
  LayoutDashboard,
  ListMusic,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EVENT_TAXONOMY } from './data/eventTaxonomy';
import { FULL_SONG_CATALOG } from './data/catalog';
import { computeDatasetCompleteness } from './engine/datasetQuality';
import {
  computeMissingFields,
  CURRENT_SONG_SCHEMA_VERSION,
  formatUserError,
  inferDefaultFieldOrigins,
  PITCH_CLASSES,
} from './engine/dataValidation';
import {
  DEFAULT_RECOMMENDATION_QUERY,
  RECOMMENDATION_ALGORITHM_VERSION,
} from './engine/recommendationEngine';
import { PITCH_ALGORITHM_VERSION } from './engine/pitchAnalysis';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  auth,
  googleProvider,
  testConnection,
} from './firebase';
import { AudioPitchPage } from './pages/AudioPitchPage';
import { AdminReviewPage } from './pages/AdminReviewPage';
import { CataloguePage } from './pages/CataloguePage';
import { DashboardPage } from './pages/DashboardPage';
import { LyricsIntelligencePage } from './pages/LyricsIntelligencePage';
import { RecommendationsPage } from './pages/RecommendationsPage';
import { SongDetailsPage } from './pages/SongDetailsPage';
import {
  deleteCatalogSong,
  ensureUserProfile,
  fetchCatalogSongsFromDb,
  fetchCorrectionHistoryFromDb,
  fetchCustomEventsFromDb,
  fetchFeedbackFromDb,
  fetchLyricsReviewsFromDb,
  fetchPitchAnalysesFromDb,
  fetchSongCandidatesFromDb,
  recordCorrectionHistory,
  reviewFeedbackInDb,
  saveCustomEvent,
  savePitchAnalysisToDb,
  saveUserProfile,
  submitFeedbackToDb,
  submitLyricsReviewToDb,
  submitSongCandidate,
  updateLyricsReviewStatus,
  updateSongCandidateStatus,
  upsertCatalogSong,
  type StoredUserProfile,
} from './services/firestoreService';
import type {
  CorrectionHistoryEntry,
  DifficultyLevel,
  EventCategory,
  FeedbackCategory,
  FeedbackRecord,
  LyricsReviewRecord,
  ParseIssue,
  PitchAnalysisResult,
  PitchClass,
  RecentRecommendationRun,
  RecommendationQuery,
  SingerCombination,
  SingerVocalProfile,
  SongCandidateRecord,
  SongMaster,
  VerificationStatus,
} from './types/pitchmatch';

type PageId =
  | 'dashboard'
  | 'recommend'
  | 'catalogue'
  | 'details'
  | 'audio-pitch'
  | 'lyrics'
  | 'admin';

const SINGER_PROFILE_STORAGE_KEY = 'pitchmatch_singer_profile_v1';
const RECENT_RECS_STORAGE_KEY = 'pitchmatch_recent_recs_v1';

const GUEST_PROFILE: SingerVocalProfile = {
  displayName: 'Guest Performer',
  lowHz: 196.0,
  highHz: 440.0,
  preferredSa: 'C4',
  registerComfort: 'mid',
  experienceLevel: 'intermediate',
  preferredPitchClass: null,
  pitchSource: 'default',
  pitchConfirmedAt: null,
};

function loadRecentRecommendations(): RecentRecommendationRun[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(RECENT_RECS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentRecommendationRun =>
          Boolean(x && typeof x.runId === 'string' && typeof x.topSongId === 'string' && typeof x.topSongName === 'string')
      )
      .slice(0, 6);
  } catch {
    return [];
  }
}

function saveRecentRecommendations(runs: RecentRecommendationRun[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(RECENT_RECS_STORAGE_KEY, JSON.stringify(runs.slice(0, 6)));
  } catch {
    // ignore storage errors gracefully
  }
}

function loadPersistedSingerPitch(): Partial<SingerVocalProfile> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SINGER_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const out: Partial<SingerVocalProfile> = {};
    if (typeof parsed.lowHz === 'number' && Number.isFinite(parsed.lowHz) && parsed.lowHz >= 55 && parsed.lowHz <= 1200) {
      out.lowHz = parsed.lowHz;
    }
    if (typeof parsed.highHz === 'number' && Number.isFinite(parsed.highHz) && parsed.highHz >= 80 && parsed.highHz <= 2000) {
      out.highHz = parsed.highHz;
    }
    if (typeof parsed.preferredSa === 'string' && parsed.preferredSa.trim()) {
      out.preferredSa = parsed.preferredSa.trim();
    }
    if (
      typeof parsed.preferredPitchClass === 'string' &&
      PITCH_CLASSES.includes(parsed.preferredPitchClass as PitchClass)
    ) {
      out.preferredPitchClass = parsed.preferredPitchClass as PitchClass;
    } else if (parsed.preferredPitchClass === null) {
      out.preferredPitchClass = null;
    }
    if (
      parsed.pitchSource === 'microphone' ||
      parsed.pitchSource === 'uploaded_audio' ||
      parsed.pitchSource === 'manual_pitch_class' ||
      parsed.pitchSource === 'manual_range' ||
      parsed.pitchSource === 'default'
    ) {
      out.pitchSource = parsed.pitchSource;
    }
    if (typeof parsed.pitchConfirmedAt === 'string') {
      out.pitchConfirmedAt = parsed.pitchConfirmedAt;
    }
    if (typeof parsed.displayName === 'string' && parsed.displayName.trim()) {
      out.displayName = parsed.displayName.trim();
    }
    return out;
  } catch {
    return null;
  }
}

function savePersistedSingerPitch(profile: SingerVocalProfile | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!profile) {
      window.localStorage.removeItem(SINGER_PROFILE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(
      SINGER_PROFILE_STORAGE_KEY,
      JSON.stringify({
        displayName: profile.displayName,
        lowHz: profile.lowHz,
        highHz: profile.highHz,
        preferredSa: profile.preferredSa,
        preferredPitchClass: profile.preferredPitchClass ?? null,
        pitchSource: profile.pitchSource ?? null,
        pitchConfirmedAt: profile.pitchConfirmedAt ?? null,
      })
    );
  } catch {
    // ignore storage quota errors gracefully
  }
}

function formatPitchSourceLabel(source?: SingerVocalProfile['pitchSource']): string {
  if (source === 'microphone') return 'Mic recording';
  if (source === 'uploaded_audio') return 'Uploaded audio';
  if (source === 'manual_pitch_class') return 'Manual pitch';
  if (source === 'manual_range') return 'Manual range';
  return 'Default';
}

function mergeCatalogSongs(seed: SongMaster[], stored: SongMaster[]): SongMaster[] {
  const map = new Map<string, SongMaster>();
  for (const s of seed) map.set(s.songId, s);
  for (const s of stored) {
    // Allow corrected M.S. Subbulakshmi seed metadata/YouTube URL to replace the older
    // unverified mixed Bhimsen Joshi copy while preserving any attached pitchProfile or admin verification.
    if (
      s.songId === 'kn_bhagyada_lakshmi_baramma' &&
      s.artist.includes('Bhimsen Joshi') &&
      s.verificationStatus !== 'verified'
    ) {
      const seedRecord = map.get(s.songId);
      if (seedRecord) {
        map.set(s.songId, {
          ...seedRecord,
          ...(s.pitchProfile ? { pitchProfile: s.pitchProfile } : {}),
        });
        continue;
      }
    }
    map.set(s.songId, s);
  }
  return Array.from(map.values());
}

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [selectedSongId, setSelectedSongId] = useState<string | null>(
    FULL_SONG_CATALOG[0]?.songId ?? null
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);

  // Auth & Profile State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [storedProfile, setStoredProfile] = useState<StoredUserProfile | null>(null);
  const [guestProfile, setGuestProfile] = useState<SingerVocalProfile>(() => {
    const saved = loadPersistedSingerPitch();
    return saved ? { ...GUEST_PROFILE, ...saved } : GUEST_PROFILE;
  });
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [dislikedIds, setDislikedIds] = useState<string[]>([]);
  const [recentRuns, setRecentRuns] = useState<RecentRecommendationRun[]>(() =>
    loadRecentRecommendations()
  );

  // Core Data Collections
  const [songs, setSongs] = useState<SongMaster[]>(FULL_SONG_CATALOG);
  const [parseErrors, setParseErrors] = useState<ParseIssue[]>([]);
  const [catalogMeta, setCatalogMeta] = useState<{
    migratedCount: number;
    totalDocs: number;
    hasMore: boolean;
  }>({ migratedCount: 0, totalDocs: 0, hasMore: false });
  const [customEvents, setCustomEvents] = useState<EventCategory[]>([]);
  const [candidates, setCandidates] = useState<SongCandidateRecord[]>([]);
  const [feedbackList, setFeedbackList] = useState<FeedbackRecord[]>([]);
  const [correctionHistory, setCorrectionHistory] = useState<CorrectionHistoryEntry[]>([]);
  const [lyricsReviews, setLyricsReviews] = useState<LyricsReviewRecord[]>([]);
  const [analysisHistory, setAnalysisHistory] = useState<
    Array<{
      analysisId: string;
      label: string;
      songId: string;
      sourceType: string;
      algorithmVersion: string;
      minHz: number;
      maxHz: number;
      medianHz: number;
      tonicSa: string;
      confidence: number;
      swaraSummary: string[];
      createdAt: string;
    }>
  >([]);

  // Query state
  const [queryState, setQueryState] = useState<RecommendationQuery>(
    DEFAULT_RECOMMENDATION_QUERY
  );

  // Connectivity & Banner Notice
  const [firestoreStatus, setFirestoreStatus] = useState({
    online: false,
    detail: 'Checking Firestore...',
  });
  const [backendStatus, setBackendStatus] = useState({
    online: false,
    geminiConfigured: false,
    recommendationAlgorithm: RECOMMENDATION_ALGORITHM_VERSION,
    pitchAlgorithm: PITCH_ALGORITHM_VERSION,
  });
  const [appError, setAppError] = useState<string | null>(null);

  const events = useMemo(
    () => [...EVENT_TAXONOMY, ...customEvents],
    [customEvents]
  );

  const completeness = useMemo(
    () => computeDatasetCompleteness(songs),
    [songs]
  );

  const activeSingerProfile: SingerVocalProfile = storedProfile ?? guestProfile;

  const isAdmin = Boolean(
    user &&
      user.emailVerified &&
      (storedProfile?.role === 'admin' ||
        user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase())
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    testConnection().then(setFirestoreStatus);
    fetch('/api/health')
      .then((res) => res.json())
      .then((data) => {
        setBackendStatus({
          online: data.status === 'ok',
          geminiConfigured: Boolean(data.geminiConfigured),
          recommendationAlgorithm: data.recommendationAlgorithm ?? RECOMMENDATION_ALGORITHM_VERSION,
          pitchAlgorithm: data.pitchAlgorithm ?? PITCH_ALGORITHM_VERSION,
        });
      })
      .catch(() => {
        setBackendStatus((prev) => ({ ...prev, online: false }));
      });
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (nextUser && nextUser.emailVerified) {
        try {
          const profile = await ensureUserProfile(
            nextUser.uid,
            nextUser.displayName || nextUser.email || 'Performer'
          );
          const savedPitch = loadPersistedSingerPitch();
          const localConfirmed =
            Boolean(savedPitch?.pitchSource && savedPitch.pitchSource !== 'default');
          const cloudConfirmed =
            Boolean(profile.pitchSource && profile.pitchSource !== 'default');
          const mergedProfile: StoredUserProfile =
            !cloudConfirmed && localConfirmed && savedPitch
              ? {
                  ...profile,
                  lowHz: savedPitch.lowHz ?? profile.lowHz,
                  highHz: savedPitch.highHz ?? profile.highHz,
                  preferredSa: savedPitch.preferredSa ?? profile.preferredSa,
                  preferredPitchClass: savedPitch.preferredPitchClass ?? null,
                  pitchSource: savedPitch.pitchSource ?? 'default',
                  pitchConfirmedAt: savedPitch.pitchConfirmedAt ?? null,
                }
              : {
                  ...profile,
                  pitchSource: profile.pitchSource ?? 'default',
                  preferredPitchClass: profile.preferredPitchClass ?? null,
                  pitchConfirmedAt: profile.pitchConfirmedAt ?? null,
                };
          if (cloudConfirmed) {
            savePersistedSingerPitch(mergedProfile);
          }
          setStoredProfile(mergedProfile);
          setLikedIds(profile.likedSongIds);
          setDislikedIds(profile.dislikedSongIds);

          const [dbCatalog, dbEvents, dbCandidateRes, dbPitches, dbFb, dbCorr, dbLyrics] =
            await Promise.all([
              fetchCatalogSongsFromDb(),
              fetchCustomEventsFromDb(),
              fetchSongCandidatesFromDb(),
              fetchPitchAnalysesFromDb(),
              fetchFeedbackFromDb(),
              fetchCorrectionHistoryFromDb(),
              fetchLyricsReviewsFromDb(),
            ]);

          setSongs(mergeCatalogSongs(FULL_SONG_CATALOG, dbCatalog.songs));
          setCatalogMeta({
            migratedCount: dbCatalog.migratedCount,
            totalDocs: dbCatalog.totalDocs,
            hasMore: dbCatalog.hasMore,
          });
          setParseErrors([...dbCatalog.parseErrors, ...dbCandidateRes.parseErrors]);
          setCustomEvents(dbEvents);
          setCandidates(dbCandidateRes.candidates);
          setAnalysisHistory(dbPitches);
          setFeedbackList(dbFb);
          setCorrectionHistory(dbCorr);
          setLyricsReviews(dbLyrics);
        } catch (err) {
          setAppError(formatUserError(err));
        }
      } else {
        setStoredProfile(null);
      }
    });
    return () => unsub();
  }, []);

  async function handleSignIn() {
    setAppError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setStoredProfile(null);
  }

  function handleNavigate(page: string, songId?: string) {
    if (songId) setSelectedSongId(songId);
    setActivePage(page as PageId);
    setMobileMenuOpen(false);
  }

  async function handleUpdateSingerProfile(profile: SingerVocalProfile) {
    savePersistedSingerPitch(profile);
    if (profile.preferredPitchClass) {
      setQueryState((prev) => ({
        ...prev,
        preferredPitchClass: profile.preferredPitchClass ?? 'any',
      }));
    }
    if (storedProfile && user?.emailVerified) {
      const updated: StoredUserProfile = {
        ...storedProfile,
        ...profile,
      };
      setStoredProfile(updated);
      try {
        await saveUserProfile(updated);
      } catch (err) {
        setAppError(formatUserError(err));
      }
    } else {
      setGuestProfile(profile);
    }
  }

  async function handleResetSingerPitch() {
    savePersistedSingerPitch(null);
    setQueryState((prev) => ({
      ...prev,
      preferredPitchClass: 'any',
    }));
    const resetFields: Partial<SingerVocalProfile> = {
      lowHz: GUEST_PROFILE.lowHz,
      highHz: GUEST_PROFILE.highHz,
      preferredSa: GUEST_PROFILE.preferredSa,
      preferredPitchClass: null,
      pitchSource: 'default',
      pitchConfirmedAt: null,
    };
    if (storedProfile && user?.emailVerified) {
      const updated: StoredUserProfile = {
        ...storedProfile,
        ...resetFields,
      };
      setStoredProfile(updated);
      try {
        await saveUserProfile(updated);
      } catch (err) {
        setAppError(formatUserError(err));
      }
    } else {
      setGuestProfile((prev) => ({ ...prev, ...resetFields }));
    }
  }

  async function handleTogglePreference(songId: string, type: 'like' | 'dislike') {
    let nextLiked = [...likedIds];
    let nextDisliked = [...dislikedIds];

    if (type === 'like') {
      nextDisliked = nextDisliked.filter((id) => id !== songId);
      nextLiked = nextLiked.includes(songId)
        ? nextLiked.filter((id) => id !== songId)
        : [...nextLiked, songId];
    } else {
      nextLiked = nextLiked.filter((id) => id !== songId);
      nextDisliked = nextDisliked.includes(songId)
        ? nextDisliked.filter((id) => id !== songId)
        : [...nextDisliked, songId];
    }

    setLikedIds(nextLiked);
    setDislikedIds(nextDisliked);

    if (storedProfile && user?.emailVerified) {
      const updated: StoredUserProfile = {
        ...storedProfile,
        likedSongIds: nextLiked,
        dislikedSongIds: nextDisliked,
      };
      setStoredProfile(updated);
      await saveUserProfile(updated);
    }
  }

  async function handleSaveSong(song: SongMaster) {
    const normalized: SongMaster = {
      ...song,
      schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
      fieldOrigins: inferDefaultFieldOrigins(song),
      missingFields: computeMissingFields(song),
    };
    setSongs((prev) => mergeCatalogSongs(prev, [normalized]));
    if (isAdmin) {
      await upsertCatalogSong(normalized);
    }
  }

  async function handleUpdateSongStatus(songId: string, status: VerificationStatus) {
    const target = songs.find((s) => s.songId === songId);
    if (!target) return;
    const updated: SongMaster = {
      ...target,
      verificationStatus: status,
      lastReviewedDate: new Date().toISOString().slice(0, 10),
    };
    await handleSaveSong(updated);
  }

  async function handleDeleteSong(songId: string) {
    setSongs((prev) => prev.filter((s) => s.songId !== songId));
    if (isAdmin) {
      await deleteCatalogSong(songId);
    }
  }

  async function handleSubmitCandidate(
    candidate: Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>
  ) {
    const now = new Date().toISOString();
    const fullRecord: SongCandidateRecord = {
      ...candidate,
      createdAt: now,
      updatedAt: now,
    };
    setCandidates((prev) => [fullRecord, ...prev]);
    if (user?.emailVerified) {
      await submitSongCandidate(candidate);
    }
  }

  async function handleBatchSubmitCandidates(
    batch: Array<Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>>
  ) {
    const now = new Date().toISOString();
    const fullRecords: SongCandidateRecord[] = batch.map((c) => ({
      ...c,
      createdAt: now,
      updatedAt: now,
    }));
    setCandidates((prev) => [...fullRecords, ...prev]);
    if (user?.emailVerified) {
      for (const item of batch) {
        await submitSongCandidate(item);
      }
    }
  }

  async function handleReviewCandidate(
    candidate: SongCandidateRecord,
    decision: 'approved' | 'rejected',
    note: string
  ) {
    setCandidates((prev) =>
      prev.map((c) =>
        c.candidateId === candidate.candidateId
          ? { ...c, status: decision, reviewerNote: note, updatedAt: new Date().toISOString() }
          : c
      )
    );
    if (isAdmin) {
      await updateSongCandidateStatus(candidate.candidateId, decision, note);
    }

    if (decision === 'approved') {
      const p = candidate.proposedSong;
      const newSong: SongMaster = {
        schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
        songId: p.songId || `cand_${candidate.candidateId}`,
        songName: p.songName || candidate.songName,
        alternativeNames: p.alternativeNames ?? [],
        language: p.language || candidate.language,
        artist: p.artist || candidate.artist,
        singers: p.singers ?? [candidate.artist],
        composer: p.composer ?? null,
        lyricist: p.lyricist ?? null,
        musicDirector: p.musicDirector ?? null,
        albumOrMovie: p.albumOrMovie ?? null,
        releaseYear: p.releaseYear ?? null,
        durationSec: p.durationSec ?? null,
        sourceLink: candidate.sourceUrl || null,
        verificationStatus: 'partially_verified',
        category: p.category || 'Film',
        genre: p.genre || 'General',
        subgenre: null,
        songForm: p.songForm || 'Melody',
        musicalStyle: p.category || 'Popular',
        traditionalOrFilm: 'unknown',
        devotionalClassification: 'unknown',
        raga: p.raga ?? null,
        tala: p.tala ?? null,
        tonicSa: p.tonicSa ?? null,
        keySignature: p.keySignature ?? null,
        melodicCharacteristics: null,
        tempoBpm: p.tempoBpm ?? null,
        soloSuitability: p.singerCombination ? p.singerCombination.startsWith('solo') : true,
        duetSuitability: p.singerCombination ? p.singerCombination.startsWith('duet') : null,
        groupSuitability: p.singerCombination === 'group' ? true : null,
        singerCombination: p.singerCombination ?? 'unknown',
        difficulty: p.difficulty ?? 'unknown',
        difficultyCriteriaNote: 'Approved from candidate queue; difficulty pending vocal measurement.',
        stageSuitability: null,
        audienceEngagement: 'unknown',
        moodTags: p.moodTags ?? [],
        themeTags: p.themeTags ?? [],
        audienceTags: p.audienceTags ?? [],
        ageSuitability: null,
        seasonTags: p.seasonTags ?? [],
        occasionTags: p.occasionTags ?? [],
        lyricsAvailable: Boolean(p.lyricsAvailable),
        lyricsSource: p.lyricsSource ?? null,
        lyricsUrl: null,
        karaokeAvailable: Boolean(p.karaokeAvailable),
        karaokeSource: p.karaokeSource ?? null,
        audioAvailable: false,
        audioSource: null,
        artworkKey: 'svg',
        imageUrl: p.imageUrl ?? null,
        imageSource: p.imageSource ?? null,
        youtubeUrl: p.youtubeUrl ?? null,
        youtubeTitle: p.youtubeTitle ?? null,
        youtubeSource: p.youtubeSource ?? null,
        youtubeVerificationStatus: p.youtubeUrl ? 'unverified' : 'unverified',
        sourceAttribution: `${candidate.sourceName} (Admin Reviewed)`,
        fieldVerifications: {
          songName: 'verified',
          artist: 'verified',
          language: 'verified',
        },
        reviewerNotes: note || 'Approved from review queue.',
        lastReviewedDate: new Date().toISOString().slice(0, 10),
        missingFields: [],
        eventSuitability: p.eventSuitability ?? [],
        pitchProfile: null,
      };
      newSong.fieldOrigins = inferDefaultFieldOrigins(newSong);
      newSong.missingFields = computeMissingFields(newSong);
      await handleSaveSong(newSong);
    }
  }

  async function handleSaveAnalysis(result: PitchAnalysisResult, songId = '') {
    const entry = {
      analysisId: result.analysisId,
      label: result.label,
      songId,
      sourceType: result.sourceType,
      algorithmVersion: result.algorithmVersion,
      minHz: result.minHz,
      maxHz: result.maxHz,
      medianHz: result.medianHz,
      tonicSa: result.tonicSa,
      confidence: result.confidence,
      swaraSummary: result.swaraStats.slice(0, 8).map((s) => s.swara),
      createdAt: result.createdAt,
    };
    setAnalysisHistory((prev) => [entry, ...prev]);
    if (user?.emailVerified) {
      await savePitchAnalysisToDb(result, songId, false);
    }
  }

  async function handleAttachPitchToSong(songId: string, result: PitchAnalysisResult) {
    if (result.sourceType === 'synthetic_reference') {
      throw new Error('Synthetic calibration signals cannot be attached as song pitch profiles.');
    }
    const target = songs.find((s) => s.songId === songId);
    if (!target) return;
    if (result.suitabilityStatus === 'unsuitable' || result.confidence < 0.55) {
      throw new Error(
        `Recording quality too low to attach as a song pitch profile (suitability: ${result.suitabilityStatus ?? 'unknown'}, confidence: ${Math.round(result.confidence * 100)}% < 55%). Use a cleaner solo-vocal clip.`
      );
    }
    const hasMeasuredTempo =
      typeof result.tempoBpm === 'number' &&
      Number.isFinite(result.tempoBpm) &&
      (result.tempoConfidence ?? 0) >= 0.45;
    const today = new Date().toISOString().slice(0, 10);
    const updated: SongMaster = {
      ...target,
      tonicSa: result.tonicSa,
      ...(hasMeasuredTempo ? { tempoBpm: Math.round(result.tempoBpm as number) } : {}),
      pitchProfile: {
        minHz: result.minHz,
        maxHz: result.maxHz,
        medianHz: result.medianHz,
        tonicSa: result.tonicSa,
        swaraSummary: result.swaraStats.slice(0, 6).map((s) => `${s.swara} (${s.sharePct}%)`),
        pitchStabilityCents: result.pitchStabilityCents,
        confidence: result.confidence,
        algorithmVersion: result.algorithmVersion,
        sourceType: result.sourceType,
        recordedAt: result.createdAt,
        reviewStatus: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        sourceLabel: result.label,
        suitabilityStatus: result.suitabilityStatus ?? 'caution',
        voicedRatio: result.voicedRatio,
        audioProvenance: `${result.sourceType} · ${result.sampleRate} Hz · ${result.durationSec}s · voiced ${Math.round(result.voicedRatio * 100)}%`,
        ...(hasMeasuredTempo
          ? {
              tempoBpm: Math.round(result.tempoBpm as number),
              tempoConfidence: result.tempoConfidence ?? null,
              tempoMethod: result.tempoMethod ?? null,
            }
          : {}),
      },
      missingFields: target.missingFields.filter(
        (f) => f !== 'pitchProfile' && (!hasMeasuredTempo || f !== 'tempoBpm')
      ),
      fieldVerifications: {
        ...target.fieldVerifications,
        // Never auto-mark pitchProfile as 'verified' without explicit Admin Review
        pitchProfile: result.suitabilityStatus === 'suitable' ? 'partially_verified' : 'unverified',
        ...(hasMeasuredTempo
          ? {
              tempoBpm:
                (result.tempoConfidence ?? 0) >= 0.65 ? 'partially_verified' : 'unverified',
            }
          : {}),
      },
      fieldOrigins: {
        ...(target.fieldOrigins ?? {}),
        pitchProfile: 'measured',
        ...(hasMeasuredTempo ? { tempoBpm: 'measured' as const } : {}),
      },
      lastReviewedDate: today,
    };
    await handleSaveSong(updated);
  }

  async function handleReviewSongPitchProfile(
    songId: string,
    decision: 'verified' | 'rejected',
    note = '',
    overrideTonicSa?: string
  ) {
    const target = songs.find((s) => s.songId === songId);
    if (!target || !target.pitchProfile) return;
    const reviewerLabel = user?.displayName || user?.email || 'Admin Reviewer';
    const today = new Date().toISOString().slice(0, 10);
    const nextTonic = overrideTonicSa?.trim() ? overrideTonicSa.trim() : target.pitchProfile.tonicSa;
    const updated: SongMaster = {
      ...target,
      tonicSa: decision === 'verified' ? nextTonic : target.tonicSa,
      pitchProfile: {
        ...target.pitchProfile,
        tonicSa: nextTonic,
        reviewStatus: decision,
        reviewedBy: reviewerLabel,
        reviewedAt: today,
      },
      fieldVerifications: {
        ...target.fieldVerifications,
        pitchProfile: decision === 'verified' ? 'verified' : 'rejected',
      },
      reviewerNotes: note.trim()
        ? `${target.reviewerNotes ? `${target.reviewerNotes} | ` : ''}PitchProfile ${decision} (${today}${overrideTonicSa?.trim() ? `, tonic→${nextTonic}` : ''}): ${note.trim()}`
        : target.reviewerNotes,
      lastReviewedDate: today,
    };
    await handleSaveSong(updated);
  }

  async function handleApplySongAudioAnalysis(
    songId: string,
    pitchProfile: SongMaster['pitchProfile'],
    options?: { overwriteVerified?: boolean }
  ) {
    if (!pitchProfile) return;
    const target = songs.find((s) => s.songId === songId);
    if (!target) return;
    if (target.pitchProfile?.reviewStatus === 'verified' && !options?.overwriteVerified) {
      throw new Error('Existing pitch profile is verified; enable overwrite to replace it.');
    }
    const hasMeasuredTempo =
      typeof pitchProfile.tempoBpm === 'number' &&
      Number.isFinite(pitchProfile.tempoBpm) &&
      (pitchProfile.tempoConfidence ?? 0) >= 0.45;
    const today = new Date().toISOString().slice(0, 10);
    const updated: SongMaster = {
      ...target,
      tonicSa: target.tonicSa || pitchProfile.dominantPitchClass || pitchProfile.tonicSa,
      ...(hasMeasuredTempo ? { tempoBpm: Math.round(pitchProfile.tempoBpm as number) } : {}),
      pitchProfile: {
        ...pitchProfile,
        reviewStatus: 'pending',
        reviewedBy: null,
        reviewedAt: null,
      },
      missingFields: target.missingFields.filter(
        (f) => f !== 'pitchProfile' && (!hasMeasuredTempo || f !== 'tempoBpm')
      ),
      fieldVerifications: {
        ...target.fieldVerifications,
        pitchProfile: pitchProfile.analysisStatus === 'completed' ? 'partially_verified' : 'unverified',
        ...(hasMeasuredTempo
          ? {
              tempoBpm:
                (pitchProfile.tempoConfidence ?? 0) >= 0.65 ? 'partially_verified' : 'unverified',
            }
          : {}),
      },
      fieldOrigins: {
        ...(target.fieldOrigins ?? {}),
        pitchProfile: 'measured',
        ...(hasMeasuredTempo ? { tempoBpm: 'measured' as const } : {}),
      },
      lastReviewedDate: today,
    };
    await handleSaveSong(updated);
  }

  async function handleVerifyEventAssociation(
    songId: string,
    eventId: string,
    subEventId: string | null,
    evidenceSource: string
  ) {
    await handleUpdateEventAssociation({
      songId,
      originalEventId: eventId,
      originalSubEventId: subEventId,
      decision: 'verified',
      nextEventId: eventId,
      nextSubEventId: subEventId,
      evidenceSource,
      reviewNote: '',
    });
  }

  async function handleUpdateEventAssociation(payload: {
    songId: string;
    originalEventId: string;
    originalSubEventId: string | null;
    decision: 'verified' | 'rejected' | 'updated';
    nextEventId: string;
    nextSubEventId: string | null;
    evidenceSource: string;
    reviewNote: string;
  }) {
    const target = songs.find((s) => s.songId === payload.songId);
    if (!target) return;
    const reviewerLabel = user?.displayName || user?.email || 'Admin Reviewer';
    const today = new Date().toISOString().slice(0, 10);
    const updated: SongMaster = {
      ...target,
      eventSuitability: target.eventSuitability.map((es) => {
        if (es.eventId === payload.originalEventId && es.subEventId === payload.originalSubEventId) {
          const nextVerification: VerificationStatus =
            payload.decision === 'verified'
              ? 'verified'
              : payload.decision === 'rejected'
                ? 'rejected'
                : 'partially_verified';
          return {
            ...es,
            eventId: payload.nextEventId,
            subEventId: payload.nextSubEventId,
            suitability: payload.decision === 'rejected' ? 'not_suitable' : es.suitability,
            evidenceSource: payload.evidenceSource.trim() || es.evidenceSource,
            reason: payload.reviewNote.trim()
              ? `${es.reason ? `${es.reason} | ` : ''}Review note (${today}): ${payload.reviewNote.trim()}`
              : es.reason,
            verificationStatus: nextVerification,
            reviewer: reviewerLabel,
            lastReviewedDate: today,
          };
        }
        return es;
      }),
      lastReviewedDate: today,
    };
    await handleSaveSong(updated);
  }

  async function handleSubmitFeedback(payload: {
    songId: string;
    songName: string;
    eventId: string;
    feedbackCategory: FeedbackCategory;
    explanation: string;
  }) {
    const now = new Date().toISOString();
    const record: FeedbackRecord = {
      feedbackId: `fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: user?.uid ?? 'guest_session',
      songId: payload.songId,
      songName: payload.songName,
      eventId: payload.eventId,
      feedbackCategory: payload.feedbackCategory,
      explanation: payload.explanation,
      reviewStatus: 'pending',
      reviewerNote: '',
      createdAt: now,
      updatedAt: now,
    };
    setFeedbackList((prev) => [record, ...prev]);
    if (user?.emailVerified) {
      await submitFeedbackToDb({
        feedbackId: record.feedbackId,
        userId: record.userId,
        songId: record.songId,
        songName: record.songName,
        eventId: record.eventId,
        feedbackCategory: record.feedbackCategory,
        explanation: record.explanation,
      });
    }
  }

  async function handleReviewFeedback(
    feedback: FeedbackRecord,
    decision: 'approved' | 'rejected',
    note: string,
    patch?: {
      field: 'difficulty' | 'singerCombination' | 'moodTags' | 'audienceTags' | 'raga';
      value: string;
    }
  ) {
    setFeedbackList((prev) =>
      prev.map((f) =>
        f.feedbackId === feedback.feedbackId
          ? { ...f, reviewStatus: decision, reviewerNote: note, updatedAt: new Date().toISOString() }
          : f
      )
    );
    if (isAdmin) {
      await reviewFeedbackInDb(feedback.feedbackId, decision, note);
    }

    if (decision === 'approved' && patch) {
      const target = songs.find((s) => s.songId === feedback.songId);
      if (target) {
        let prevVal = '';
        const updated: SongMaster = { ...target };
        if (patch.field === 'difficulty') {
          prevVal = target.difficulty;
          updated.difficulty = patch.value as DifficultyLevel;
        } else if (patch.field === 'singerCombination') {
          prevVal = target.singerCombination;
          updated.singerCombination = patch.value as SingerCombination;
        } else if (patch.field === 'raga') {
          prevVal = target.raga ?? 'null';
          updated.raga = patch.value;
          updated.missingFields = updated.missingFields.filter((f) => f !== 'raga');
        } else if (patch.field === 'moodTags') {
          prevVal = target.moodTags.join(', ');
          updated.moodTags = Array.from(new Set([...target.moodTags, patch.value]));
        } else if (patch.field === 'audienceTags') {
          prevVal = target.audienceTags.join(', ');
          updated.audienceTags = Array.from(new Set([...target.audienceTags, patch.value]));
        }

        updated.lastReviewedDate = new Date().toISOString().slice(0, 10);
        await handleSaveSong(updated);

        const corrId = `corr_${Date.now().toString(36)}`;
        const corrEntry: CorrectionHistoryEntry = {
          correctionId: corrId,
          songId: target.songId,
          songName: target.songName,
          field: patch.field,
          previousValue: prevVal,
          newValue: patch.value,
          sourceFeedbackId: feedback.feedbackId,
          approvedByUid: user?.uid ?? 'admin',
          createdAt: new Date().toISOString(),
        };
        setCorrectionHistory((prev) => [corrEntry, ...prev]);
        if (isAdmin) {
          await recordCorrectionHistory({
            correctionId: corrId,
            songId: target.songId,
            songName: target.songName,
            field: patch.field,
            previousValue: prevVal,
            newValue: patch.value,
            sourceFeedbackId: feedback.feedbackId,
          });
        }
      }
    }
  }

  async function handleSubmitLyricsReview(payload: {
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
  }) {
    const now = new Date().toISOString();
    const record: LyricsReviewRecord = {
      reviewId: `lyr_${Date.now().toString(36)}`,
      submittedBy: user?.uid ?? 'guest_session',
      songId: payload.songId,
      songName: payload.songName,
      lyricsSource: payload.lyricsSource,
      lyricsExcerpt: payload.lyricsExcerpt,
      detectedLanguage: payload.detectedLanguage,
      suggestedThemes: payload.suggestedThemes,
      suggestedMoods: payload.suggestedMoods,
      suggestedEvents: payload.suggestedEvents,
      suggestedAudience: payload.suggestedAudience,
      rationale: payload.rationale,
      reviewStatus: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    setLyricsReviews((prev) => [record, ...prev]);
    if (user?.emailVerified) {
      await submitLyricsReviewToDb({
        reviewId: record.reviewId,
        submittedBy: record.submittedBy,
        songId: record.songId,
        songName: record.songName,
        lyricsSource: record.lyricsSource,
        detectedLanguage: record.detectedLanguage,
        suggestedThemes: record.suggestedThemes,
        suggestedMoods: record.suggestedMoods,
        suggestedEvents: record.suggestedEvents,
        suggestedAudience: record.suggestedAudience,
        rationale: record.rationale,
      });
    }
  }

  async function handleReviewLyricsEntry(
    review: LyricsReviewRecord,
    decision: 'approved' | 'rejected'
  ) {
    setLyricsReviews((prev) =>
      prev.map((r) =>
        r.reviewId === review.reviewId
          ? { ...r, reviewStatus: decision, updatedAt: new Date().toISOString() }
          : r
      )
    );
    if (isAdmin) {
      await updateLyricsReviewStatus(
        review.reviewId,
        decision,
        review.suggestedThemes,
        review.suggestedMoods,
        review.suggestedEvents,
        review.suggestedAudience
      );
    }

    if (decision === 'approved' && review.songId) {
      const target = songs.find((s) => s.songId === review.songId);
      if (target) {
        const updated: SongMaster = {
          ...target,
          themeTags: Array.from(new Set([...target.themeTags, ...review.suggestedThemes])),
          moodTags: Array.from(new Set([...target.moodTags, ...review.suggestedMoods])),
          audienceTags: Array.from(new Set([...target.audienceTags, ...review.suggestedAudience])),
          lyricsAvailable: true,
          lyricsSource: review.lyricsSource,
          lastReviewedDate: new Date().toISOString().slice(0, 10),
        };
        await handleSaveSong(updated);
      }
    }
  }

  async function handleSaveCustomEvent(ev: EventCategory) {
    setCustomEvents((prev) => {
      const filtered = prev.filter((x) => x.eventId !== ev.eventId);
      return [...filtered, ev];
    });
    if (isAdmin) {
      await saveCustomEvent(ev);
    }
  }

  const navGroups: Array<{
    group: string;
    items: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }>;
  }> = [
    {
      group: 'Workspace',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'recommend', label: 'Recommendations', icon: BarChart3 },
        { id: 'audio-pitch', label: 'Audio & Pitch Lab', icon: FileAudio },
      ],
    },
    {
      group: 'Library',
      items: [
        { id: 'catalogue', label: 'Song Catalogue', icon: ListMusic },
        { id: 'details', label: 'Song Details', icon: BookOpen },
        { id: 'lyrics', label: 'Lyrics Intelligence', icon: Sparkles },
      ],
    },
    {
      group: 'Governance',
      items: [{ id: 'admin', label: 'Admin & Review', icon: ShieldCheck }],
    },
  ];

  const pageTitleMap: Record<PageId, string> = {
    dashboard: 'Dashboard',
    recommend: 'Recommendations',
    catalogue: 'Song Catalogue',
    details: 'Song Details',
    'audio-pitch': 'Audio & Pitch Lab',
    lyrics: 'Lyrics Intelligence',
    admin: 'Admin & Review',
  };

  const selectedSong = songs.find((s) => s.songId === selectedSongId) ?? null;

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#f7f8fc] dark:bg-[#090c17] text-slate-900 dark:text-slate-100 flex">
        {/* Mobile Navigation Backdrop */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-30 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
            aria-hidden="true"
          />
        )}

        {/* Single Unified Sidebar Navigation */}
        <aside
          aria-label="Primary navigation"
          className={`${
            mobileMenuOpen ? 'fixed inset-y-0 left-0 z-40 flex shadow-xl' : 'hidden'
          } lg:sticky lg:top-0 lg:h-screen lg:flex w-64 shrink-0 bg-white dark:bg-[#0c1122] border-r border-slate-200/90 dark:border-[#1f2740] p-5 flex-col justify-between overflow-y-auto`}
        >
          <div className="space-y-7">
            {/* Brand Wordmark */}
            <div className="flex items-center justify-between gap-2 px-1">
              <button
                type="button"
                onClick={() => handleNavigate('dashboard')}
                className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                PitchMatch
              </button>
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileMenuOpen(false)}
                className="lg:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Grouped Destinations */}
            <nav className="space-y-6">
              {navGroups.map((section) => (
                <div key={section.group} className="space-y-1.5">
                  <p className="px-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                    {section.group}
                  </p>
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const active = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#151c33] hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Icon
                            className={`w-[18px] h-[18px] shrink-0 ${
                              active
                                ? 'text-indigo-600 dark:text-violet-300'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>

          {/* Bottom Vocal Profile & Theme Control */}
          <div className="pt-5 mt-6 border-t border-slate-200/90 dark:border-[#1f2740] space-y-4">
            <div className="px-1 space-y-1">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Active Vocal Profile
              </p>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {activeSingerProfile.displayName}
              </p>
              {activeSingerProfile.preferredPitchClass &&
              activeSingerProfile.pitchSource !== 'default' ? (
                <p className="text-sm font-mono tabular-nums text-indigo-700 dark:text-violet-300 font-medium">
                  Pitch: {activeSingerProfile.preferredPitchClass} ·{' '}
                  {formatPitchSourceLabel(activeSingerProfile.pitchSource)}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => handleNavigate('audio-pitch')}
                  className="text-sm text-indigo-700 dark:text-violet-300 hover:underline text-left cursor-pointer"
                >
                  Set singing pitch
                </button>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdmin ? 'Admin' : user ? 'Performer' : 'Guest Session'}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-sm text-slate-600 dark:text-slate-400">Theme</span>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171f38] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {darkMode ? (
                  <Sun className="w-4 h-4 text-violet-300" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-600" />
                )}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Right Shell: Minimal Top Header + Main Content */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="sticky top-0 z-20 h-16 bg-white/95 dark:bg-[#090c17]/90 backdrop-blur-sm border-b border-slate-200/90 dark:border-[#1f2740] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Toggle workspace navigation"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="lg:hidden p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#151c33] rounded-lg cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="lg:hidden font-display text-base font-semibold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
                PitchMatch
              </span>
              <span className="hidden lg:block text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {pageTitleMap[activePage]}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {!authReady ? (
                <span className="text-sm text-slate-500 whitespace-nowrap">Loading...</span>
              ) : user ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium bg-slate-900 dark:bg-[#171f38] text-white border border-transparent dark:border-[#2a3454] hover:bg-slate-800 dark:hover:bg-[#202b4d] rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <span className="max-w-[160px] truncate">{user.displayName || user.email}</span>
                  <LogOut className="w-4 h-4 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="px-4 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  Sign in with Google
                </button>
              )}
            </div>
          </header>

          {/* Content Area */}
          <main className="flex-1 w-full max-w-[1260px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-9 space-y-8">
            {appError && (
              <div className="p-4 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/70 rounded-lg text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{appError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setAppError(null)}
                  className="font-medium underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {activePage === 'dashboard' && (
              <DashboardPage
                songs={songs}
                events={events}
                completeness={completeness}
                feedbackList={feedbackList}
                recentRuns={recentRuns}
                singerProfile={activeSingerProfile}
                backendStatus={backendStatus}
                firestoreStatus={firestoreStatus}
                onNavigate={handleNavigate}
                onQuickRecommendEvent={(eventId) => {
                  setQueryState((prev) => ({
                    ...prev,
                    eventId,
                    subEventId: 'any',
                  }));
                  setActivePage('recommend');
                }}
              />
            )}

            {activePage === 'recommend' && (
              <RecommendationsPage
                songs={songs}
                events={events}
                query={{
                  ...queryState,
                  likedSongIds: likedIds,
                  dislikedSongIds: dislikedIds,
                }}
                singerProfile={activeSingerProfile}
                onChangeQuery={setQueryState}
                onResetQuery={() => setQueryState(DEFAULT_RECOMMENDATION_QUERY)}
                onResetSingerPitch={handleResetSingerPitch}
                onOpenSongDetails={(songId) => handleNavigate('details', songId)}
                onRecordRecentRun={(run) => {
                  setRecentRuns((prev) => {
                    const entry: RecentRecommendationRun = {
                      ...run,
                      runId: `run_${Date.now().toString(36)}`,
                    };
                    const deduped = prev.filter(
                      (r) => !(r.eventId === entry.eventId && r.topSongId === entry.topSongId && r.label === entry.label)
                    );
                    const next = [entry, ...deduped].slice(0, 6);
                    saveRecentRecommendations(next);
                    return next;
                  });
                }}
                onTogglePreference={handleTogglePreference}
                onSubmitFeedback={handleSubmitFeedback}
                onNavigateToPitch={() => handleNavigate('audio-pitch')}
              />
            )}

            {activePage === 'catalogue' && (
              <CataloguePage
                songs={songs}
                isAdmin={isAdmin}
                isSignedIn={Boolean(user?.emailVerified)}
                onOpenSongDetails={(songId) => handleNavigate('details', songId)}
                onSaveSong={handleSaveSong}
                onDeleteSong={handleDeleteSong}
                onSubmitCandidate={handleSubmitCandidate}
                onBatchSubmitCandidates={handleBatchSubmitCandidates}
              />
            )}

            {activePage === 'details' && (
              <SongDetailsPage
                song={selectedSong}
                songs={songs}
                events={events}
                singerProfile={activeSingerProfile}
                onSelectSong={(id) => setSelectedSongId(id)}
                onBack={() => handleNavigate('recommend')}
                onAnalyzeAudioForSong={(id) => handleNavigate('audio-pitch', id)}
                onOpenLyricsForSong={(s) => handleNavigate('lyrics', s.songId)}
                onSubmitFeedback={handleSubmitFeedback}
              />
            )}

            {activePage === 'audio-pitch' && (
              <AudioPitchPage
                songs={songs}
                initialSongId={selectedSongId}
                singerProfile={activeSingerProfile}
                analysisHistory={analysisHistory}
                onUpdateSingerProfile={handleUpdateSingerProfile}
                onResetSingerPitch={handleResetSingerPitch}
                onSaveAnalysis={handleSaveAnalysis}
                onAttachPitchToSong={handleAttachPitchToSong}
              />
            )}

            {activePage === 'lyrics' && (
              <LyricsIntelligencePage
                songs={songs}
                initialSongId={selectedSongId}
                lyricsReviews={lyricsReviews}
                isAdmin={isAdmin}
                geminiConfigured={backendStatus.geminiConfigured}
                onSubmitLyricsReview={handleSubmitLyricsReview}
                onReviewLyricsEntry={handleReviewLyricsEntry}
              />
            )}

            {activePage === 'admin' && (
              <AdminReviewPage
                songs={songs}
                events={events}
                completeness={completeness}
                candidates={candidates}
                feedbackList={feedbackList}
                correctionHistory={correctionHistory}
                parseErrors={parseErrors}
                catalogMeta={catalogMeta}
                isAdmin={isAdmin}
                onReviewCandidate={handleReviewCandidate}
                onReviewFeedback={handleReviewFeedback}
                onSaveCustomEvent={handleSaveCustomEvent}
                onVerifyEventAssociation={handleVerifyEventAssociation}
                onUpdateEventAssociation={handleUpdateEventAssociation}
                onReviewSongPitchProfile={handleReviewSongPitchProfile}
                onApplySongAudioAnalysis={handleApplySongAudioAnalysis}
                onUpdateSongStatus={handleUpdateSongStatus}
                onSaveSong={handleSaveSong}
                onDeleteSong={handleDeleteSong}
                onBatchSubmitCandidates={handleBatchSubmitCandidates}
              />
            )}
          </main>
        </div>
      </div>
    </ErrorBoundary>
  );
}
