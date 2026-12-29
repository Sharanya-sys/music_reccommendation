import { useMemo, useState } from 'react';
import {
  Download,
  Globe,
  LayoutGrid,
  List,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { SongArtwork } from '../components/SongArtwork';
import {
  exportCatalogToCsv,
  exportCatalogToJson,
  findDuplicateSong,
  parseCsvCandidatesWithReport,
  parseJsonCandidatesWithReport,
  type BatchImportReport,
} from '../engine/datasetQuality';
import {
  classifyYouTubeUrl,
  CURRENT_SONG_SCHEMA_VERSION,
  isSafeHttpUrl,
} from '../engine/dataValidation';
import type {
  DifficultyLevel,
  SingerCombination,
  SongCandidateRecord,
  SongMaster,
  VerificationStatus,
} from '../types/pitchmatch';

interface CataloguePageProps {
  songs: SongMaster[];
  isAdmin: boolean;
  isSignedIn: boolean;
  onOpenSongDetails: (songId: string) => void;
  onSaveSong: (song: SongMaster) => Promise<void>;
  onDeleteSong: (songId: string) => Promise<void>;
  onSubmitCandidate: (candidate: Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>) => Promise<void>;
  onBatchSubmitCandidates?: (
    batch: Array<Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
}

interface UnifiedDiscoveryCandidate {
  provider: 'musicbrainz' | 'itunes';
  externalId: string;
  mbid?: string | null;
  songName: string;
  artist: string;
  albumOrMovie: string | null;
  releaseYear: number | null;
  durationSec: number | null;
  imageUrl: string | null;
  imageSource: string | null;
  tags: string[];
  sourceUrl: string;
  duplicateMatchId?: string | null;
  duplicateMatchTitle?: string | null;
  provenance?: {
    provider: string;
    sourceUrl: string;
    fetchedAt: string;
    verified: boolean;
    cacheStatus: string;
  };
}

export function CataloguePage({
  songs,
  isAdmin,
  isSignedIn,
  onOpenSongDetails,
  onSaveSong,
  onDeleteSong,
  onSubmitCandidate,
  onBatchSubmitCandidates,
}: CataloguePageProps) {
  const [searchText, setSearchText] = useState('');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [sortKey, setSortKey] = useState<'name' | 'year' | 'language'>('name');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingSong, setEditingSong] = useState<SongMaster | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Batch import validation preview state
  const [pendingImport, setPendingImport] = useState<{
    sourceLabel: string;
    report: BatchImportReport;
    duplicateCount: number;
  } | null>(null);
  const [importingBatch, setImportingBatch] = useState(false);

  // External Discovery (MusicBrainz + Apple iTunes + Cover Art Archive)
  const [mbQuery, setMbQuery] = useState('');
  const [mbArtist, setMbArtist] = useState('');
  const [discoveryLanguage, setDiscoveryLanguage] = useState('Kannada');
  const [discoveryProvider, setDiscoveryProvider] = useState<'all' | 'musicbrainz' | 'itunes'>('all');
  const [discoveryResults, setDiscoveryResults] = useState<UnifiedDiscoveryCandidate[]>([]);
  const [discoverySummary, setDiscoverySummary] = useState<string | null>(null);
  const [mbLoading, setMbLoading] = useState(false);
  const [mbError, setMbError] = useState<string | null>(null);
  const [mbCoverArt, setMbCoverArt] = useState<
    Record<string, { loading: boolean; imageUrl: string | null; imageSource: string | null; note?: string }>
  >({});

  // Direct YouTube oEmbed verification state inside Add/Edit modal
  const [ytVerifying, setYtVerifying] = useState(false);
  const [ytVerifyNote, setYtVerifyNote] = useState<string | null>(null);
  const [ytVerifyOk, setYtVerifyOk] = useState(false);
  const [formYoutubeTitle, setFormYoutubeTitle] = useState('');
  const [formYoutubeStatus, setFormYoutubeStatus] = useState<VerificationStatus>('unverified');
  const [formImageSource, setFormImageSource] = useState('');
  const [ytVerifiedThumb, setYtVerifiedThumb] = useState<string | null>(null);
  const [itunesLoading, setItunesLoading] = useState(false);
  const [itunesNote, setItunesNote] = useState<string | null>(null);
  const [itunesResults, setItunesResults] = useState<
    Array<{
      trackId: number | null;
      songName: string;
      artist: string;
      albumOrMovie: string | null;
      releaseYear: number | null;
      durationSec: number | null;
      imageUrl: string | null;
      imageSource: string | null;
    }>
  >([]);

  // Add/Edit form fields
  const [formName, setFormName] = useState('');
  const [formLanguage, setFormLanguage] = useState('Kannada');
  const [formArtist, setFormArtist] = useState('');
  const [formComposer, setFormComposer] = useState('');
  const [formAlbum, setFormAlbum] = useState('');
  const [formYear, setFormYear] = useState('');
  const [formDurationSec, setFormDurationSec] = useState('');
  const [formTempoBpm, setFormTempoBpm] = useState('');
  const [formCategory, setFormCategory] = useState('Film');
  const [formGenre, setFormGenre] = useState('Film Melody');
  const [formForm, setFormForm] = useState('Melody');
  const [formCombo, setFormCombo] = useState<SingerCombination>('solo_male');
  const [formDifficulty, setFormDifficulty] = useState<DifficultyLevel>('intermediate');
  const [formRaga, setFormRaga] = useState('');
  const [formTala, setFormTala] = useState('');
  const [formMoods, setFormMoods] = useState('Peaceful, Emotional');
  const [formThemes, setFormThemes] = useState('');
  const [formSeasons, setFormSeasons] = useState('');
  const [formOccasions, setFormOccasions] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formYoutubeUrl, setFormYoutubeUrl] = useState('');
  const [formYoutubeSource, setFormYoutubeSource] = useState('');
  const [formSource, setFormSource] = useState('Manual Verified Entry');

  const languages = useMemo(
    () => Array.from(new Set(songs.map((s) => s.language))).sort(),
    [songs]
  );

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return songs
      .filter((s) => {
        if (languageFilter !== 'all' && s.language !== languageFilter) return false;
        if (verificationFilter !== 'all' && s.verificationStatus !== verificationFilter) return false;
        if (!q) return true;
        return (
          s.songName.toLowerCase().includes(q) ||
          s.artist.toLowerCase().includes(q) ||
          (s.composer ?? '').toLowerCase().includes(q) ||
          (s.albumOrMovie ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortKey === 'year') return (b.releaseYear ?? 0) - (a.releaseYear ?? 0);
        if (sortKey === 'language') return a.language.localeCompare(b.language);
        return a.songName.localeCompare(b.songName);
      });
  }, [songs, searchText, languageFilter, verificationFilter, sortKey]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  function openNewModal() {
    setEditingSong(null);
    setFormName('');
    setFormLanguage('Kannada');
    setFormArtist('');
    setFormComposer('');
    setFormAlbum('');
    setFormYear('');
    setFormDurationSec('');
    setFormTempoBpm('');
    setFormCategory('Film');
    setFormGenre('Film Melody');
    setFormForm('Melody');
    setFormCombo('solo_male');
    setFormDifficulty('intermediate');
    setFormRaga('');
    setFormTala('');
    setFormMoods('Peaceful');
    setFormThemes('');
    setFormSeasons('');
    setFormOccasions('');
    setFormImageUrl('');
    setFormImageSource('');
    setFormYoutubeUrl('');
    setFormYoutubeSource('');
    setFormYoutubeTitle('');
    setFormYoutubeStatus('unverified');
    setYtVerifyNote(null);
    setYtVerifyOk(false);
    setYtVerifiedThumb(null);
    setFormSource('Manual Verified Entry');
    setShowAddForm(true);
  }

  function openEditModal(song: SongMaster) {
    setEditingSong(song);
    setFormName(song.songName);
    setFormLanguage(song.language);
    setFormArtist(song.artist);
    setFormComposer(song.composer ?? '');
    setFormAlbum(song.albumOrMovie ?? '');
    setFormYear(song.releaseYear ? String(song.releaseYear) : '');
    setFormDurationSec(song.durationSec ? String(song.durationSec) : '');
    setFormTempoBpm(song.tempoBpm ? String(song.tempoBpm) : '');
    setFormCategory(song.category);
    setFormGenre(song.genre);
    setFormForm(song.songForm);
    setFormCombo(song.singerCombination);
    setFormDifficulty(song.difficulty);
    setFormRaga(song.raga ?? '');
    setFormTala(song.tala ?? '');
    setFormMoods(song.moodTags.join(', '));
    setFormThemes(song.themeTags.join(', '));
    setFormSeasons(song.seasonTags.join(', '));
    setFormOccasions(song.occasionTags.join(', '));
    setFormImageUrl(song.imageUrl ?? '');
    setFormImageSource(song.imageSource ?? '');
    setFormYoutubeUrl(song.youtubeUrl ?? '');
    setFormYoutubeSource(song.youtubeSource ?? '');
    setFormYoutubeTitle(song.youtubeTitle ?? '');
    setFormYoutubeStatus(song.youtubeVerificationStatus ?? 'unverified');
    setYtVerifyNote(null);
    setYtVerifyOk(song.youtubeVerificationStatus === 'verified' && Boolean(song.youtubeUrl));
    setYtVerifiedThumb(null);
    setFormSource(song.sourceAttribution);
    setShowAddForm(true);
  }

  const youtubeCheck = useMemo(() => classifyYouTubeUrl(formYoutubeUrl), [formYoutubeUrl]);

  async function handleVerifyYouTubeUrl() {
    setYtVerifyNote(null);
    setYtVerifyOk(false);
    setYtVerifiedThumb(null);
    if (youtubeCheck.kind !== 'direct_recording' || !youtubeCheck.normalizedUrl) {
      setFormYoutubeStatus('unverified');
      setYtVerifyNote(youtubeCheck.note);
      return;
    }
    setYtVerifying(true);
    try {
      const res = await fetch(
        `/api/external/verify-youtube?url=${encodeURIComponent(youtubeCheck.normalizedUrl)}`
      );
      const data = (await res.json()) as {
        verified?: boolean;
        normalizedUrl?: string;
        title?: string | null;
        authorName?: string | null;
        thumbnailUrl?: string | null;
        imageSource?: string | null;
        error?: string;
      };
      if (!res.ok || !data.verified) {
        setFormYoutubeStatus('unverified');
        setYtVerifyNote(data.error || 'Could not verify recording via YouTube oEmbed.');
        return;
      }
      if (data.normalizedUrl) setFormYoutubeUrl(data.normalizedUrl);
      if (data.title) setFormYoutubeTitle(data.title);
      if (data.authorName && !formYoutubeSource.trim()) setFormYoutubeSource(data.authorName);
      if (data.thumbnailUrl) setYtVerifiedThumb(data.thumbnailUrl);
      setFormYoutubeStatus('verified');
      setYtVerifyOk(true);
      setYtVerifyNote(
        `Verified via YouTube oEmbed: "${data.title ?? 'Recording'}" by ${data.authorName ?? 'Channel'}.`
      );
    } catch (err) {
      setFormYoutubeStatus('unverified');
      setYtVerifyNote(err instanceof Error ? err.message : 'YouTube verification request failed.');
    } finally {
      setYtVerifying(false);
    }
  }

  async function handleLookupItunes() {
    if (!formName.trim()) {
      setItunesNote('Enter a song name first to search Apple iTunes.');
      return;
    }
    setItunesLoading(true);
    setItunesNote(null);
    setItunesResults([]);
    try {
      const params = new URLSearchParams({ q: formName.trim() });
      if (formArtist.trim()) params.set('artist', formArtist.trim());
      const res = await fetch(`/api/external/itunes?${params.toString()}`);
      const data = (await res.json()) as {
        candidates?: typeof itunesResults;
        error?: string;
      };
      if (!res.ok) {
        setItunesNote(data.error || `iTunes lookup failed (HTTP ${res.status}).`);
        return;
      }
      const list = data.candidates ?? [];
      setItunesResults(list);
      if (list.length === 0) {
        setItunesNote('No iTunes Search API matches returned for this title.');
      } else {
        setItunesNote(`Found ${list.length} candidate(s). Confirm the exact recording before applying.`);
      }
    } catch (err) {
      setItunesNote(err instanceof Error ? err.message : 'Unable to reach iTunes Search API.');
    } finally {
      setItunesLoading(false);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatusMessage(null);
    const parsedYear = formYear ? Number.parseInt(formYear, 10) : null;
    const parsedDur = formDurationSec ? Number.parseInt(formDurationSec, 10) : null;
    const parsedBpm = formTempoBpm ? Number(formTempoBpm) : null;
    const moods = formMoods.split(',').map((x) => x.trim()).filter(Boolean);
    const themes = formThemes.split(',').map((x) => x.trim()).filter(Boolean);
    const seasons = formSeasons.split(',').map((x) => x.trim()).filter(Boolean);
    const occasions = formOccasions.split(',').map((x) => x.trim()).filter(Boolean);

    const safeImage = formImageUrl.trim() && isSafeHttpUrl(formImageUrl.trim())
      ? formImageUrl.trim()
      : null;
    if (formImageUrl.trim() && !safeImage) {
      setStatusMessage('Image URL must start with https:// or http://.');
      return;
    }

    const cleanYt = formYoutubeUrl.trim();
    if (cleanYt && youtubeCheck.kind !== 'direct_recording') {
      setStatusMessage(`Invalid YouTube recording URL: ${youtubeCheck.note}`);
      return;
    }

    if (!editingSong) {
      const dup = findDuplicateSong(
        { songName: formName, artist: formArtist, language: formLanguage },
        songs
      );
      if (dup) {
        setStatusMessage(`Duplicate detected: "${dup.songName}" by ${dup.artist} already exists.`);
        return;
      }
    }

    const baseId = editingSong?.songId ?? `song_${Date.now().toString(36)}`;
    const songObj: SongMaster = editingSong
      ? {
          ...editingSong,
          schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
          songName: formName.trim(),
          language: formLanguage.trim(),
          artist: formArtist.trim(),
          composer: formComposer.trim() || null,
          albumOrMovie: formAlbum.trim() || null,
          releaseYear: Number.isFinite(parsedYear) ? parsedYear : null,
          durationSec: parsedDur && Number.isFinite(parsedDur) && parsedDur > 0 ? parsedDur : null,
          tempoBpm: parsedBpm && Number.isFinite(parsedBpm) && parsedBpm >= 30 && parsedBpm <= 260 ? parsedBpm : null,
          category: formCategory,
          genre: formGenre,
          songForm: formForm,
          singerCombination: formCombo,
          difficulty: formDifficulty,
          raga: formRaga.trim() || null,
          tala: formTala.trim() || null,
          moodTags: moods,
          themeTags: themes,
          seasonTags: seasons,
          occasionTags: occasions,
          imageUrl: safeImage,
          imageSource: safeImage ? formImageSource.trim() || editingSong.imageSource || 'User/Admin supplied URL' : null,
          youtubeUrl: cleanYt ? youtubeCheck.normalizedUrl : null,
          youtubeTitle: cleanYt ? formYoutubeTitle.trim() || editingSong.youtubeTitle || null : null,
          youtubeSource: cleanYt ? formYoutubeSource.trim() || 'User/Admin supplied URL' : null,
          youtubeVerificationStatus: cleanYt ? formYoutubeStatus : 'unverified',
          sourceAttribution: formSource.trim(),
          lastReviewedDate: new Date().toISOString().slice(0, 10),
        }
      : {
          schemaVersion: CURRENT_SONG_SCHEMA_VERSION,
          songId: baseId,
          songName: formName.trim(),
          alternativeNames: [],
          language: formLanguage.trim(),
          artist: formArtist.trim(),
          singers: [formArtist.trim()],
          composer: formComposer.trim() || null,
          lyricist: null,
          musicDirector: null,
          albumOrMovie: formAlbum.trim() || null,
          releaseYear: Number.isFinite(parsedYear) ? parsedYear : null,
          durationSec: parsedDur && Number.isFinite(parsedDur) && parsedDur > 0 ? parsedDur : null,
          sourceLink: null,
          verificationStatus: formSource.trim() && formSource.trim() !== 'Manual Verified Entry' ? 'partially_verified' : 'unverified',
          category: formCategory,
          genre: formGenre,
          subgenre: null,
          songForm: formForm,
          musicalStyle: formGenre,
          traditionalOrFilm: 'unknown',
          devotionalClassification: formCategory === 'Devotional' ? 'devotional' : 'non_devotional',
          raga: formRaga.trim() || null,
          tala: formTala.trim() || null,
          tonicSa: null,
          keySignature: null,
          melodicCharacteristics: null,
          tempoBpm: parsedBpm && Number.isFinite(parsedBpm) && parsedBpm >= 30 && parsedBpm <= 260 ? parsedBpm : null,
          soloSuitability: formCombo.startsWith('solo'),
          duetSuitability: formCombo.startsWith('duet'),
          groupSuitability: formCombo === 'group',
          singerCombination: formCombo,
          difficulty: formDifficulty,
          difficultyCriteriaNote: 'Added via catalogue editor.',
          stageSuitability: null,
          audienceEngagement: 'moderate',
          moodTags: moods,
          themeTags: themes,
          audienceTags: ['General Audience'],
          ageSuitability: 'All ages',
          seasonTags: seasons,
          occasionTags: occasions,
          lyricsAvailable: false,
          lyricsSource: null,
          lyricsUrl: null,
          karaokeAvailable: false,
          karaokeSource: null,
          audioAvailable: false,
          audioSource: null,
          artworkKey: 'svg',
          imageUrl: safeImage,
          imageSource: safeImage ? formImageSource.trim() || 'User/Admin supplied URL' : null,
          youtubeUrl: cleanYt ? youtubeCheck.normalizedUrl : null,
          youtubeTitle: cleanYt ? formYoutubeTitle.trim() || null : null,
          youtubeSource: cleanYt ? formYoutubeSource.trim() || 'User/Admin supplied URL' : null,
          youtubeVerificationStatus: cleanYt ? formYoutubeStatus : 'unverified',
          sourceAttribution: formSource.trim(),
          fieldVerifications: {},
          reviewerNotes: 'Created in PitchMatch catalogue.',
          lastReviewedDate: new Date().toISOString().slice(0, 10),
          missingFields: [],
          eventSuitability: [],
          pitchProfile: null,
        };

    try {
      await onSaveSong(songObj);
      setShowAddForm(false);
      setStatusMessage(
        isAdmin
          ? `Saved "${songObj.songName}" to master catalogue.`
          : `Saved "${songObj.songName}" in current workspace session.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save song.');
    }
  }

  function handleExportCsv() {
    const csv = exportCatalogToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pitchmatch_catalogue_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleExportJson() {
    const json = exportCatalogToJson(filtered);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pitchmatch_catalogue_${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function prepareImportPreview(sourceLabel: string, report: BatchImportReport) {
    let duplicateCount = 0;
    for (const item of report.candidates) {
      const dup = findDuplicateSong(
        {
          songName: item.songName || '',
          artist: item.artist || '',
          language: item.language || '',
        },
        songs
      );
      if (dup) duplicateCount++;
    }
    setPendingImport({ sourceLabel, report, duplicateCount });
    setStatusMessage(null);
  }

  async function handleImportCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const report = parseCsvCandidatesWithReport(text);
    prepareImportPreview(`CSV (${file.name})`, report);
    e.target.value = '';
  }

  async function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const report = parseJsonCandidatesWithReport(text);
    prepareImportPreview(`JSON (${file.name})`, report);
    e.target.value = '';
  }

  async function handleCommitImport() {
    if (!pendingImport || pendingImport.report.candidates.length === 0) return;
    setImportingBatch(true);
    try {
      const total = pendingImport.report.candidates.length;
      const chunkSize = 100;
      let queued = 0;

      for (let offset = 0; offset < total; offset += chunkSize) {
        const slice = pendingImport.report.candidates.slice(offset, offset + chunkSize);
        const batch: Array<Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>> = slice.map(
          (item, i) => {
            const idx = offset + i;
            const dup = findDuplicateSong(
              {
                songName: item.songName || '',
                artist: item.artist || '',
                language: item.language || '',
              },
              songs
            );
            return {
              candidateId: `cand_${Date.now().toString(36)}_${idx}`,
              submittedBy: 'local',
              songName: item.songName || 'Untitled',
              artist: item.artist || 'Unknown',
              language: item.language || 'Unknown',
              sourceName: pendingImport.sourceLabel,
              sourceUrl: item.sourceLink || '',
              status: 'pending',
              reviewerNote: dup ? `Possible duplicate of ${dup.songName}` : '',
              duplicateMatchId: dup?.songId ?? null,
              proposedSong: {
                ...item,
                verificationStatus: 'unverified',
              },
            };
          }
        );

        if (onBatchSubmitCandidates) {
          await onBatchSubmitCandidates(batch);
        } else {
          for (const item of batch) {
            await onSubmitCandidate(item);
          }
        }
        queued += batch.length;
        setStatusMessage(`Queued ${queued}/${total} candidate(s) from ${pendingImport.sourceLabel}...`);
      }

      setStatusMessage(
        `Queued all ${queued} validated candidate(s) from ${pendingImport.sourceLabel} for Admin Review (${pendingImport.duplicateCount} duplicate(s) flagged). Imported songs stay unverified until reviewed.`
      );
      setPendingImport(null);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Batch import failed.');
    } finally {
      setImportingBatch(false);
    }
  }

  async function handleSearchExternal(e: React.FormEvent) {
    e.preventDefault();
    if (!mbQuery.trim()) return;
    setMbLoading(true);
    setMbError(null);
    setDiscoverySummary(null);
    try {
      const providers =
        discoveryProvider === 'all' ? 'musicbrainz,itunes' : discoveryProvider;
      const params = new URLSearchParams({
        q: mbQuery.trim(),
        providers,
        language: discoveryLanguage,
      });
      if (mbArtist.trim()) params.set('artist', mbArtist.trim());
      const res = await fetch(`/api/external/discover?${params.toString()}`);
      const data = (await res.json()) as {
        candidates?: UnifiedDiscoveryCandidate[];
        providers?: Record<string, { count: number; cacheStatus: string; error: string | null }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'External discovery failed.');
      setDiscoveryResults(data.candidates ?? []);
      if (data.providers) {
        const parts = Object.entries(data.providers).map(([name, info]) =>
          info.error
            ? `${name}: error (${info.error})`
            : `${name}: ${info.count} (${info.cacheStatus})`
        );
        setDiscoverySummary(parts.join(' · '));
      }
    } catch (err) {
      setMbError(err instanceof Error ? err.message : 'Unable to reach external music APIs.');
    } finally {
      setMbLoading(false);
    }
  }

  async function handleFetchCoverArt(mbid: string) {
    setMbCoverArt((prev) => ({
      ...prev,
      [mbid]: { loading: true, imageUrl: null, imageSource: null },
    }));
    try {
      const res = await fetch(`/api/external/cover-art?mbid=${encodeURIComponent(mbid)}`);
      const data = (await res.json()) as {
        found?: boolean;
        imageUrl?: string | null;
        imageSource?: string | null;
        message?: string;
        error?: string;
      };
      setMbCoverArt((prev) => ({
        ...prev,
        [mbid]: {
          loading: false,
          imageUrl: data.found && data.imageUrl ? data.imageUrl : null,
          imageSource: data.found && data.imageSource ? data.imageSource : null,
          note: data.found
            ? 'Verified Cover Art Archive image ready.'
            : data.error || data.message || 'No front cover art found.',
        },
      }));
    } catch (err) {
      setMbCoverArt((prev) => ({
        ...prev,
        [mbid]: {
          loading: false,
          imageUrl: null,
          imageSource: null,
          note: err instanceof Error ? err.message : 'Cover art lookup failed.',
        },
      }));
    }
  }

  async function handleQueueExternalCandidate(item: UnifiedDiscoveryCandidate) {
    const dup = findDuplicateSong(
      { songName: item.songName, artist: item.artist, language: discoveryLanguage },
      songs
    );
    const art = item.mbid ? mbCoverArt[item.mbid] : undefined;
    const chosenImageUrl = art?.imageUrl ?? item.imageUrl ?? null;
    const chosenImageSource = art?.imageSource ?? item.imageSource ?? null;
    const sourceLabel = item.provider === 'musicbrainz' ? 'MusicBrainz' : 'Apple iTunes Search API';
    const prefix = item.provider === 'musicbrainz' ? 'mb' : 'it';

    await onSubmitCandidate({
      candidateId: `${prefix}_${item.externalId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`,
      submittedBy: 'local',
      songName: item.songName,
      artist: item.artist,
      language: discoveryLanguage,
      sourceName: sourceLabel,
      sourceUrl: item.sourceUrl,
      status: 'pending',
      reviewerNote: dup ? `Possible duplicate of ${dup.songName}` : '',
      duplicateMatchId: dup?.songId ?? item.duplicateMatchId ?? null,
      proposedSong: {
        songName: item.songName,
        artist: item.artist,
        singers: [item.artist],
        language: discoveryLanguage,
        albumOrMovie: item.albumOrMovie,
        releaseYear: item.releaseYear,
        durationSec: item.durationSec,
        sourceLink: item.sourceUrl,
        sourceAttribution: `${sourceLabel} (${item.externalId})`,
        imageUrl: chosenImageUrl,
        imageSource: chosenImageSource,
        verificationStatus: 'unverified',
      },
    });
    setStatusMessage(
      `Queued "${item.songName}" (${discoveryLanguage}) from ${sourceLabel} for Admin review${
        chosenImageUrl ? ' (with sourced artwork).' : '.'
      }`
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Master Song Catalogue
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Manage verified records, import CSV batches, or discover metadata via MusicBrainz.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
              <input type="file" accept=".csv,text/csv" onChange={handleImportCsv} className="hidden" />
            </label>
            <label className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
              <input type="file" accept=".json,application/json" onChange={handleImportJson} className="hidden" />
            </label>
            <button
              type="button"
              onClick={openNewModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Song</span>
            </button>
          </div>
        </div>

        {/* Filter & Sort Controls */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setPage(1);
              }}
              placeholder="Filter catalogue..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>

          <select
            value={languageFilter}
            onChange={(e) => {
              setLanguageFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          >
            <option value="all">All Languages</option>
            {languages.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>

          <select
            value={verificationFilter}
            onChange={(e) => {
              setVerificationFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          >
            <option value="all">All Verification States</option>
            <option value="verified">Verified</option>
            <option value="partially_verified">Partially Verified</option>
            <option value="ai_suggested">AI Suggested</option>
            <option value="unverified">Unverified</option>
            <option value="rejected">Rejected</option>
          </select>

          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as 'name' | 'year' | 'language')}
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          >
            <option value="name">Sort by Song Name</option>
            <option value="language">Sort by Language</option>
            <option value="year">Sort by Release Year</option>
          </select>

          <div
            role="group"
            aria-label="Catalogue view layout"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#242e4d] rounded-md shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-sm font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#192243] text-indigo-700 dark:text-violet-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-sm font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-[#192243] text-indigo-700 dark:text-violet-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Grid</span>
            </button>
          </div>
        </div>

        {pendingImport && (
          <div className="mt-4 p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Batch Import Validation Preview — {pendingImport.sourceLabel}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="px-3 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importingBatch || pendingImport.report.candidates.length === 0}
                  onClick={handleCommitImport}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
                >
                  {importingBatch
                    ? 'Queuing...'
                    : `Queue ${pendingImport.report.candidates.length} Candidate(s)`}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
              <div className="text-indigo-700 dark:text-violet-300">Valid: {pendingImport.report.candidates.length}</div>
              <div className="text-amber-700 dark:text-amber-400">Duplicates: {pendingImport.duplicateCount}</div>
              <div className="text-amber-700 dark:text-amber-400">Warnings: {pendingImport.report.warnings.length}</div>
              <div className="text-red-700 dark:text-red-400">Errors: {pendingImport.report.errors.length}</div>
            </div>
            {pendingImport.report.candidates.length > 100 && (
              <p className="text-indigo-700 dark:text-indigo-300 font-medium">
                Large import will be queued automatically in chunked batches of 100 records.
              </p>
            )}
            {pendingImport.report.errors.length > 0 && (
              <ul className="list-disc list-inside text-red-700 dark:text-red-400 max-h-24 overflow-y-auto">
                {pendingImport.report.errors.slice(0, 8).map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}
            {pendingImport.report.warnings.length > 0 && (
              <ul className="list-disc list-inside text-amber-700 dark:text-amber-400 max-h-24 overflow-y-auto">
                {pendingImport.report.warnings.slice(0, 8).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {statusMessage && (
          <div className="mt-4 p-3 text-xs bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 text-indigo-900 dark:text-indigo-200 rounded-md">
            {statusMessage}
          </div>
        )}
      </div>

      {/* Unified External Discovery Panel (MusicBrainz + Apple iTunes + Cover Art Archive) */}
      <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-indigo-700 dark:text-violet-300" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Live Song Discovery (MusicBrainz · Apple iTunes · Cover Art Archive)
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Rate-limited · Cached · Unverified until Admin approval
          </span>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Search genuine external recordings with automatic duplicate detection and source provenance before queuing for review.
        </p>

        <form onSubmit={handleSearchExternal} className="mt-4 flex flex-wrap gap-2">
          <input
            type="text"
            value={mbQuery}
            onChange={(e) => setMbQuery(e.target.value)}
            placeholder="Song title (e.g., Mungaru Male, Kesariya)"
            className="flex-1 min-w-[200px] px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          />
          <input
            type="text"
            value={mbArtist}
            onChange={(e) => setMbArtist(e.target.value)}
            placeholder="Artist (optional)"
            className="w-44 px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          />
          <select
            value={discoveryLanguage}
            onChange={(e) => setDiscoveryLanguage(e.target.value)}
            aria-label="Candidate language"
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          >
            {['Kannada', 'Hindi', 'Tulu', 'Tamil', 'Telugu', 'Malayalam', 'Sanskrit', 'English', 'Punjabi'].map(
              (lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              )
            )}
          </select>
          <select
            value={discoveryProvider}
            onChange={(e) => setDiscoveryProvider(e.target.value as 'all' | 'musicbrainz' | 'itunes')}
            aria-label="API provider"
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
          >
            <option value="all">MusicBrainz + iTunes</option>
            <option value="musicbrainz">MusicBrainz only</option>
            <option value="itunes">Apple iTunes only</option>
          </select>
          <button
            type="submit"
            disabled={mbLoading}
            className="px-4 py-2 text-sm font-medium bg-[#0f152a] dark:bg-slate-100 text-white dark:text-slate-900 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {mbLoading ? 'Searching...' : 'Search APIs'}
          </button>
        </form>

        {discoverySummary && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{discoverySummary}</p>
        )}
        {mbError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{mbError}</p>}

        {discoveryResults.length > 0 && (
          <div className="mt-4 divide-y divide-slate-100 dark:divide-[#1f2740] border-t border-slate-200 dark:border-[#1f2740]">
            {discoveryResults.map((item) => {
              const art = item.mbid ? mbCoverArt[item.mbid] : undefined;
              const previewArt = art?.imageUrl ?? item.imageUrl;
              const isDup = Boolean(item.duplicateMatchId);
              return (
                <div
                  key={`${item.provider}:${item.externalId}`}
                  className="py-3 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {previewArt && (
                      <img
                        src={previewArt}
                        alt={`Cover art for ${item.songName}`}
                        className="w-11 h-11 rounded object-cover border border-slate-200 dark:border-[#2a3454] shrink-0"
                        loading="lazy"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.songName}
                        {isDup && (
                          <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">
                            (Possible duplicate: {item.duplicateMatchTitle})
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                        {item.artist}
                        {item.albumOrMovie ? ` · ${item.albumOrMovie}` : ''}
                        {item.releaseYear ? ` · ${item.releaseYear}` : ''}
                        {item.durationSec ? ` · ${Math.floor(item.durationSec / 60)}:${String(item.durationSec % 60).padStart(2, '0')}` : ''}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Source: {item.provenance?.provider ?? item.provider}
                        {item.provenance?.cacheStatus ? ` (${item.provenance.cacheStatus})` : ''}
                        {art?.note ? ` · ${art.note}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.mbid && (
                      <button
                        type="button"
                        disabled={art?.loading}
                        onClick={() => handleFetchCoverArt(item.mbid!)}
                        className="px-2.5 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {art?.loading ? 'Checking...' : 'Find Cover Art'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleQueueExternalCandidate(item)}
                      className="px-3 py-2 text-sm font-medium border border-indigo-500 text-indigo-700 dark:text-violet-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Queue ({discoveryLanguage})
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Catalogue List / Grid View */}
      <div className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg overflow-hidden">
        {viewMode === 'grid' ? (
          <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginated.map((song) => (
              <article
                key={song.songId}
                className="p-4 rounded-lg border border-slate-200 dark:border-[#1f2740] bg-slate-50/60 dark:bg-[#0b1022] hover:border-indigo-400 dark:hover:border-violet-500/60 transition-colors flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <SongArtwork song={song} size="md" />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onOpenSongDetails(song.songId)}
                      className="text-sm font-semibold text-slate-900 dark:text-white hover:text-indigo-700 dark:hover:text-violet-300 text-left line-clamp-2 cursor-pointer"
                    >
                      {song.songName}
                    </button>
                    <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                      {song.artist}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                      {song.language} · {song.category}
                      {song.releaseYear ? ` · ${song.releaseYear}` : ''}
                    </p>
                  </div>
                </div>
                <div className="pt-2.5 border-t border-slate-200 dark:border-[#1f2740] flex items-center justify-between gap-2 text-xs">
                  <span className="capitalize text-slate-600 dark:text-slate-400 truncate">
                    {song.verificationStatus.replace('_', ' ')} · {song.pitchProfile ? `${Math.round(song.pitchProfile.minHz)}–${Math.round(song.pitchProfile.maxHz)} Hz` : 'Unmeasured pitch'}
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditModal(song)}
                    className="font-medium text-indigo-700 dark:text-violet-300 hover:underline shrink-0 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#1f2740] text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Song</th>
                <th className="py-3 px-4">Language</th>
                <th className="py-3 px-4">Category &amp; Form</th>
                <th className="py-3 px-4">Events</th>
                <th className="py-3 px-4">Pitch</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1a213d] text-sm">
              {paginated.map((song) => (
                <tr key={song.songId} className="hover:bg-slate-50 dark:hover:bg-[#141c38]/70">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <SongArtwork song={song} size="sm" />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenSongDetails(song.songId)}
                          className="font-medium text-slate-900 dark:text-white hover:text-indigo-700 dark:hover:text-violet-300 text-left cursor-pointer"
                        >
                          {song.songName}
                        </button>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                          {song.artist}
                          {song.releaseYear ? ` · ${song.releaseYear}` : ''}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {song.language}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {song.category} · {song.songForm}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {song.eventSuitability.length}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {song.pitchProfile
                      ? `${Math.round(song.pitchProfile.minHz)}–${Math.round(song.pitchProfile.maxHz)} Hz`
                      : 'Unmeasured'}
                  </td>
                  <td className="py-3 px-4 text-xs capitalize text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {song.verificationStatus.replace('_', ' ')}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(song)}
                        className="text-xs font-medium text-indigo-700 dark:text-violet-300 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                      {isAdmin && isSignedIn && (
                        <button
                          type="button"
                          title="Delete song (Admin only)"
                          onClick={() => onDeleteSong(song.songId)}
                          className="text-red-600 dark:text-red-400 hover:opacity-80 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-[#1f2740] flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span>
            Showing <span className="font-mono">{paginated.length}</span> of{' '}
            <span className="font-mono">{filtered.length}</span> records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="font-mono tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Add / Edit Song Modal */}
      {showAddForm && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="max-w-2xl w-full bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingSong ? `Edit: ${editingSong.songName}` : 'Add Song to Catalogue'}
            </h3>
            <form onSubmit={handleFormSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Song Title *
                </label>
                <input
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Language *
                </label>
                <input
                  required
                  value={formLanguage}
                  onChange={(e) => setFormLanguage(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Artist / Singers *
                </label>
                <input
                  required
                  value={formArtist}
                  onChange={(e) => setFormArtist(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Composer
                </label>
                <input
                  value={formComposer}
                  onChange={(e) => setFormComposer(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Album / Movie
                </label>
                <input
                  value={formAlbum}
                  onChange={(e) => setFormAlbum(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Release Year
                </label>
                <input
                  type="number"
                  value={formYear}
                  onChange={(e) => setFormYear(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Category
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                >
                  <option>Film</option>
                  <option>Devotional</option>
                  <option>Folk</option>
                  <option>Classical</option>
                  <option>Patriotic</option>
                  <option>Traditional</option>
                  <option>Contemporary</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Singer Combination
                </label>
                <select
                  value={formCombo}
                  onChange={(e) => setFormCombo(e.target.value as SingerCombination)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                >
                  <option value="solo_male">Solo Male</option>
                  <option value="solo_female">Solo Female</option>
                  <option value="duet_mixed">Mixed Duet</option>
                  <option value="duet_male">Male Duet</option>
                  <option value="duet_female">Female Duet</option>
                  {editingSong?.singerCombination === 'group' && (
                    <option value="group" disabled>
                      Group (Existing Record Preserved)
                    </option>
                  )}
                  <option value="unknown">Unknown</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Difficulty
                </label>
                <select
                  value={formDifficulty}
                  onChange={(e) => setFormDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                >
                  <option value="beginner">Beginner</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                  <option value="virtuoso">Virtuoso</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Raga (leave blank if unknown)
                </label>
                <input
                  value={formRaga}
                  onChange={(e) => setFormRaga(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Duration (seconds)
                </label>
                <input
                  type="number"
                  min={1}
                  value={formDurationSec}
                  onChange={(e) => setFormDurationSec(e.target.value)}
                  placeholder="e.g. 245"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Measured Tempo (BPM)
                </label>
                <input
                  type="number"
                  min={30}
                  max={260}
                  value={formTempoBpm}
                  onChange={(e) => setFormTempoBpm(e.target.value)}
                  placeholder="Leave blank if unmeasured"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tala (leave blank if unknown)
                </label>
                <input
                  value={formTala}
                  onChange={(e) => setFormTala(e.target.value)}
                  placeholder="e.g. Adi, Rupaka, Teental"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Mood Tags (comma-separated)
                </label>
                <input
                  value={formMoods}
                  onChange={(e) => setFormMoods(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Occasion Tags (comma-separated)
                </label>
                <input
                  value={formOccasions}
                  onChange={(e) => setFormOccasions(e.target.value)}
                  placeholder="e.g. Wedding, Concert Opener"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Season Tags (comma-separated)
                </label>
                <input
                  value={formSeasons}
                  onChange={(e) => setFormSeasons(e.target.value)}
                  placeholder="e.g. Monsoon, Deepavali"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Song-Specific Image URL (https://)
                </label>
                <div className="flex gap-2">
                  <input
                    value={formImageUrl}
                    onChange={(e) => setFormImageUrl(e.target.value)}
                    placeholder="Leave blank if unavailable"
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  />
                  <button
                    type="button"
                    disabled={itunesLoading || !formName.trim()}
                    onClick={handleLookupItunes}
                    className="px-2.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {itunesLoading ? 'Searching...' : 'Find Artwork (iTunes)'}
                  </button>
                </div>
                {itunesNote && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{itunesNote}</p>
                )}
                {itunesResults.length > 0 && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto border border-slate-200 dark:border-[#1f2740] rounded-md divide-y divide-slate-100 dark:divide-[#1f2740]">
                    {itunesResults.slice(0, 4).map((cand, idx) => (
                      <div
                        key={`${cand.trackId ?? idx}`}
                        className="p-2 flex items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-[#0b0f1e]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {cand.imageUrl && (
                            <img
                              src={cand.imageUrl}
                              alt=""
                              className="w-8 h-8 rounded object-cover shrink-0 border border-slate-200 dark:border-[#2a3454]"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium truncate text-slate-800 dark:text-slate-200">
                              {cand.songName}
                            </p>
                            <p className="text-xs truncate text-slate-500">
                              {cand.artist}
                              {cand.albumOrMovie ? ` · ${cand.albumOrMovie}` : ''}
                            </p>
                          </div>
                        </div>
                        {cand.imageUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormImageUrl(cand.imageUrl ?? '');
                              setFormImageSource(cand.imageSource ?? 'Apple iTunes Search API');
                              setItunesResults([]);
                              setItunesNote(`Applied artwork from ${cand.imageSource ?? 'iTunes'}.`);
                            }}
                            className="px-2 py-1 rounded bg-indigo-600 text-white text-xs font-medium shrink-0 cursor-pointer"
                          >
                            Use Art
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Direct YouTube Recording URL
                </label>
                <div className="flex gap-2">
                  <input
                    value={formYoutubeUrl}
                    onChange={(e) => {
                      setFormYoutubeUrl(e.target.value);
                      setFormYoutubeStatus('unverified');
                      setYtVerifyOk(false);
                      setYtVerifyNote(null);
                      setYtVerifiedThumb(null);
                    }}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  />
                  <button
                    type="button"
                    disabled={ytVerifying || !formYoutubeUrl.trim()}
                    onClick={handleVerifyYouTubeUrl}
                    className="px-2.5 py-2.5 text-sm font-medium border border-indigo-500 text-indigo-700 dark:text-violet-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {ytVerifying ? 'Checking...' : 'Verify YouTube URL'}
                  </button>
                </div>
                {formYoutubeUrl.trim() && youtubeCheck.kind !== 'direct_recording' && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {youtubeCheck.note}
                  </p>
                )}
                {ytVerifyNote && (
                  <p
                    className={`mt-1 text-xs ${
                      ytVerifyOk
                        ? 'text-indigo-700 dark:text-violet-300'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {ytVerifyNote}
                  </p>
                )}
                {ytVerifiedThumb && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormImageUrl(ytVerifiedThumb);
                      setFormImageSource('YouTube oEmbed thumbnail');
                    }}
                    className="mt-1.5 text-xs font-medium text-indigo-700 dark:text-violet-300 hover:underline cursor-pointer"
                  >
                    Use verified YouTube thumbnail as song image
                  </button>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  YouTube Source / Channel
                </label>
                <input
                  value={formYoutubeSource}
                  onChange={(e) => setFormYoutubeSource(e.target.value)}
                  placeholder="Official label / artist channel"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Source Attribution *
                </label>
                <input
                  required
                  value={formSource}
                  onChange={(e) => setFormSource(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
                >
                  Save Song Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
