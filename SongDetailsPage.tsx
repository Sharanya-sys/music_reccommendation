import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  MessageSquarePlus,
  Mic2,
  Sparkles,
} from 'lucide-react';
import { SongArtwork } from '../components/SongArtwork';
import {
  classifyYouTubeUrl,
  inferDefaultFieldOrigins,
} from '../engine/dataValidation';
import {
  computeSongSingerCompatibility,
  hzToNoteName,
  hzToPitchClass,
  noteNameToHz,
} from '../engine/pitchAnalysis';
import type {
  EventCategory,
  FeedbackCategory,
  SingerVocalProfile,
  SongMaster,
} from '../types/pitchmatch';

interface SongDetailsPageProps {
  song: SongMaster | null;
  songs: SongMaster[];
  events: EventCategory[];
  singerProfile: SingerVocalProfile | null;
  onSelectSong: (songId: string) => void;
  onBack: () => void;
  onAnalyzeAudioForSong: (songId: string) => void;
  onOpenLyricsForSong: (song: SongMaster) => void;
  onSubmitFeedback: (payload: {
    songId: string;
    songName: string;
    eventId: string;
    feedbackCategory: FeedbackCategory;
    explanation: string;
  }) => Promise<void>;
}

export function SongDetailsPage({
  song,
  songs,
  events,
  singerProfile,
  onSelectSong,
  onBack,
  onAnalyzeAudioForSong,
  onOpenLyricsForSong,
  onSubmitFeedback,
}: SongDetailsPageProps) {
  const [feedbackCat, setFeedbackCat] = useState<FeedbackCategory>('wrong_event');
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const pitchCompatibility = useMemo(
    () => (song ? computeSongSingerCompatibility(song, singerProfile) : null),
    [song, singerProfile]
  );

  const ytStatus = useMemo(
    () => classifyYouTubeUrl(song?.youtubeUrl),
    [song?.youtubeUrl]
  );

  const fieldOrigins = useMemo(
    () => (song ? inferDefaultFieldOrigins(song) : null),
    [song]
  );

  const formatDuration = (sec: number | null) => {
    if (sec === null || !Number.isFinite(sec) || sec <= 0) return 'Not recorded';
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec % 60);
    return `${mins}:${String(rem).padStart(2, '0')}`;
  };

  if (!song) {
    return (
      <div className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg p-8 text-center">
        <p className="text-base font-medium text-slate-900 dark:text-slate-100">
          Select a song to inspect full multi-dimensional metadata
        </p>
        <div className="mt-4 max-w-sm mx-auto">
          <select
            onChange={(e) => e.target.value && onSelectSong(e.target.value)}
            defaultValue=""
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
          >
            <option value="" disabled>
              Choose a song from the catalogue...
            </option>
            {songs.map((s) => (
              <option key={s.songId} value={s.songId}>
                {s.songName} — {s.artist} ({s.language})
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  const eventName = (eventId: string, subEventId: string | null) => {
    const ev = events.find((e) => e.eventId === eventId);
    const sub = subEventId ? ev?.subEvents.find((s) => s.subEventId === subEventId) : null;
    return {
      main: ev?.name ?? eventId,
      sub: sub?.name ?? 'General Event Fit',
    };
  };

  async function handleQuickFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!song || !feedbackText.trim()) return;
    await onSubmitFeedback({
      songId: song.songId,
      songName: song.songName,
      eventId: song.eventSuitability[0]?.eventId ?? 'general',
      feedbackCategory: feedbackCat,
      explanation: feedbackText.trim(),
    });
    setFeedbackText('');
    setFeedbackNotice('Correction or suitability feedback queued for admin review.');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Recommendations</span>
        </button>

        <select
          aria-label="Switch song record"
          value={song.songId}
          onChange={(e) => onSelectSong(e.target.value)}
          className="px-3 py-2 text-sm bg-white dark:bg-[#101526] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-800 dark:text-slate-200 max-w-xs"
        >
          {songs.map((s) => (
            <option key={s.songId} value={s.songId}>
              {s.songName} ({s.language})
            </option>
          ))}
        </select>
      </div>

      {/* Primary Header Card */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row gap-6">
          <SongArtwork song={song} size="lg" />

          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-indigo-700 dark:text-violet-300 capitalize">
              {song.verificationStatus.replace('_', ' ')} · {song.language} · {song.category}
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {song.songName}
            </h1>
            {song.alternativeNames.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Also known as: {song.alternativeNames.join(', ')}
              </p>
            )}

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Lead Artist / Singers</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{song.singers.join(', ')}</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Composer</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {song.composer ?? 'Unknown / Unverified'}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Lyricist</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {song.lyricist ?? 'Unknown / Unverified'}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Album / Movie / Corpus</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {song.albumOrMovie ?? 'Not recorded'}
                  {song.releaseYear ? ` (${song.releaseYear})` : ''}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Singer Combination</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 capitalize">
                  {song.singerCombination.replace('_', ' ')}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Difficulty</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 capitalize">
                  {song.difficulty}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onAnalyzeAudioForSong(song.songId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
              >
                <Mic2 className="w-3.5 h-3.5" />
                <span>Measure / Attach Audio Pitch</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenLyricsForSong(song)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Analyze Lyrics Intelligence</span>
              </button>
              {song.sourceLink && (
                <a
                  href={song.sourceLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-2.5 text-sm font-medium text-indigo-700 dark:text-violet-300 hover:underline"
                >
                  <span>Source Reference</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {ytStatus.kind === 'direct_recording' && ytStatus.normalizedUrl ? (
                <a
                  href={ytStatus.normalizedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-md"
                >
                  <span>Direct YouTube Recording</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400 px-1">
                  YouTube: No verified direct recording URL recorded
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Artwork: {song.imageUrl ? song.imageSource || 'Song-specific image URL' : 'Placeholder sleeve (no verified artwork URL stored)'}
            </p>
          </div>
        </div>
      </section>

      {/* Musical Characteristics & Singer-Song Compatibility */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
            Musical & Performance Characteristics
          </h2>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <p className="text-slate-500 dark:text-slate-400">Genre & Form</p>
              <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {song.genre} · {song.songForm}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Raga / Tala</p>
              <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {song.raga ?? 'Not established'} {song.tala ? `· ${song.tala}` : ''}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Key / Tonic Sa</p>
              <p className="font-medium font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {song.tonicSa ?? song.keySignature ?? 'Not established'}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Measured Tempo</p>
              <p className="font-medium font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {song.tempoBpm ? `${song.tempoBpm} BPM` : 'Not measured'}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Duration</p>
              <p className="font-medium font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {formatDuration(song.durationSec)}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Format Suitability</p>
              <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {[
                  song.soloSuitability ? 'Solo' : null,
                  song.duetSuitability ? 'Duet' : null,
                  song.singerCombination === 'group' ? 'Ensemble Record (Preserved)' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Unspecified'}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Lyrics & Karaoke</p>
              <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                Lyrics: {song.lyricsAvailable ? song.lyricsSource || 'Available' : 'Missing'} · Karaoke:{' '}
                {song.karaokeAvailable ? 'Available' : 'Missing'}
              </p>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-[#1f2740] text-xs space-y-2">
            <p className="text-slate-700 dark:text-slate-300">
              <span className="font-medium">Difficulty Rationale:</span> {song.difficultyCriteriaNote}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              <span className="font-medium">Moods:</span> {song.moodTags.join(' · ') || 'None'}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              <span className="font-medium">Themes:</span> {song.themeTags.join(' · ') || 'None'}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              <span className="font-medium">Audience:</span> {song.audienceTags.join(' · ') || 'General'}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              <span className="font-medium">Seasons / Occasions:</span>{' '}
              {[...song.seasonTags, ...song.occasionTags].join(' · ') || 'Year-round'}
            </p>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
            Pitch Profile & Singer Compatibility
          </h2>

          {/* 4-Layer Honest Pitch & Vocal Separation (Decision 3) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500 dark:text-slate-400">1. Original Recording Detected Pitch</p>
              <p className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100 mt-1">
                {song.pitchProfile && song.pitchProfile.medianHz > 0
                  ? `${hzToPitchClass(song.pitchProfile.medianHz)} (${Math.round(song.pitchProfile.medianHz)} Hz)`
                  : 'Unmeasured'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {song.pitchProfile
                  ? `Review: ${song.pitchProfile.reviewStatus ?? 'pending'} · Conf: ${Math.round(song.pitchProfile.confidence * 100)}%`
                  : 'Requires isolated vocal / audio analysis'}
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500 dark:text-slate-400">2. Estimated Tonic / Key</p>
              <p className="font-mono font-semibold text-sm text-slate-900 dark:text-slate-100 mt-1">
                {song.tonicSa ?? song.keySignature ?? song.pitchProfile?.tonicSa ?? 'Unknown'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {song.tonicSa || song.keySignature ? 'Metadata attribution' : song.pitchProfile?.tonicSa ? 'From audio profile (awaiting review)' : 'Not yet documented'}
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500 dark:text-slate-400">3. Song Vocal Melody Range</p>
              <p className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100 mt-1">
                {song.pitchProfile
                  ? `${hzToNoteName(song.pitchProfile.minHz)} – ${hzToNoteName(song.pitchProfile.maxHz)}`
                  : 'Unmeasured'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {song.pitchProfile
                  ? `${Math.round(song.pitchProfile.minHz)}–${Math.round(song.pitchProfile.maxHz)} Hz (${song.pitchProfile.algorithmVersion})`
                  : 'No fabricated F0 range assigned'}
              </p>
            </div>
            <div className="p-3 bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 rounded-md">
              <p className="text-indigo-800 dark:text-indigo-300">4. Your Comfortable Vocal Pitch</p>
              <p className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100 mt-1">
                {singerProfile && singerProfile.pitchSource && singerProfile.pitchSource !== 'default'
                  ? singerProfile.preferredPitchClass ?? hzToPitchClass(noteNameToHz(singerProfile.preferredSa))
                  : 'Not set yet'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {singerProfile && singerProfile.pitchSource && singerProfile.pitchSource !== 'default'
                  ? `Source: ${singerProfile.pitchSource.replace(/_/g, ' ')}`
                  : 'Set in Audio & Pitch Lab'}
              </p>
            </div>
          </div>

          {song.pitchProfile ? (
            <div className="space-y-2 text-xs pt-1">
              <p className="text-slate-600 dark:text-slate-400">
                12-Tone Chromatic Swara Profile:{' '}
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {song.pitchProfile.swaraSummary.join(' · ')}
                </span>
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                Pipeline: {song.pitchProfile.algorithmVersion} ({song.pitchProfile.sourceType.replace(/_/g, ' ')})
              </p>
            </div>
          ) : (
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-md text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">No measured song pitch profile recorded yet</p>
                <p className="mt-1">
                  PitchMatch keeps song pitch separate from your personal vocal range and never fabricates F0 values. Upload an audio sample in the Audio &amp; Pitch Lab to attach a pending measurement for review.
                </p>
              </div>
            </div>
          )}

          {pitchCompatibility && (
            <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Compatibility Assessment ({singerProfile?.displayName})
                </span>
                <span className="font-mono font-semibold text-indigo-700 dark:text-violet-300">
                  {pitchCompatibility.confidence === 'unmeasured'
                    ? 'Unmeasured'
                    : `${pitchCompatibility.score}% Fit`}
                </span>
              </div>
              <p className="text-slate-700 dark:text-slate-300">{pitchCompatibility.summary}</p>
              {pitchCompatibility.limitations.map((lim, i) => (
                <p key={i} className="text-slate-500 dark:text-slate-400">
                  Note: {lim}
                </p>
              ))}
            </div>
          )}

          {fieldOrigins && (
            <div className="pt-2 border-t border-slate-100 dark:border-[#1f2740] text-xs">
              <p className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Field Provenance (Origin)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.entries(fieldOrigins)
                  .slice(0, 9)
                  .map(([key, origin]) => (
                    <div
                      key={key}
                      className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded flex items-center justify-between gap-2"
                    >
                      <span className="text-slate-600 dark:text-slate-400 truncate">{key}</span>
                      <span
                        className={`font-medium capitalize ${
                          origin === 'measured'
                            ? 'text-indigo-700 dark:text-violet-300'
                            : origin === 'sourced'
                              ? 'text-slate-800 dark:text-slate-200'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {origin}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {song.missingFields.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-[#1f2740] text-xs">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                Explicitly Missing / Unverified Fields ({song.missingFields.length})
              </p>
              <p className="text-slate-500 dark:text-slate-400 mt-1">
                {song.missingFields.join(' · ')}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Event Suitability Matrix */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          Verified Event & Sub-Event Suitability
        </h2>
        {song.eventSuitability.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
            No reviewed event associations yet. Submit a suitability suggestion below.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
            {song.eventSuitability.map((es, idx) => {
              const names = eventName(es.eventId, es.subEventId);
              return (
                <div key={idx} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {names.main} — {names.sub}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{es.reason}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Evidence: {es.evidenceSource} · Reviewer:{' '}
                      {es.reviewer
                        ? `${es.reviewer}${es.lastReviewedDate ? ` (${es.lastReviewedDate})` : ''}`
                        : 'Pending human review'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-semibold capitalize ${
                        es.suitability === 'not_suitable'
                          ? 'text-red-700 dark:text-red-400'
                          : es.verificationStatus === 'verified'
                            ? 'text-indigo-700 dark:text-violet-300'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {es.suitability.replace('_', ' ')} ·{' '}
                      {es.verificationStatus === 'unverified'
                        ? 'Pending verification'
                        : es.verificationStatus.replace('_', ' ')}
                    </span>
                    <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                      {es.confidence !== null
                        ? `Confidence ${Math.round(es.confidence * 100)}%`
                        : 'Confidence unassessed'}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Provenance & Metadata Correction Box */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="w-4 h-4 text-indigo-700 dark:text-violet-300" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Report Metadata Correction or Event Feedback
          </h2>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Source Attribution: {song.sourceAttribution} · Last Reviewed: {song.lastReviewedDate}
        </p>

        <form onSubmit={handleQuickFeedback} className="mt-4 flex flex-col sm:flex-row gap-3">
          <select
            value={feedbackCat}
            onChange={(e) => setFeedbackCat(e.target.value as FeedbackCategory)}
            className="px-3 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
          >
            <option value="wrong_event">Wrong Event Classification</option>
            <option value="wrong_pitch">Wrong Pitch Information</option>
            <option value="wrong_difficulty">Wrong Difficulty</option>
            <option value="wrong_singer_combo">Wrong Singer Combination</option>
            <option value="wrong_mood">Wrong Mood</option>
            <option value="wrong_audience">Wrong Audience</option>
            <option value="other_metadata">Other Metadata Correction</option>
          </select>
          <input
            required
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            placeholder="Provide factual evidence or correction note..."
            className="flex-1 px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
          />
          <button
            type="submit"
            className="px-4 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md whitespace-nowrap cursor-pointer"
          >
            Submit for Review
          </button>
        </form>

        {feedbackNotice && (
          <p className="mt-2 text-xs text-indigo-700 dark:text-violet-300 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{feedbackNotice}</span>
          </p>
        )}
      </section>
    </div>
  );
}
