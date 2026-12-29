import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  History,
  Plus,
  Search,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  findDuplicateSong,
  parseCsvCandidatesWithReport,
} from '../engine/datasetQuality';
import { classifyYouTubeUrl, PITCH_CLASSES } from '../engine/dataValidation';
import { extractDynamicFilterOptions } from '../engine/recommendationEngine';
import {
  ENRICHMENT_AUDIT_ENTRIES,
  ENRICHMENT_AUDIT_SUMMARY,
} from '../data/enrichmentAudit';
import {
  BulkSongAudioPanel,
  PitchDistributionStrip,
} from '../components/BulkSongAudioPanel';
import type {
  CorrectionHistoryEntry,
  DatasetCompletenessReport,
  DifficultyLevel,
  EventCategory,
  FeedbackRecord,
  ParseIssue,
  SingerCombination,
  SongCandidateRecord,
  SongMaster,
  VerificationStatus,
} from '../types/pitchmatch';

interface AdminReviewPageProps {
  songs: SongMaster[];
  events: EventCategory[];
  completeness: DatasetCompletenessReport;
  candidates: SongCandidateRecord[];
  feedbackList: FeedbackRecord[];
  correctionHistory: CorrectionHistoryEntry[];
  parseErrors?: ParseIssue[];
  catalogMeta?: {
    migratedCount: number;
    totalDocs: number;
    hasMore: boolean;
  };
  isAdmin: boolean;
  onReviewCandidate: (
    candidate: SongCandidateRecord,
    decision: 'approved' | 'rejected',
    note: string
  ) => Promise<void>;
  onReviewFeedback: (
    feedback: FeedbackRecord,
    decision: 'approved' | 'rejected',
    note: string,
    patch?: {
      field: 'difficulty' | 'singerCombination' | 'moodTags' | 'audienceTags' | 'raga';
      value: string;
    }
  ) => Promise<void>;
  onSaveCustomEvent: (eventCat: EventCategory) => Promise<void>;
  onVerifyEventAssociation: (
    songId: string,
    eventId: string,
    subEventId: string | null,
    evidenceSource: string
  ) => Promise<void>;
  onUpdateEventAssociation?: (payload: {
    songId: string;
    originalEventId: string;
    originalSubEventId: string | null;
    decision: 'verified' | 'rejected' | 'updated';
    nextEventId: string;
    nextSubEventId: string | null;
    evidenceSource: string;
    reviewNote: string;
  }) => Promise<void>;
  onReviewSongPitchProfile?: (
    songId: string,
    decision: 'verified' | 'rejected',
    note: string,
    overrideTonicSa?: string
  ) => Promise<void>;
  onApplySongAudioAnalysis?: (
    songId: string,
    pitchProfile: NonNullable<SongMaster['pitchProfile']>,
    options?: { overwriteVerified?: boolean }
  ) => Promise<void>;
  onUpdateSongStatus?: (songId: string, status: VerificationStatus) => Promise<void>;
  onSaveSong?: (song: SongMaster) => Promise<void>;
  onDeleteSong?: (songId: string) => Promise<void>;
  onBatchSubmitCandidates?: (
    batch: Array<Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
}

export function AdminReviewPage({
  songs,
  events,
  completeness,
  candidates,
  feedbackList,
  correctionHistory,
  parseErrors = [],
  catalogMeta,
  isAdmin,
  onReviewCandidate,
  onReviewFeedback,
  onSaveCustomEvent,
  onVerifyEventAssociation,
  onUpdateEventAssociation,
  onReviewSongPitchProfile,
  onApplySongAudioAnalysis,
  onUpdateSongStatus,
  onSaveSong,
  onDeleteSong,
  onBatchSubmitCandidates,
}: AdminReviewPageProps) {
  const [reviewerNotes, setReviewerNotes] = useState<Record<string, string>>({});
  const [patchField, setPatchField] = useState<Record<string, string>>({});
  const [patchValue, setPatchValue] = useState<Record<string, string>>({});
  const [evidenceInputs, setEvidenceInputs] = useState<Record<string, string>>({});
  const [assocEventOverrides, setAssocEventOverrides] = useState<Record<string, string>>({});
  const [assocSubOverrides, setAssocSubOverrides] = useState<Record<string, string>>({});
  const [assocNotes, setAssocNotes] = useState<Record<string, string>>({});
  const [pitchTonicOverrides, setPitchTonicOverrides] = useState<Record<string, string>>({});
  const [adminNotice, setAdminNotice] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<
    'all' | 'artwork_missing' | 'youtube_missing' | 'bpm_unmeasured' | 'itunes_failed'
  >('all');

  // Pagination & Missing-Metadata Workbench
  const [songPage, setSongPage] = useState(1);
  const [songSearch, setSongSearch] = useState('');
  const [missingFilter, setMissingFilter] = useState<
    'all' | 'priority_100' | 'composer' | 'artwork' | 'youtube' | 'pitch' | 'unverified'
  >('all');
  const [eventAssocPage, setEventAssocPage] = useState(1);
  const eventAssocPageSize = 25;
  const songPageSize = 15;

  // Inline missing metadata / media verification modal state
  const [editingSong, setEditingSong] = useState<SongMaster | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editLanguage, setEditLanguage] = useState('');
  const [editDurationSec, setEditDurationSec] = useState('');
  const [editComposer, setEditComposer] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editYear, setEditYear] = useState('');
  const [editYoutube, setEditYoutube] = useState('');
  const [editYoutubeStatus, setEditYoutubeStatus] = useState<VerificationStatus>('unverified');
  const [ytSearchResults, setYtSearchResults] = useState<
    Array<{ videoId: string; url: string; title: string; channelTitle: string }>
  >([]);
  const [ytManualTip, setYtManualTip] = useState<{ searchQuery: string; note: string } | null>(null);
  const [editImage, setEditImage] = useState('');
  const [editImageSource, setEditImageSource] = useState('');
  const [editCombo, setEditCombo] = useState<SingerCombination>('unknown');
  const [editDiff, setEditDiff] = useState<DifficultyLevel>('unknown');
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaNote, setMediaNote] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);

  // Custom event form
  const [newEventName, setNewEventName] = useState('');
  const [newEventDesc, setNewEventDesc] = useState('');
  const [newSubEventsText, setNewSubEventsText] = useState('');

  const pendingCandidates = candidates.filter((c) => c.status === 'pending');
  const pendingFeedback = feedbackList.filter((f) => f.reviewStatus === 'pending');
  const approvedFeedbackCount = feedbackList.filter((f) => f.reviewStatus === 'approved').length;
  const rejectedFeedbackCount = feedbackList.filter((f) => f.reviewStatus === 'rejected').length;

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!newEventName.trim()) return;
    const slug = newEventName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 48);
    const subNames = newSubEventsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const newCat: EventCategory = {
      eventId: `custom_${slug}_${Date.now().toString(36)}`,
      name: newEventName.trim(),
      description: newEventDesc.trim() || 'Custom event taxonomy category.',
      isCustom: true,
      subEvents: (subNames.length > 0 ? subNames : ['Main Stage']).map((name, idx) => ({
        subEventId: `${slug}_sub_${idx}`,
        name,
        description: 'Custom event subcategory.',
        typicalAudience: ['General Audience'],
        recommendedFormats: ['solo_male', 'solo_female', 'duet_mixed'],
      })),
    };

    await onSaveCustomEvent(newCat);
    setNewEventName('');
    setNewEventDesc('');
    setNewSubEventsText('');
    setAdminNotice(`Added custom event taxonomy "${newCat.name}".`);
  }

  const filterAudit = extractDynamicFilterOptions(songs);
  const directYoutubeCount = songs.filter((s) => Boolean(s.youtubeUrl?.trim())).length;
  const artworkCount = songs.filter((s) => Boolean(s.imageUrl?.trim())).length;
  const seenNorm = new Set<string>();
  let duplicateSongCount = 0;
  for (const s of songs) {
    const key = `${s.songName.trim().toLowerCase()}|${s.artist.trim().toLowerCase()}|${s.language.trim().toLowerCase()}`;
    if (seenNorm.has(key)) duplicateSongCount++;
    else seenNorm.add(key);
  }
  const pendingEventAssociations = songs.flatMap((song) =>
    song.eventSuitability
      .filter((es) => es.verificationStatus !== 'verified')
      .map((es) => ({ song, es }))
  );

  const songsWithPitchProfile = songs.filter((s) => Boolean(s.pitchProfile));
  const verifiedPitchProfilesCount = songsWithPitchProfile.filter(
    (s) => s.pitchProfile?.reviewStatus === 'verified'
  ).length;
  const rejectedPitchProfilesCount = songsWithPitchProfile.filter(
    (s) => s.pitchProfile?.reviewStatus === 'rejected'
  ).length;
  const pendingPitchProfiles = songsWithPitchProfile.filter(
    (s) => !s.pitchProfile?.reviewStatus || s.pitchProfile.reviewStatus === 'pending'
  );
  const unknownPitchProfilesCount = songs.length - songsWithPitchProfile.length;

  const duplicatePairs = useMemo(() => {
    const pairs: Array<{ primary: SongMaster; duplicate: SongMaster }> = [];
    for (let i = 0; i < songs.length; i++) {
      const rest = songs.slice(i + 1);
      const match = findDuplicateSong(
        { songName: songs[i].songName, artist: songs[i].artist, language: songs[i].language },
        rest
      );
      if (match) {
        pairs.push({ primary: songs[i], duplicate: match });
      }
    }
    return pairs;
  }, [songs]);

  const filteredSongsForAdmin = useMemo(() => {
    const q = songSearch.trim().toLowerCase();
    const baseList = missingFilter === 'priority_100' ? songs.slice(0, 100) : songs;
    return baseList.filter((s) => {
      if (missingFilter === 'composer' && s.composer) return false;
      if (missingFilter === 'artwork' && s.imageUrl) return false;
      if (missingFilter === 'youtube' && s.youtubeUrl && s.youtubeVerificationStatus === 'verified') return false;
      if (missingFilter === 'pitch' && s.pitchProfile) return false;
      if (missingFilter === 'unverified' && s.verificationStatus !== 'unverified') return false;
      if (!q) return true;
      return (
        s.songName.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.language.toLowerCase().includes(q)
      );
    });
  }, [songs, songSearch, missingFilter]);

  const totalSongPages = Math.max(1, Math.ceil(filteredSongsForAdmin.length / songPageSize));
  const safeSongPage = Math.min(songPage, totalSongPages);
  const pagedAdminSongs = filteredSongsForAdmin.slice(
    (safeSongPage - 1) * songPageSize,
    safeSongPage * songPageSize
  );

  const totalEventPages = Math.max(1, Math.ceil(pendingEventAssociations.length / eventAssocPageSize));
  const safeEventPage = Math.min(eventAssocPage, totalEventPages);
  const pagedEventAssocs = pendingEventAssociations.slice(
    (safeEventPage - 1) * eventAssocPageSize,
    safeEventPage * eventAssocPageSize
  );

  function openInlineEditor(s: SongMaster) {
    setEditingSong(s);
    setEditTitle(s.songName);
    setEditArtist(s.artist);
    setEditLanguage(s.language);
    setEditDurationSec(s.durationSec ? String(s.durationSec) : '');
    setEditComposer(s.composer ?? '');
    setEditAlbum(s.albumOrMovie ?? '');
    setEditYear(s.releaseYear ? String(s.releaseYear) : '');
    setEditYoutube(s.youtubeUrl ?? '');
    setEditYoutubeStatus(s.youtubeVerificationStatus ?? 'unverified');
    setYtSearchResults([]);
    setYtManualTip(null);
    setEditImage(s.imageUrl ?? '');
    setEditImageSource(s.imageSource ?? '');
    setEditCombo(s.singerCombination);
    setEditDiff(s.difficulty);
    setMediaNote(null);
  }

  async function handleSearchYouTubeForEdit() {
    if (!editingSong) return;
    setMediaBusy(true);
    setMediaNote(null);
    setYtSearchResults([]);
    setYtManualTip(null);
    try {
      const params = new URLSearchParams({
        q: editTitle.trim() || editingSong.songName,
        artist: editArtist.trim() || editingSong.artist,
        language: editLanguage.trim() || editingSong.language,
      });
      if (editAlbum.trim()) params.set('album', editAlbum.trim());
      const res = await fetch(`/api/external/youtube-search?${params.toString()}`);
      const data = (await res.json()) as {
        configured?: boolean;
        results?: Array<{ videoId: string; url: string; title: string; channelTitle: string }>;
        manualAssist?: { searchQuery: string; note: string };
        error?: string;
      };
      if (!res.ok) {
        setMediaNote(data.error || 'YouTube API search failed.');
        return;
      }
      if (!data.configured) {
        setYtManualTip({
          searchQuery: data.manualAssist?.searchQuery ?? `${editTitle} ${editArtist} official audio`,
          note:
            data.manualAssist?.note ??
            'YOUTUBE_API_KEY is not configured. Paste a direct watch URL and verify with oEmbed.',
        });
      } else if ((data.results ?? []).length === 0) {
        setMediaNote('YouTube Data API v3 returned 0 results for this query.');
      } else {
        setYtSearchResults(data.results ?? []);
        setMediaNote(`Found ${(data.results ?? []).length} recording(s) via YouTube Data API v3.`);
      }
    } catch (err) {
      setMediaNote(err instanceof Error ? err.message : 'Unable to reach YouTube discovery route.');
    } finally {
      setMediaBusy(false);
    }
  }

  async function handleVerifyEditYouTube() {
    const check = classifyYouTubeUrl(editYoutube);
    if (check.kind !== 'direct_recording' || !check.normalizedUrl) {
      setEditYoutubeStatus('unverified');
      setMediaNote(check.note);
      return;
    }
    setMediaBusy(true);
    setMediaNote(null);
    try {
      const res = await fetch(`/api/external/verify-youtube?url=${encodeURIComponent(check.normalizedUrl)}`);
      const data = (await res.json()) as { verified?: boolean; title?: string; error?: string; normalizedUrl?: string };
      if (!res.ok || !data.verified) {
        setEditYoutubeStatus('unverified');
        setMediaNote(data.error || 'YouTube oEmbed verification failed.');
      } else {
        setEditYoutube(data.normalizedUrl ?? check.normalizedUrl);
        setEditYoutubeStatus('verified');
        setMediaNote(`Verified direct YouTube recording: ${data.title ?? 'HTTP 200'}`);
      }
    } catch (err) {
      setMediaNote(err instanceof Error ? err.message : 'Unable to reach YouTube verification endpoint.');
    } finally {
      setMediaBusy(false);
    }
  }

  async function handleLookupEditArtwork() {
    if (!editingSong) return;
    setMediaBusy(true);
    setMediaNote(null);
    try {
      const params = new URLSearchParams({ q: editingSong.songName, artist: editingSong.artist });
      const res = await fetch(`/api/external/itunes?${params.toString()}`);
      const data = (await res.json()) as {
        candidates?: Array<{ imageUrl?: string | null; imageSource?: string | null; songName?: string }>;
        error?: string;
      };
      if (!res.ok) {
        setMediaNote(data.error || 'Artwork lookup failed.');
        return;
      }
      const match = (data.candidates ?? []).find((c) => Boolean(c.imageUrl));
      if (match?.imageUrl) {
        setEditImage(match.imageUrl);
        setEditImageSource(match.imageSource ?? 'Apple iTunes Search API');
        setMediaNote(`Applied artwork from ${match.imageSource ?? 'iTunes'} (${match.songName ?? ''}).`);
      } else {
        setMediaNote('No matching album artwork found on iTunes.');
      }
    } catch (err) {
      setMediaNote(err instanceof Error ? err.message : 'iTunes artwork lookup failed.');
    } finally {
      setMediaBusy(false);
    }
  }

  async function handleSaveInlineEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSong || !onSaveSong) return;
    const ytCheck = classifyYouTubeUrl(editYoutube);
    const parsedYear = editYear.trim() ? Number.parseInt(editYear.trim(), 10) : null;
    const parsedDuration = editDurationSec.trim() ? Number.parseInt(editDurationSec.trim(), 10) : null;
    await onSaveSong({
      ...editingSong,
      songName: editTitle.trim() || editingSong.songName,
      artist: editArtist.trim() || editingSong.artist,
      language: editLanguage.trim() || editingSong.language,
      durationSec: parsedDuration && Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null,
      composer: editComposer.trim() || null,
      albumOrMovie: editAlbum.trim() || null,
      releaseYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
      youtubeUrl: ytCheck.kind === 'direct_recording' ? ytCheck.normalizedUrl : null,
      youtubeVerificationStatus:
        ytCheck.kind === 'direct_recording' && editYoutubeStatus === 'verified'
          ? 'verified'
          : 'unverified',
      imageUrl: editImage.trim() || null,
      imageSource: editImageSource.trim() || null,
      singerCombination: editCombo,
      difficulty: editDiff,
      lastReviewedDate: new Date().toISOString().slice(0, 10),
    });
    setAdminNotice(`Updated metadata for "${editTitle.trim() || editingSong.songName}".`);
    setEditingSong(null);
  }

  async function handleAdminCsvImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !onBatchSubmitCandidates) return;
    setCsvImporting(true);
    try {
      const text = await file.text();
      const report = parseCsvCandidatesWithReport(text);
      const total = report.candidates.length;
      if (total === 0) {
        setAdminNotice(`CSV import found 0 valid rows (${report.errors.length} error(s)).`);
        return;
      }
      for (let offset = 0; offset < total; offset += 100) {
        const chunk = report.candidates.slice(offset, offset + 100);
        const batch: Array<Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>> = chunk.map((item, i) => {
          const dup = findDuplicateSong(
            { songName: item.songName || '', artist: item.artist || '', language: item.language || '' },
            songs
          );
          return {
            candidateId: `adm_csv_${Date.now().toString(36)}_${offset + i}`,
            submittedBy: 'admin',
            songName: item.songName || 'Untitled',
            artist: item.artist || 'Unknown',
            language: item.language || 'Unknown',
            sourceName: `Admin CSV (${file.name})`,
            sourceUrl: item.sourceLink || '',
            status: 'pending',
            reviewerNote: dup ? `Possible duplicate of ${dup.songName}` : '',
            duplicateMatchId: dup?.songId ?? null,
            proposedSong: { ...item, verificationStatus: 'unverified' },
          };
        });
        await onBatchSubmitCandidates(batch);
      }
      setAdminNotice(`Queued ${total} candidate row(s) from "${file.name}" for review (never auto-verified).`);
    } catch (err) {
      setAdminNotice(err instanceof Error ? err.message : 'Admin CSV import failed.');
    } finally {
      setCsvImporting(false);
      e.target.value = '';
    }
  }

  const filteredAuditEntries = ENRICHMENT_AUDIT_ENTRIES.filter((entry) => {
    if (auditFilter === 'artwork_missing') return !entry.imageUrl;
    if (auditFilter === 'youtube_missing') return entry.youtubeStatus !== 'verified';
    if (auditFilter === 'bpm_unmeasured') return entry.bpmStatus !== 'measured';
    if (auditFilter === 'itunes_failed') {
      return entry.itunesStatus === 'error' || entry.itunesStatus === 'rejected_low_match' || entry.itunesStatus === 'not_found';
    }
    return !entry.imageUrl || entry.youtubeStatus !== 'verified' || entry.bpmStatus !== 'measured';
  });

  return (
    <div className="space-y-6">
      {/* Header & Role Disclosure */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Admin Review, Dataset Audit & Feedback Governance
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Human-in-the-loop verification queues, dynamic filter coverage checks, and immutable metadata corrections. Personal likes/dislikes apply deterministic weights only—no automatic ML model retraining is claimed or run.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0">
            <ShieldCheck className="w-4 h-4 text-indigo-700 dark:text-violet-300" />
            <span>{isAdmin ? 'Admin Review Privileges Active' : 'Read-Only Inspector (Admin required to commit updates)'}</span>
          </div>
        </div>

        {adminNotice && (
          <p className="mt-4 text-xs text-indigo-700 dark:text-violet-300 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{adminNotice}</span>
          </p>
        )}

        {/* Governance & Queue Counters */}
        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Overall Dataset Completeness</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {completeness.overallCompletenessPct}%
            </p>
            <p className="text-slate-500 mt-0.5">{completeness.totalSongs} total songs</p>
          </div>
          <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Pending Song Candidates</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {pendingCandidates.length}
            </p>
            <p className="text-slate-500 mt-0.5">{candidates.length} total submissions</p>
          </div>
          <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Feedback Review Queue</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {pendingFeedback.length}
            </p>
            <p className="text-slate-500 mt-0.5">
              {approvedFeedbackCount} approved · {rejectedFeedbackCount} rejected
            </p>
          </div>
          <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Immutable Corrections Logged</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {correctionHistory.length}
            </p>
            <p className="text-slate-500 mt-0.5">
              {completeness.rejectedSongsCount} rejected · {completeness.unverifiedSongsCount} unverified
            </p>
          </div>
        </div>

        {(parseErrors.length > 0 || (catalogMeta && (catalogMeta.migratedCount > 0 || catalogMeta.hasMore))) && (
          <div className="mt-4 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-md text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
            <p className="font-semibold">
              Firestore Data Integrity & Migration Notice
            </p>
            {catalogMeta && catalogMeta.migratedCount > 0 && (
              <p>Migrated {catalogMeta.migratedCount} legacy schema record(s) in-memory to Schema v2.</p>
            )}
            {catalogMeta && catalogMeta.hasMore && (
              <p>Loaded {catalogMeta.totalDocs} records; additional Firestore documents exist beyond the safety page cap.</p>
            )}
            {parseErrors.length > 0 && (
              <ul className="list-disc list-inside max-h-24 overflow-y-auto">
                {parseErrors.map((issue, idx) => (
                  <li key={`${issue.docId}_${idx}`}>
                    [{issue.collection}] {issue.docId}: {issue.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Pending Candidate Review Queue */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          Candidate Song Approval Queue ({pendingCandidates.length} pending)
        </h2>

        {pendingCandidates.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
            No pending song candidates. Import CSV rows or MusicBrainz discoveries from the Song Catalogue page.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
            {pendingCandidates.map((cand) => {
              const dup = findDuplicateSong(
                { songName: cand.songName, artist: cand.artist, language: cand.language },
                songs
              );
              const note = reviewerNotes[cand.candidateId] ?? '';
              return (
                <div key={cand.candidateId} className="py-4 space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {cand.songName} — {cand.artist}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        Language: {cand.language} · Source: {cand.sourceName}
                      </p>
                    </div>
                    {dup && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Possible duplicate of "{dup.songName}"</span>
                      </span>
                    )}
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={note}
                        onChange={(e) =>
                          setReviewerNotes({ ...reviewerNotes, [cand.candidateId]: e.target.value })
                        }
                        placeholder="Reviewer note..."
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await onReviewCandidate(cand, 'approved', note);
                          setAdminNotice(`Approved candidate "${cand.songName}" into master catalogue.`);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-medium cursor-pointer"
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>Approve to Catalogue</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onReviewCandidate(cand, 'rejected', note);
                          setAdminNotice(`Rejected candidate "${cand.songName}".`);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md font-medium cursor-pointer"
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Feedback & Metadata Correction Review Queue */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          Human-Reviewed Feedback & Correction Queue ({feedbackList.length})
        </h2>

        {feedbackList.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
            No user feedback or correction reports submitted yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
            {feedbackList.map((fb) => {
              const targetSong = songs.find((s) => s.songId === fb.songId);
              const selectedPatchField = patchField[fb.feedbackId] ?? '';
              const selectedPatchVal = patchValue[fb.feedbackId] ?? '';
              const note = reviewerNotes[fb.feedbackId] ?? '';

              return (
                <div key={fb.feedbackId} className="py-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {fb.songName}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          ({fb.feedbackCategory.replace('_', ' ')} · Event: {fb.eventId})
                        </span>
                      </p>
                      <p className="text-slate-700 dark:text-slate-300 mt-1">{fb.explanation}</p>
                      {targetSong && (
                        <p className="text-slate-500 dark:text-slate-400 mt-1">
                          Current record: Difficulty {targetSong.difficulty} · Combo{' '}
                          {targetSong.singerCombination.replace('_', ' ')} · Raga{' '}
                          {targetSong.raga ?? 'Not established'}
                        </p>
                      )}
                    </div>
                    <span className="font-semibold capitalize text-slate-700 dark:text-slate-200">
                      {fb.reviewStatus}
                    </span>
                  </div>

                  {isAdmin && fb.reviewStatus === 'pending' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={selectedPatchField}
                        onChange={(e) =>
                          setPatchField({ ...patchField, [fb.feedbackId]: e.target.value })
                        }
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      >
                        <option value="">Optional: Apply Verified Field Patch...</option>
                        <option value="difficulty">Difficulty</option>
                        <option value="singerCombination">Singer Combination</option>
                        <option value="raga">Raga</option>
                        <option value="moodTags">Add Mood Tag</option>
                        <option value="audienceTags">Add Audience Tag</option>
                      </select>

                      {selectedPatchField === 'difficulty' && (
                        <select
                          value={selectedPatchVal}
                          onChange={(e) =>
                            setPatchValue({ ...patchValue, [fb.feedbackId]: e.target.value })
                          }
                          className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                        >
                          <option value="">Choose difficulty...</option>
                          {(['beginner', 'intermediate', 'advanced', 'virtuoso'] as DifficultyLevel[]).map(
                            (d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            )
                          )}
                        </select>
                      )}

                      {selectedPatchField === 'singerCombination' && (
                        <select
                          value={selectedPatchVal}
                          onChange={(e) =>
                            setPatchValue({ ...patchValue, [fb.feedbackId]: e.target.value })
                          }
                          className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                        >
                          <option value="">Choose combination...</option>
                          {(
                            [
                              'solo_male',
                              'solo_female',
                              'duet_mixed',
                              'duet_male',
                              'duet_female',
                            ] as SingerCombination[]
                          ).map((c) => (
                            <option key={c} value={c}>
                              {c.replace('_', ' ')}
                            </option>
                          ))}
                        </select>
                      )}

                      {(selectedPatchField === 'raga' ||
                        selectedPatchField === 'moodTags' ||
                        selectedPatchField === 'audienceTags') && (
                        <input
                          value={selectedPatchVal}
                          onChange={(e) =>
                            setPatchValue({ ...patchValue, [fb.feedbackId]: e.target.value })
                          }
                          placeholder="New verified value..."
                          className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                        />
                      )}

                      <input
                        value={note}
                        onChange={(e) =>
                          setReviewerNotes({ ...reviewerNotes, [fb.feedbackId]: e.target.value })
                        }
                        placeholder="Reviewer audit note..."
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      />

                      <button
                        type="button"
                        onClick={async () => {
                          const patch =
                            selectedPatchField && selectedPatchVal.trim()
                              ? {
                                  field: selectedPatchField as
                                    | 'difficulty'
                                    | 'singerCombination'
                                    | 'moodTags'
                                    | 'audienceTags'
                                    | 'raga',
                                  value: selectedPatchVal.trim(),
                                }
                              : undefined;
                          await onReviewFeedback(fb, 'approved', note, patch);
                          setAdminNotice(`Approved feedback for "${fb.songName}".`);
                        }}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-medium cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onReviewFeedback(fb, 'rejected', note);
                          setAdminNotice(`Rejected feedback for "${fb.songName}".`);
                        }}
                        className="px-3 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md font-medium cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Computed Dataset Completeness Table */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Dataset Field Completeness & Verification Audit
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Computed dynamically from active {completeness.totalSongs} records—never estimated
            </p>
          </div>
          <span className="font-mono tabular-nums text-xs font-semibold text-indigo-700 dark:text-violet-300">
            Overall: {completeness.overallCompletenessPct}%
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#1f2740] text-slate-500 dark:text-slate-400">
                <th className="py-3 pr-4 font-medium">Schema Field</th>
                <th className="py-2 px-2 font-medium text-right">Populated</th>
                <th className="py-2 px-2 font-medium text-right">Missing</th>
                <th className="py-2 px-2 font-medium text-right">Completeness</th>
                <th className="py-2 px-2 font-medium text-right">Verified</th>
                <th className="py-2 px-2 font-medium text-right">Partial</th>
                <th className="py-2 pl-2 font-medium text-right">Source Cov.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1f2740]/80 font-mono tabular-nums">
              {completeness.rows.map((row) => (
                <tr key={row.field}>
                  <td className="py-3 pr-4 font-sans font-medium text-slate-800 dark:text-slate-200">
                    {row.label}
                  </td>
                  <td className="py-2 px-2 text-right text-slate-700 dark:text-slate-300">
                    {row.populatedCount}/{row.totalCount}
                  </td>
                  <td className="py-2 px-2 text-right text-slate-500 dark:text-slate-400">
                    {row.missingCount}
                  </td>
                  <td className="py-2 px-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                    {row.completenessPct}%
                  </td>
                  <td className="py-2 px-2 text-right text-indigo-700 dark:text-violet-300">
                    {row.verifiedCount}
                  </td>
                  <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-400">
                    {row.partiallyVerifiedCount}
                  </td>
                  <td className="py-2 pl-2 text-right text-slate-600 dark:text-slate-400">
                    {row.sourceCoveragePct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Field Origin Provenance & Active Filter Population Verification */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-[#1f2740] text-xs space-y-3">
          <div>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
              Provenance Breakdown (Across Active Records)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-600 dark:text-slate-400">
              <div>Measured: <strong className="font-mono text-indigo-700 dark:text-violet-300">{completeness.originBreakdown.measured}</strong></div>
              <div>Sourced: <strong className="font-mono text-slate-900 dark:text-slate-100">{completeness.originBreakdown.sourced}</strong></div>
              <div>Estimated: <strong className="font-mono text-amber-700 dark:text-amber-400">{completeness.originBreakdown.estimated}</strong></div>
              <div>Unknown: <strong className="font-mono text-slate-700 dark:text-slate-300">{completeness.originBreakdown.unknown}</strong></div>
            </div>
          </div>

          <div>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
              Active Filter Population Check (Confirmed Non-Empty Filters)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-slate-600 dark:text-slate-400">
              <div>Languages: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.languages.length}</strong></div>
              <div>Categories: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.categories.length}</strong></div>
              <div>Genres: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.genres.length}</strong></div>
              <div>Combos (User): <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.singerCombinations.length}</strong></div>
              <div>Ragas: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.ragas.length}</strong></div>
              <div>Talas: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.talas.length}</strong></div>
              <div>Occasions: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.occasions.length}</strong></div>
              <div>With Tempo: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.counts.tempoPopulated}</strong></div>
              <div>With Duration: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.counts.durationPopulated}</strong></div>
              <div>Pitch Measured: <strong className="font-mono text-slate-900 dark:text-slate-100">{filterAudit.counts.pitchMeasured}</strong></div>
              <div>Direct YouTube: <strong className="font-mono text-slate-900 dark:text-slate-100">{directYoutubeCount}</strong></div>
              <div>Duplicates: <strong className="font-mono text-slate-900 dark:text-slate-100">{duplicateSongCount}</strong></div>
              <div>Pending Event Assoc.: <strong className="font-mono text-slate-900 dark:text-slate-100">{pendingEventAssociations.length}</strong></div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-[#1f2740] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Missing Metadata Editor, Status Controls &amp; Bulk CSV Import ({filteredSongsForAdmin.length} shown)
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin && onBatchSubmitCandidates && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-2 text-sm font-medium border border-indigo-500 text-indigo-700 dark:text-violet-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 rounded-md cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{csvImporting ? 'Importing...' : 'Bulk Import CSV'}</span>
                    <input type="file" accept=".csv,text/csv" onChange={handleAdminCsvImport} className="hidden" />
                  </label>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={songSearch}
                  onChange={(e) => { setSongSearch(e.target.value); setSongPage(1); }}
                  placeholder="Filter songs by title, artist, or language..."
                  className="w-full pl-8 pr-2.5 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                />
              </div>
              <select
                value={missingFilter}
                aria-label="Filter songs by missing field"
                onChange={(e) => { setMissingFilter(e.target.value as typeof missingFilter); setSongPage(1); }}
                className="px-2.5 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              >
                <option value="all">All Songs ({songs.length})</option>
                <option value="priority_100">Priority Batch (First 100: Seed 64 + 36)</option>
                <option value="composer">Missing Composer</option>
                <option value="artwork">Missing Artwork</option>
                <option value="youtube">Unverified / Missing YouTube</option>
                <option value="pitch">Unmeasured Pitch Profile</option>
                <option value="unverified">Unverified Records</option>
              </select>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
              {pagedAdminSongs.map((s) => (
                <div key={s.songId} className="py-2 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-slate-800 dark:text-slate-200 font-medium">
                      {s.songName} <span className="font-normal text-slate-500">({s.language})</span>
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {s.composer ? `Composer: ${s.composer}` : 'Composer: missing'} ·{' '}
                      {s.imageUrl ? 'Art: ok' : 'Art: missing'} ·{' '}
                      {s.youtubeUrl && s.youtubeVerificationStatus === 'verified' ? 'YT: verified' : 'YT: missing'} ·{' '}
                      {s.pitchProfile ? 'Pitch: measured' : 'Pitch: unmeasured'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isAdmin && onSaveSong && (
                      <button
                        type="button"
                        onClick={() => openInlineEditor(s)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] rounded cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    )}
                    {isAdmin && onUpdateSongStatus && (
                      <select
                        aria-label={`Verification status for ${s.songName}`}
                        value={s.verificationStatus}
                        onChange={async (e) => {
                          const next = e.target.value as VerificationStatus;
                          await onUpdateSongStatus(s.songId, next);
                          setAdminNotice(`Updated "${s.songName}" status to ${next.replace('_', ' ')}.`);
                        }}
                        className="px-2 py-1 text-xs bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded"
                      >
                        <option value="verified">Verified</option>
                        <option value="partially_verified">Partially Verified</option>
                        <option value="unverified">Unverified</option>
                        <option value="rejected">Rejected</option>
                      </select>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {totalSongPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 pt-2">
                <span>
                  Page {safeSongPage} of {totalSongPages} ({filteredSongsForAdmin.length} records)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={safeSongPage <= 1}
                    onClick={() => setSongPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={safeSongPage >= totalSongPages}
                    onClick={() => setSongPage((p) => Math.min(totalSongPages, p + 1))}
                    className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {/* Duplicate Management Panel */}
            <div className="pt-3 border-t border-slate-100 dark:border-[#1f2740]">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Duplicate Management ({duplicatePairs.length} candidate duplicate pair{duplicatePairs.length === 1 ? '' : 's'})
              </p>
              {duplicatePairs.length === 0 ? (
                <p className="text-xs text-indigo-700 dark:text-violet-300 mt-1">
                  0 duplicate pairs detected across all {songs.length} catalogue records.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-slate-100 dark:divide-[#1f2740] text-xs">
                  {duplicatePairs.slice(0, 10).map((pair) => (
                    <div key={`${pair.primary.songId}_${pair.duplicate.songId}`} className="py-2 flex items-center justify-between gap-3">
                      <span className="truncate">
                        <strong>{pair.primary.songName}</strong> ({pair.primary.artist}) ↔ <strong>{pair.duplicate.songName}</strong> ({pair.duplicate.artist})
                      </span>
                      {isAdmin && onDeleteSong && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteSong(pair.duplicate.songId);
                            setAdminNotice(`Removed duplicate record "${pair.duplicate.songName}".`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-red-700 dark:text-red-400 border border-red-300 dark:border-red-800 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {editingSong && (
            <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto">
              <form
                onSubmit={handleSaveInlineEdit}
                className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#242e4d] rounded-lg max-w-2xl w-full p-6 space-y-3.5 text-xs my-auto"
              >
                <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-[#1f2740]">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Edit Metadata &amp; Verification: {editingSong.songName}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Attribution: {editingSong.sourceAttribution} · Status: {editingSong.verificationStatus.replace('_', ' ')}
                    </p>
                  </div>
                  <button type="button" onClick={() => setEditingSong(null)} className="text-slate-500 hover:text-slate-200 cursor-pointer">
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Title</label>
                    <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Singer / Lead Artist</label>
                    <input value={editArtist} onChange={(e) => setEditArtist(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Language</label>
                    <input value={editLanguage} onChange={(e) => setEditLanguage(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Duration (sec)</label>
                    <input type="number" min="1" value={editDurationSec} onChange={(e) => setEditDurationSec(e.target.value)} placeholder="e.g. 245" className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Composer</label>
                    <input value={editComposer} onChange={(e) => setEditComposer(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Album / Movie</label>
                    <input value={editAlbum} onChange={(e) => setEditAlbum(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Release Year</label>
                    <input type="number" value={editYear} onChange={(e) => setEditYear(e.target.value)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Singer Combination</label>
                    <select value={editCombo} onChange={(e) => setEditCombo(e.target.value as SingerCombination)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded">
                      <option value="unknown">Unknown</option>
                      <option value="solo_male">Solo Male</option>
                      <option value="solo_female">Solo Female</option>
                      <option value="duet_mixed">Mixed Duet</option>
                      <option value="duet_male">Male Duet</option>
                      <option value="duet_female">Female Duet</option>
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-600 dark:text-slate-400">Difficulty</label>
                    <select value={editDiff} onChange={(e) => setEditDiff(e.target.value as DifficultyLevel)} className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded">
                      <option value="unknown">Unknown</option>
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                      <option value="virtuoso">Virtuoso</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-[#1f2740]">
                  <label className="block text-slate-600 dark:text-slate-400">
                    Direct YouTube Recording URL ({editYoutubeStatus === 'verified' ? 'Verified via oEmbed' : 'Unverified'})
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={editYoutube}
                      onChange={(e) => { setEditYoutube(e.target.value); setEditYoutubeStatus('unverified'); }}
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded"
                    />
                    <button
                      type="button"
                      disabled={mediaBusy}
                      onClick={handleSearchYouTubeForEdit}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] rounded cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      Search YouTube API
                    </button>
                    <button
                      type="button"
                      disabled={mediaBusy || !editYoutube.trim()}
                      onClick={handleVerifyEditYouTube}
                      className="px-2.5 py-1.5 border border-indigo-500 text-indigo-700 dark:text-violet-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      Verify YT (oEmbed)
                    </button>
                  </div>
                  {ytManualTip && (
                    <div className="p-2.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#242e4d] rounded text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <p>{ytManualTip.note}</p>
                      <p className="font-mono text-indigo-700 dark:text-indigo-300">
                        Suggested search: {ytManualTip.searchQuery}
                      </p>
                    </div>
                  )}
                  {ytSearchResults.length > 0 && (
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 dark:divide-[#1f2740] border border-slate-200 dark:border-[#242e4d] rounded">
                      {ytSearchResults.map((yt) => (
                        <div key={yt.videoId} className="p-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{yt.title}</p>
                            <p className="text-xs text-slate-500 truncate">{yt.channelTitle}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditYoutube(yt.url);
                              setEditYoutubeStatus('unverified');
                              setMediaNote('Selected watch URL — click Verify YT (oEmbed) to confirm HTTP 200.');
                            }}
                            className="px-2 py-1 border border-indigo-500 text-indigo-700 dark:text-violet-300 rounded shrink-0 cursor-pointer"
                          >
                            Use Link
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block mb-1 text-slate-600 dark:text-slate-400">Artwork URL (https://)</label>
                  <div className="flex gap-2">
                    <input
                      value={editImage}
                      onChange={(e) => setEditImage(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded"
                    />
                    <button
                      type="button"
                      disabled={mediaBusy}
                      onClick={handleLookupEditArtwork}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] rounded cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      Find Art (iTunes)
                    </button>
                  </div>
                </div>
                {mediaNote && <p className="text-indigo-700 dark:text-violet-300">{mediaNote}</p>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setEditingSong(null)} className="px-3 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white rounded font-medium cursor-pointer">
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </section>

      {/* Enrichment Lookup Audit: Missing & Failed External Lookups */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              External Enrichment Lookup Audit (Missing &amp; Failed Lookups)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Seed audit timestamp: {ENRICHMENT_AUDIT_SUMMARY.auditedAt.slice(0, 10)} · Zero invented metadata; polyphonic studio mixes are rejected for pitch profiling (0/{ENRICHMENT_AUDIT_SUMMARY.totalSongs} solo-vocal pitch measured).
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            Showing {filteredAuditEntries.length} of {ENRICHMENT_AUDIT_ENTRIES.length}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Verified Artwork</p>
            <p className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {artworkCount}/{songs.length}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {ENRICHMENT_AUDIT_SUMMARY.artworkFromItunes} iTunes · {ENRICHMENT_AUDIT_SUMMARY.artworkFromYouTube} YouTube oEmbed
            </p>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Verified Direct YouTube</p>
            <p className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {directYoutubeCount}/{songs.length}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Wikidata P1651 + oEmbed HTTP 200
            </p>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">Measured BPM (Preview Audio)</p>
            <p className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {filterAudit.counts.tempoPopulated}/{songs.length}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {ENRICHMENT_AUDIT_SUMMARY.bpmLowConfidence} low conf (&lt;0.45) · {ENRICHMENT_AUDIT_SUMMARY.bpmRateLimitedOrSkipped} skipped
            </p>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
            <p className="text-slate-500 dark:text-slate-400">iTunes Lookup Failures</p>
            <p className="mt-1 font-mono font-semibold text-amber-700 dark:text-amber-400">
              {ENRICHMENT_AUDIT_SUMMARY.itunesRejectedLowMatch + ENRICHMENT_AUDIT_SUMMARY.itunesRateLimitedOrError + ENRICHMENT_AUDIT_SUMMARY.itunesNotFound}/{ENRICHMENT_AUDIT_SUMMARY.totalSongs}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {ENRICHMENT_AUDIT_SUMMARY.itunesRateLimitedOrError} HTTP 403 · {ENRICHMENT_AUDIT_SUMMARY.itunesRejectedLowMatch} rejected · {ENRICHMENT_AUDIT_SUMMARY.itunesNotFound} not found
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          {(
            [
              ['all', 'All Missing / Incomplete'],
              ['artwork_missing', `Artwork Missing (${ENRICHMENT_AUDIT_SUMMARY.artworkMissing})`],
              ['youtube_missing', `YouTube Missing (${ENRICHMENT_AUDIT_SUMMARY.youtubeMissing})`],
              ['bpm_unmeasured', `BPM Unmeasured (${ENRICHMENT_AUDIT_SUMMARY.totalSongs - ENRICHMENT_AUDIT_SUMMARY.bpmMeasured})`],
              ['itunes_failed', 'iTunes Rejected / HTTP 403'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setAuditFilter(id)}
              className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                auditFilter === id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-50 dark:bg-[#0b0f1e] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#2a3454]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1f2740]/80 text-xs">
          {filteredAuditEntries.map((entry) => (
            <div key={entry.songId} className="py-2.5 space-y-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {entry.songName}{' '}
                  <span className="font-normal text-slate-500">({entry.language})</span>
                </span>
                <span className="font-mono text-xs text-slate-500">
                  Art: {entry.imageUrl ? 'ok' : 'missing'} · YT: {entry.youtubeStatus} · BPM: {entry.bpmStatus}
                </span>
              </div>
              {entry.itunesStatus !== 'matched' && (
                <p className="text-amber-800 dark:text-amber-300">
                  iTunes [{entry.itunesStatus}]: {entry.itunesNote}
                </p>
              )}
              {entry.bpmStatus !== 'measured' && (
                <p className="text-slate-500 dark:text-slate-400">
                  BPM: {entry.bpmNote}
                </p>
              )}
              {entry.youtubeStatus !== 'verified' && (
                <p className="text-slate-500 dark:text-slate-400">
                  YouTube: {entry.youtubeNote}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Pending Event Association Verification Queue */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          Song–Event Association Verification Queue ({pendingEventAssociations.length} pending human review)
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
          Unsupported stage suitability claims remain marked Pending Verification until an administrator attributes an explicit evidence source.
          {pendingEventAssociations.length > eventAssocPageSize && (
            <span className="ml-1 font-medium text-amber-700 dark:text-amber-400">
              Showing {(safeEventPage - 1) * eventAssocPageSize + 1}–{Math.min(safeEventPage * eventAssocPageSize, pendingEventAssociations.length)} of {pendingEventAssociations.length} pending associations.
            </span>
          )}
        </p>

        <div className="mt-3 divide-y divide-slate-100 dark:divide-[#1f2740] max-h-[420px] overflow-y-auto text-xs">
          {pagedEventAssocs.map(({ song, es }) => {
            const key = `${song.songId}__${es.eventId}__${es.subEventId ?? ''}`;
            const nextEventId = assocEventOverrides[key] ?? es.eventId;
            const targetEvent = events.find((ev) => ev.eventId === nextEventId);
            const nextSubEventId =
              assocSubOverrides[key] !== undefined ? assocSubOverrides[key] : (es.subEventId ?? '');
            return (
              <div key={key} className="py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {song.songName} — {es.eventId}{es.subEventId ? ` / ${es.subEventId}` : ''} ({es.suitability.replace('_', ' ')})
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Status: <span className="capitalize">{es.verificationStatus.replace('_', ' ')}</span> · Evidence: {es.evidenceSource}
                    </p>
                  </div>
                </div>
                {isAdmin && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <select
                        aria-label={`Change event for ${song.songName}`}
                        value={nextEventId}
                        onChange={(e) => {
                          setAssocEventOverrides({ ...assocEventOverrides, [key]: e.target.value });
                          setAssocSubOverrides({ ...assocSubOverrides, [key]: '' });
                        }}
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      >
                        {events.map((ev) => (
                          <option key={ev.eventId} value={ev.eventId}>{ev.name}</option>
                        ))}
                      </select>
                      <select
                        aria-label={`Change sub-event for ${song.songName}`}
                        value={nextSubEventId}
                        onChange={(e) => setAssocSubOverrides({ ...assocSubOverrides, [key]: e.target.value })}
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      >
                        <option value="">General Event Fit</option>
                        {(targetEvent?.subEvents ?? []).map((sub) => (
                          <option key={sub.subEventId} value={sub.subEventId}>{sub.name}</option>
                        ))}
                      </select>
                      <input
                        value={evidenceInputs[key] ?? ''}
                        onChange={(e) => setEvidenceInputs({ ...evidenceInputs, [key]: e.target.value })}
                        placeholder="Evidence / citation source..."
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      />
                      <input
                        value={assocNotes[key] ?? ''}
                        onChange={(e) => setAssocNotes({ ...assocNotes, [key]: e.target.value })}
                        placeholder="Optional review note..."
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!evidenceInputs[key]?.trim()}
                        onClick={async () => {
                          if (onUpdateEventAssociation) {
                            await onUpdateEventAssociation({
                              songId: song.songId,
                              originalEventId: es.eventId,
                              originalSubEventId: es.subEventId,
                              decision: 'verified',
                              nextEventId,
                              nextSubEventId: nextSubEventId || null,
                              evidenceSource: evidenceInputs[key].trim(),
                              reviewNote: assocNotes[key] ?? '',
                            });
                          } else {
                            await onVerifyEventAssociation(
                              song.songId,
                              es.eventId,
                              es.subEventId,
                              evidenceInputs[key].trim()
                            );
                          }
                          setAdminNotice(`Confirmed event association for "${song.songName}".`);
                        }}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-40 text-white rounded-md font-medium cursor-pointer"
                      >
                        Confirm &amp; Verify
                      </button>
                      {onUpdateEventAssociation && (nextEventId !== es.eventId || (nextSubEventId || null) !== es.subEventId) && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onUpdateEventAssociation({
                              songId: song.songId,
                              originalEventId: es.eventId,
                              originalSubEventId: es.subEventId,
                              decision: 'updated',
                              nextEventId,
                              nextSubEventId: nextSubEventId || null,
                              evidenceSource: evidenceInputs[key]?.trim() || es.evidenceSource,
                              reviewNote: assocNotes[key] ?? '',
                            });
                            setAdminNotice(`Reassigned event association for "${song.songName}" (remains pending full verification).`);
                          }}
                          className="px-3 py-1.5 border border-indigo-400 dark:border-violet-500/70 text-indigo-700 dark:text-violet-300 rounded-md font-medium cursor-pointer"
                        >
                          Save Reassignment
                        </button>
                      )}
                      {onUpdateEventAssociation && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onUpdateEventAssociation({
                              songId: song.songId,
                              originalEventId: es.eventId,
                              originalSubEventId: es.subEventId,
                              decision: 'rejected',
                              nextEventId: es.eventId,
                              nextSubEventId: es.subEventId,
                              evidenceSource: evidenceInputs[key]?.trim() || es.evidenceSource,
                              reviewNote: assocNotes[key] ?? 'Rejected during admin review.',
                            });
                            setAdminNotice(`Rejected event association for "${song.songName}".`);
                          }}
                          className="px-3 py-1.5 border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-md font-medium cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {totalEventPages > 1 && (
          <div className="mt-3 pt-2 border-t border-slate-100 dark:border-[#1f2740] flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Page {safeEventPage} of {totalEventPages}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={safeEventPage <= 1}
                onClick={() => setEventAssocPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safeEventPage >= totalEventPages}
                onClick={() => setEventAssocPage((p) => Math.min(totalEventPages, p + 1))}
                className="px-2.5 py-1 border border-slate-300 dark:border-[#2a3454] rounded disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Song Pitch Profile Review Queue */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Song Pitch Profile Review Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Uploaded or recorded song pitch profiles always enter as Pending Review and are never auto-verified.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
            Measured: {songsWithPitchProfile.length}/{songs.length} · Verified: {verifiedPitchProfilesCount} · Pending: {pendingPitchProfiles.length} · Rejected: {rejectedPitchProfilesCount} · Unknown: {unknownPitchProfilesCount}
          </span>
        </div>

        <BulkSongAudioPanel
          songs={songs}
          isAdmin={isAdmin}
          onApplySongAudioAnalysis={onApplySongAudioAnalysis}
        />

        {songsWithPitchProfile.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 pt-4">
            No song pitch profiles have been measured yet (0/{songs.length}). Upload a clean solo-vocal recording in Audio & Pitch Lab to submit a profile for Admin Review.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100 dark:divide-[#1f2740]/80 max-h-[32rem] overflow-y-auto text-xs">
            {songsWithPitchProfile.map((song) => {
              const pp = song.pitchProfile!;
              const status = pp.reviewStatus ?? 'pending';
              const noteKey = `pp_${song.songId}`;
              return (
                <div key={song.songId} className="py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="w-full">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {song.songName} — {Math.round(pp.minHz)}–{Math.round(pp.maxHz)} Hz
                        {pp.lowestNote && pp.highestNote ? ` (${pp.lowestNote}–${pp.highestNote})` : ''}
                        {' '}· median {Math.round(pp.medianHz)} Hz · tonic {pp.tonicSa}
                        {pp.dominantPitchClass ? ` · dominant ${pp.dominantPitchClass}` : ''}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Status: <span className="capitalize font-medium">{status}</span>
                        {pp.analysisStatus ? ` (${pp.analysisStatus.replace(/_/g, ' ')})` : ''}
                        {' '}· Conf: {Math.round(pp.confidence * 100)}%
                        {pp.voicedRatio !== undefined && pp.voicedRatio !== null
                          ? ` · Voiced: ${Math.round(pp.voicedRatio * 100)}%`
                          : ''}
                        {' '}· BPM: {pp.tempoBpm ?? 'unmeasured'}
                        {pp.tempoCandidates?.halfTimeBpm || pp.tempoCandidates?.doubleTimeBpm
                          ? ` (alt: ${[
                              pp.tempoCandidates.halfTimeBpm ? `${pp.tempoCandidates.halfTimeBpm}` : null,
                              pp.tempoCandidates.doubleTimeBpm ? `${pp.tempoCandidates.doubleTimeBpm}` : null,
                            ]
                              .filter(Boolean)
                              .join('/')})`
                          : ''}
                        {pp.tempoStatus && pp.tempoStatus !== 'measured'
                          ? ` [${pp.tempoStatus.replace(/_/g, ' ')}]`
                          : ''}
                        {' '}· Sep: {pp.vocalSeparationModel ?? 'none'} · Engine: {pp.algorithmVersion}
                        {pp.multiSingerFlag ? ' · Multi-singer / wide span flagged' : ''}
                        {pp.reviewedBy ? ` · Reviewed by ${pp.reviewedBy}` : ''}
                      </p>
                      {pp.pitchDistribution && (
                        <PitchDistributionStrip
                          distribution={pp.pitchDistribution}
                          dominantPitchClass={pp.dominantPitchClass}
                        />
                      )}
                      {pp.analysisNotes && pp.analysisNotes.length > 0 && (
                        <p className="text-amber-700 dark:text-amber-300 mt-1">
                          Notes: {pp.analysisNotes.slice(0, 2).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  {isAdmin && onReviewSongPitchProfile && status !== 'verified' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Override tonic pitch for ${song.songName}`}
                        value={pitchTonicOverrides[song.songId] ?? ''}
                        onChange={(e) =>
                          setPitchTonicOverrides({ ...pitchTonicOverrides, [song.songId]: e.target.value })
                        }
                        className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      >
                        <option value="">Keep detected ({pp.tonicSa})</option>
                        {PITCH_CLASSES.map((pc) => (
                          <option key={pc} value={pc}>Override: {pc}</option>
                        ))}
                      </select>
                      <input
                        value={reviewerNotes[noteKey] ?? ''}
                        onChange={(e) => setReviewerNotes({ ...reviewerNotes, [noteKey]: e.target.value })}
                        placeholder="Optional verification / rejection note..."
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await onReviewSongPitchProfile(
                            song.songId,
                            'verified',
                            reviewerNotes[noteKey] ?? '',
                            pitchTonicOverrides[song.songId] || undefined
                          );
                          setAdminNotice(`Approved pitch profile for "${song.songName}".`);
                        }}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white rounded-md font-medium cursor-pointer"
                      >
                        Approve (Verified)
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onReviewSongPitchProfile(song.songId, 'rejected', reviewerNotes[noteKey] ?? '');
                          setAdminNotice(`Rejected pitch profile for "${song.songName}".`);
                        }}
                        className="px-3 py-1.5 border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 rounded-md font-medium cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Event Taxonomy Governance & Correction History */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
            Event & Sub-Event Taxonomy ({events.length} Categories)
          </h2>
          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1 text-xs">
            {events.map((ev) => (
              <div key={ev.eventId} className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {ev.name} {ev.isCustom ? '(Custom)' : ''}
                </p>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {ev.subEvents.map((s) => s.name).join(' · ')}
                </p>
              </div>
            ))}
          </div>

          {isAdmin && (
            <form onSubmit={handleCreateEvent} className="pt-3 border-t border-slate-200 dark:border-[#1f2740] space-y-2.5 text-xs">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Add Custom Event Category
              </p>
              <input
                required
                value={newEventName}
                onChange={(e) => setNewEventName(e.target.value)}
                placeholder="Event name (e.g. Corporate Annual Gala)"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
              <input
                value={newEventDesc}
                onChange={(e) => setNewEventDesc(e.target.value)}
                placeholder="Brief suitability description"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
              <input
                value={newSubEventsText}
                onChange={(e) => setNewSubEventsText(e.target.value)}
                placeholder="Sub-events comma-separated (e.g. Awards Night, Dinner Acoustic)"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Event Category</span>
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
            <History className="w-4 h-4 text-indigo-700 dark:text-violet-300" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Immutable Metadata Correction History
            </h2>
          </div>

          {correctionHistory.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
              No metadata corrections committed yet. Approving a feedback correction patch logs an immutable entry here.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80 max-h-96 overflow-y-auto text-xs">
              {correctionHistory.map((entry) => (
                <div key={entry.correctionId} className="py-3">
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {entry.songName} — <span className="font-mono">{entry.field}</span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                    {entry.previousValue} → <strong className="text-slate-900 dark:text-slate-100">{entry.newValue}</strong>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {entry.createdAt.slice(0, 10)} · Feedback ID: {entry.sourceFeedbackId}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
