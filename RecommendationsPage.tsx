import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MessageSquarePlus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { SongArtwork } from '../components/SongArtwork';
import {
  DEFAULT_DIMENSION_WEIGHTS,
  extractDynamicFilterOptions,
  recommendSongs,
} from '../engine/recommendationEngine';
import { hzToPitchClass, noteNameToHz } from '../engine/pitchAnalysis';
import { classifyYouTubeUrl, PITCH_CLASSES } from '../engine/dataValidation';
import type {
  DurationRangeFilter,
  EventCategory,
  FeedbackCategory,
  PitchClass,
  RecommendationQuery,
  SingerVocalProfile,
  SongMaster,
  TempoRangeFilter,
} from '../types/pitchmatch';

interface RecommendationsPageProps {
  songs: SongMaster[];
  events: EventCategory[];
  query: RecommendationQuery;
  singerProfile: SingerVocalProfile | null;
  onChangeQuery: (next: RecommendationQuery) => void;
  onResetQuery: () => void;
  onResetSingerPitch?: () => Promise<void> | void;
  onOpenSongDetails: (songId: string) => void;
  onRecordRecentRun?: (run: {
    label: string;
    eventId: string;
    topSongId: string;
    topSongName: string;
    topCompatibility: number;
    totalMatches: number;
    createdAt: string;
  }) => void;
  onTogglePreference: (songId: string, type: 'like' | 'dislike') => void;
  onSubmitFeedback: (payload: {
    songId: string;
    songName: string;
    eventId: string;
    feedbackCategory: FeedbackCategory;
    explanation: string;
  }) => Promise<void>;
  onNavigateToPitch: () => void;
}

export function RecommendationsPage({
  songs,
  events,
  query,
  singerProfile,
  onChangeQuery,
  onResetQuery,
  onResetSingerPitch,
  onOpenSongDetails,
  onRecordRecentRun,
  onTogglePreference,
  onSubmitFeedback,
  onNavigateToPitch,
}: RecommendationsPageProps) {
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [showAdvancedWeights, setShowAdvancedWeights] = useState(false);
  const [expandedSongId, setExpandedSongId] = useState<string | null>(null);
  const [feedbackTarget, setFeedbackTarget] = useState<{ songId: string; songName: string } | null>(null);
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('suitable');
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [stageBrief, setStageBrief] = useState<string | null>(null);
  const [stageBriefLoading, setStageBriefLoading] = useState(false);
  const [stageBriefError, setStageBriefError] = useState<string | null>(null);

  const dynamicOptions = useMemo(() => extractDynamicFilterOptions(songs), [songs]);

  const activeEventObj = useMemo(
    () => events.find((e) => e.eventId === query.eventId) ?? null,
    [events, query.eventId]
  );

  const activeQuery: RecommendationQuery = useMemo(
    () => ({
      ...query,
      singerProfile: query.usePitchCompatibility ? singerProfile : null,
    }),
    [query, singerProfile]
  );

  const isPitchConfirmed =
    Boolean(singerProfile?.pitchSource && singerProfile.pitchSource !== 'default');

  const { results, excludedByHardConstraints } = useMemo(
    () => recommendSongs(songs, activeQuery),
    [songs, activeQuery]
  );

  function captureRecentRun(topSongId?: string) {
    if (!onRecordRecentRun || results.length === 0) return;
    const chosen = (topSongId ? results.find((r) => r.song.songId === topSongId) : results[0]) ?? results[0];
    const parts: string[] = [];
    if (activeEventObj) parts.push(activeEventObj.name);
    if (query.language !== 'any') parts.push(query.language);
    if (query.singerCombination !== 'any') parts.push(query.singerCombination.replace('_', ' '));
    if (query.mood !== 'any') parts.push(query.mood);
    if (query.preferredPitchClass !== 'any') parts.push(`Pitch ${query.preferredPitchClass}`);
    if (query.searchText.trim()) parts.push(`"${query.searchText.trim()}"`);
    onRecordRecentRun({
      label: parts.length > 0 ? parts.join(' · ') : 'All Catalogue Exploration',
      eventId: query.eventId,
      topSongId: chosen.song.songId,
      topSongName: chosen.song.songName,
      topCompatibility: chosen.compatibilityScore,
      totalMatches: results.length,
      createdAt: new Date().toISOString(),
    });
  }

  const updateField = <K extends keyof RecommendationQuery>(key: K, value: RecommendationQuery[K]) => {
    onChangeQuery({ ...query, [key]: value });
  };

  async function handleSaveFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!feedbackTarget) return;
    setFeedbackSaving(true);
    setFeedbackMessage(null);
    try {
      await onSubmitFeedback({
        songId: feedbackTarget.songId,
        songName: feedbackTarget.songName,
        eventId: query.eventId,
        feedbackCategory,
        explanation: feedbackNote.trim(),
      });
      setFeedbackMessage(`Feedback recorded for "${feedbackTarget.songName}" and queued for review.`);
      setFeedbackTarget(null);
      setFeedbackNote('');
    } catch (err) {
      setFeedbackMessage(err instanceof Error ? err.message : 'Unable to save feedback.');
    } finally {
      setFeedbackSaving(false);
    }
  }

  async function handleGenerateStageBrief() {
    if (results.length === 0) return;
    setStageBriefLoading(true);
    setStageBriefError(null);
    try {
      const subObj = activeEventObj?.subEvents.find((s) => s.subEventId === query.subEventId);
      const res = await fetch('/api/recommendations/explain-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: activeEventObj?.name ?? 'General Stage Programme',
          subEventName: subObj?.name ?? 'All Sub-Events',
          songs: results.slice(0, 5).map((r) => ({
            songName: r.song.songName,
            artist: r.song.artist,
            language: r.song.language,
            compatibilityScore: r.compatibilityScore,
          })),
        }),
      });
      const data = (await res.json()) as { notes?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate stage brief.');
      }
      setStageBrief(data.notes ?? '');
      captureRecentRun();
    } catch (err) {
      setStageBriefError(err instanceof Error ? err.message : 'Unable to generate stage brief.');
    } finally {
      setStageBriefLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Search */}
      <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Multi-Dimensional Song Recommendations
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Combine event, sub-event, musical, performer, audience, and optional vocal pitch constraints.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowMoreFilters((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{showMoreFilters ? 'Hide Extra Filters' : 'More Filters'}</span>
              {showMoreFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowAdvancedWeights((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Weights</span>
            </button>
            <button
              type="button"
              onClick={onResetQuery}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All</span>
            </button>
          </div>
        </div>

        {/* Active Singer Pitch Banner */}
        <div className="mt-4 p-3.5 bg-indigo-50/70 dark:bg-indigo-500/12 border border-indigo-200 dark:border-indigo-500/30 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="text-slate-800 dark:text-slate-200">
            <span className="font-semibold">Active Singer Pitch: </span>
            {isPitchConfirmed && singerProfile ? (
                <span>
                  Pitch{' '}
                  <strong className="font-mono text-indigo-800 dark:text-indigo-300">
                    {singerProfile.preferredPitchClass ?? hzToPitchClass(noteNameToHz(singerProfile.preferredSa))}
                  </strong>
                  {singerProfile.pitchSource ? (
                    <span className="text-slate-600 dark:text-slate-400">
                      {' '}· {singerProfile.pitchSource.replace(/_/g, ' ')}
                    </span>
                  ) : null}
                </span>
            ) : (
              <span>
                Not set yet (no pitch filter applied until you record, upload, or select a pitch).
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateToPitch}
              className="px-3 py-1.5 font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
            >
              {isPitchConfirmed ? 'Change Pitch' : 'Set My Pitch'}
            </button>
            {onResetSingerPitch && isPitchConfirmed && (
              <button
                type="button"
                onClick={() => onResetSingerPitch()}
                className="px-3 py-1.5 font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-white dark:hover:bg-[#171f38] text-slate-700 dark:text-slate-200 rounded-md cursor-pointer"
              >
                Reset Pitch
              </button>
            )}
          </div>
        </div>

        {/* Search + Primary Event/Language/Singer Grid */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2 lg:col-span-2 relative">
            <label htmlFor="rec-search" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Search song, artist, composer, raga, or theme
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="rec-search"
                type="text"
                value={query.searchText}
                onChange={(e) => updateField('searchText', e.target.value)}
                placeholder="Search title, Purandara Dasa, Hamsadhwani, monsoon..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="rec-event" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Main Event
            </label>
            <select
              id="rec-event"
              value={query.eventId}
              onChange={(e) =>
                onChangeQuery({ ...query, eventId: e.target.value, subEventId: 'any' })
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any Event</option>
              {events.map((ev) => (
                <option key={ev.eventId} value={ev.eventId}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rec-subevent" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Sub-Event / Round
            </label>
            <select
              id="rec-subevent"
              value={query.subEventId}
              disabled={!activeEventObj}
              onChange={(e) => updateField('subEventId', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="any">Any Sub-Event</option>
              {activeEventObj?.subEvents
                .filter((sub) => sub.subEventId !== 'cc-group')
                .map((sub) => (
                  <option key={sub.subEventId} value={sub.subEventId}>
                    {sub.name}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Primary Performer Filters (Simple & Accessible) */}
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label htmlFor="rec-lang" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Language
            </label>
            <select
              id="rec-lang"
              value={query.language}
              onChange={(e) => updateField('language', e.target.value)}
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any</option>
              {dynamicOptions.languages.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rec-singer" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Singer Combo
            </label>
            <select
              id="rec-singer"
              value={query.singerCombination}
              onChange={(e) => updateField('singerCombination', e.target.value)}
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any</option>
              {dynamicOptions.singerCombinations.map((combo) => {
                const labels: Record<string, string> = {
                  solo_male: 'Solo Male',
                  solo_female: 'Solo Female',
                  duet_mixed: 'Mixed Duet',
                  duet_male: 'Male Duet',
                  duet_female: 'Female Duet',
                };
                return (
                  <option key={combo} value={combo}>
                    {labels[combo] ?? combo.replace('_', ' ')}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label htmlFor="rec-pitchclass" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Preferred Pitch (C–B)
            </label>
            <select
              id="rec-pitchclass"
              value={query.preferredPitchClass ?? 'any'}
              onChange={(e) =>
                updateField('preferredPitchClass', e.target.value as PitchClass | 'any')
              }
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any Pitch</option>
              {PITCH_CLASSES.map((pc) => (
                <option key={pc} value={pc}>{pc}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rec-diff" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Difficulty
            </label>
            <select
              id="rec-diff"
              value={query.difficulty}
              onChange={(e) => updateField('difficulty', e.target.value)}
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any</option>
              {dynamicOptions.difficulties.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rec-mood" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Mood
            </label>
            <select
              id="rec-mood"
              value={query.mood}
              onChange={(e) => updateField('mood', e.target.value)}
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any</option>
              {dynamicOptions.moods.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rec-format" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Stage Format
            </label>
            <select
              id="rec-format"
              value={query.performanceFormat}
              onChange={(e) =>
                updateField('performanceFormat', e.target.value as RecommendationQuery['performanceFormat'])
              }
              className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="any">Any Format</option>
              <option value="solo">Solo Suitable</option>
              <option value="duet">Duet Suitable</option>
            </select>
          </div>
        </div>

        {/* Collapsible More Filters Drawer (All 14 Dimensions) */}
        {showMoreFilters && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-[#1f2740] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="rec-cat" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                id="rec-cat"
                value={query.category}
                onChange={(e) => updateField('category', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.categories.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-genre" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Genre
              </label>
              <select
                id="rec-genre"
                value={query.genre}
                onChange={(e) => updateField('genre', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.genres.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-form" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Song Form
              </label>
              <select
                id="rec-form"
                value={query.songForm}
                onChange={(e) => updateField('songForm', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.songForms.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-theme" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Theme
              </label>
              <select
                id="rec-theme"
                value={query.theme}
                onChange={(e) => updateField('theme', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.themes.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-aud" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Audience
              </label>
              <select
                id="rec-aud"
                value={query.audience}
                onChange={(e) => updateField('audience', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.audiences.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-tempo" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Tempo / BPM
              </label>
              <select
                id="rec-tempo"
                value={query.tempoRange ?? 'any'}
                onChange={(e) => updateField('tempoRange', e.target.value as TempoRangeFilter)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any Tempo</option>
                <option value="slow">Slow (&lt; 85 BPM)</option>
                <option value="moderate">Moderate (85–120 BPM)</option>
                <option value="fast">Fast (&gt; 120 BPM)</option>
              </select>
            </div>

            <div>
              <label htmlFor="rec-duration" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Duration
              </label>
              <select
                id="rec-duration"
                value={query.durationRange ?? 'any'}
                onChange={(e) => updateField('durationRange', e.target.value as DurationRangeFilter)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any Duration</option>
                <option value="short">Short (≤ 3:30)</option>
                <option value="medium">Medium (3:31–5:30)</option>
                <option value="long">Long (&gt; 5:30)</option>
              </select>
            </div>

            <div>
              <label htmlFor="rec-occasion" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Occasion
              </label>
              <select
                id="rec-occasion"
                value={query.occasion ?? 'any'}
                onChange={(e) => updateField('occasion', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.occasions.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-season" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Season / Festival
              </label>
              <select
                id="rec-season"
                value={query.season}
                onChange={(e) => updateField('season', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.seasons.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-raga" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Raga
              </label>
              <select
                id="rec-raga"
                value={query.raga}
                onChange={(e) => updateField('raga', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.ragas.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-tala" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Tala
              </label>
              <select
                id="rec-tala"
                value={query.tala ?? 'any'}
                onChange={(e) => updateField('tala', e.target.value)}
                className="w-full px-2.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="any">Any</option>
                {dynamicOptions.talas.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Hard Constraint Toggles & Singer Pitch Bar */}
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-[#1f2740] flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={query.strictLanguage}
                onChange={(e) => updateField('strictLanguage', e.target.checked)}
                className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span>Strict Language</span>
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={query.strictSingerCombination}
                onChange={(e) => updateField('strictSingerCombination', e.target.checked)}
                className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span>Strict Singer Format</span>
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={query.requireLyrics}
                onChange={(e) => updateField('requireLyrics', e.target.checked)}
                className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span>Lyrics Available</span>
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={query.requireKaraoke}
                onChange={(e) => updateField('requireKaraoke', e.target.checked)}
                className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span>Karaoke Available</span>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={query.usePitchCompatibility}
                onChange={(e) => updateField('usePitchCompatibility', e.target.checked)}
                className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span>
                {isPitchConfirmed && singerProfile
                  ? `Match my confirmed pitch (${singerProfile.preferredPitchClass ?? hzToPitchClass(noteNameToHz(singerProfile.preferredSa))}) against measured song pitch`
                  : 'Confirm your pitch in Audio & Pitch Lab to match personal vocal compatibility'}
              </span>
            </label>
            <button
              type="button"
              onClick={onNavigateToPitch}
              className="text-indigo-700 dark:text-violet-300 font-medium hover:underline cursor-pointer"
            >
              Calibrate Pitch
            </button>
          </div>
        </div>

        {/* Configurable Dimension Weights Drawer */}
        {showAdvancedWeights && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-[#1f2740]">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Adjust Multi-Dimensional Scoring Weights
              </p>
              <button
                type="button"
                onClick={() => updateField('weights', { ...DEFAULT_DIMENSION_WEIGHTS })}
                className="text-xs text-indigo-700 dark:text-violet-300 hover:underline cursor-pointer"
              >
                Restore Defaults
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-xs">
              {(Object.keys(query.weights) as Array<keyof typeof query.weights>).map((dim) => (
                <div key={dim}>
                  <div className="flex justify-between mb-1">
                    <span className="capitalize text-slate-600 dark:text-slate-400">{dim}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {query.weights[dim].toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="0.5"
                    step="0.02"
                    value={query.weights[dim]}
                    onChange={(e) =>
                      updateField('weights', {
                        ...query.weights,
                        [dim]: Number(e.target.value),
                      })
                    }
                    className="w-full accent-indigo-600"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Status & Optional Stage Brief Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-slate-600 dark:text-slate-400">
          Showing <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{results.length}</span> ranked recommendations
          {excludedByHardConstraints.length > 0 && (
            <span>
              {' '}· <span className="font-mono">{excludedByHardConstraints.length}</span> excluded by hard constraints
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={results.length === 0 || stageBriefLoading}
          onClick={handleGenerateStageBrief}
          className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] bg-white dark:bg-[#101526] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-800 dark:text-slate-200 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-700 dark:text-violet-300" />
          <span>{stageBriefLoading ? 'Preparing Set Note...' : 'Generate AI Stage Sequence Note'}</span>
        </button>
      </div>

      {feedbackMessage && (
        <div className="p-3 text-xs bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 text-indigo-900 dark:text-indigo-200 rounded-md">
          {feedbackMessage}
        </div>
      )}

      {(stageBrief || stageBriefError) && (
        <div className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg p-5">
          <p className="text-xs font-medium text-indigo-700 dark:text-violet-300">
            AI Stage Sequencing Note (Advisory)
          </p>
          {stageBriefError ? (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">{stageBriefError}</p>
          ) : (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {stageBrief}
            </p>
          )}
        </div>
      )}

      {/* Results List */}
      {results.length === 0 ? (
        <div className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg p-10 text-center">
          <p className="text-base font-medium text-slate-900 dark:text-slate-100">
            No songs matched your current filter and hard-constraint combination
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Try relaxing strict language/singer locks or resetting filters to explore broader options.
          </p>
          <button
            type="button"
            onClick={onResetQuery}
            className="mt-4 px-4 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
          >
            Reset All Filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {results.map((rec) => {
            const { song } = rec;
            const isExpanded = expandedSongId === song.songId;
            const isLiked = query.likedSongIds.includes(song.songId);
            const isDisliked = query.dislikedSongIds.includes(song.songId);
            const ytInfo = classifyYouTubeUrl(song.youtubeUrl);
            const hasVerifiedYt =
              ytInfo.kind === 'direct_recording' &&
              Boolean(ytInfo.normalizedUrl) &&
              song.youtubeVerificationStatus === 'verified';

            return (
              <article
                key={song.songId}
                className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg p-5"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="flex flex-col items-center shrink-0">
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        #{rec.rank}
                      </span>
                      <SongArtwork song={song} size="md" />
                    </div>

                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          captureRecentRun(song.songId);
                          onOpenSongDetails(song.songId);
                        }}
                        className="text-base font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-violet-300 text-left cursor-pointer"
                      >
                        {song.songName}
                      </button>

                      {/* Zero-pill metadata */}
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        {song.artist} · {song.language} · {song.category} · {song.songForm} · {song.singerCombination.replace('_', ' ')} · {song.difficulty}
                      </p>

                      <p className="text-xs text-slate-700 dark:text-slate-300 mt-2">
                        {rec.explanation}
                      </p>

                      {rec.pitchCompatibility && (
                        <p className="text-xs text-indigo-800 dark:text-indigo-300 mt-1.5 font-medium">
                          Pitch Fit: {rec.pitchCompatibility.summary}
                        </p>
                      )}

                      {rec.missingDimensions.length > 0 && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 mt-1 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Missing metadata: {rec.missingDimensions.join(', ')} (not counted as match)</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Separate Compatibility & Coverage Scores + Actions */}
                  <div className="flex flex-row lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-5 text-right">
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Compatibility</p>
                        <p className="text-xl font-semibold font-mono tabular-nums text-indigo-700 dark:text-violet-300">
                          {rec.compatibilityScore}%
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Data Coverage</p>
                        <p className="text-sm font-medium font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {rec.dataCoveragePct}% · {rec.confidenceLabel}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {hasVerifiedYt && ytInfo.normalizedUrl ? (
                        <a
                          href={ytInfo.normalizedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-2.5 text-sm font-medium border border-indigo-400/70 dark:border-violet-500/60 text-indigo-700 dark:text-violet-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded-md whitespace-nowrap"
                        >
                          <span>YouTube</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400 px-1.5 whitespace-nowrap">
                          No verified link
                        </span>
                      )}
                      <button
                        type="button"
                        title="Prefer similar recommendations"
                        onClick={() => onTogglePreference(song.songId, 'like')}
                        className={`p-2 rounded-md border text-xs transition-colors cursor-pointer ${
                          isLiked
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-200 dark:border-[#2a3454] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38]'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Downrank for my preferences"
                        onClick={() => onTogglePreference(song.songId, 'dislike')}
                        className={`p-2 rounded-md border text-xs transition-colors cursor-pointer ${
                          isDisliked
                            ? 'bg-red-700 border-red-700 text-white'
                            : 'border-slate-200 dark:border-[#2a3454] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38]'
                        }`}
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFeedbackTarget({ songId: song.songId, songName: song.songName });
                          setFeedbackCategory('suitable');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-2.5 text-sm font-medium border border-slate-200 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md whitespace-nowrap cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span>Feedback</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedSongId(isExpanded ? null : song.songId)}
                        className="inline-flex items-center gap-1 px-2.5 py-2.5 text-sm font-medium border border-slate-200 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md whitespace-nowrap cursor-pointer"
                      >
                        <span>Explain</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Explainability Breakdown */}
                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-200 dark:border-[#1f2740] space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {rec.dimensionBreakdown.map((dim) => (
                        <div
                          key={dim.dimension}
                          className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {dim.dimension}
                            </span>
                            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {dim.status === 'missing' ? 'Missing' : `${dim.score}/100`} (w {dim.weight.toFixed(2)})
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                            {dim.detail}
                          </p>
                        </div>
                      ))}
                    </div>

                    {rec.mismatches.length > 0 && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        Mismatches noted: {rec.mismatches.join(' · ')}
                      </p>
                    )}

                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        Source: {song.sourceAttribution} · Verification: {song.verificationStatus.replace('_', ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenSongDetails(song.songId)}
                        className="text-indigo-700 dark:text-violet-300 font-medium hover:underline cursor-pointer"
                      >
                        Open full song record
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Feedback Modal */}
      {feedbackTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Submit Recommendation Feedback
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Song: {feedbackTarget.songName}. Corrections require admin review before updating verified metadata.
            </p>
            <form onSubmit={handleSaveFeedback} className="mt-4 space-y-4">
              <div>
                <label htmlFor="fb-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Feedback Category
                </label>
                <select
                  id="fb-cat"
                  value={feedbackCategory}
                  onChange={(e) => setFeedbackCategory(e.target.value as FeedbackCategory)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
                >
                  <optgroup label="Personal / Event Suitability Opinion">
                    <option value="suitable">Recommendation Suitable for Me</option>
                    <option value="unsuitable">Not Suitable for My Preference / Set</option>
                  </optgroup>
                  <optgroup label="Factual Metadata Error Report (Admin Review)">
                    <option value="wrong_event">Wrong Event Classification</option>
                    <option value="wrong_pitch">Wrong Pitch Information</option>
                    <option value="wrong_difficulty">Wrong Difficulty Level</option>
                    <option value="wrong_singer_combo">Wrong Singer Combination</option>
                    <option value="wrong_mood">Wrong Mood Tags</option>
                    <option value="wrong_audience">Wrong Audience Suitability</option>
                    <option value="other_metadata">Other Metadata Correction</option>
                  </optgroup>
                </select>
              </div>
              <div>
                <label htmlFor="fb-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Explanation / Evidence
                </label>
                <textarea
                  id="fb-note"
                  rows={3}
                  required
                  value={feedbackNote}
                  onChange={(e) => setFeedbackNote(e.target.value)}
                  placeholder="Describe why this song fit or what metadata should be corrected..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFeedbackTarget(null)}
                  className="px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={feedbackSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{feedbackSaving ? 'Saving...' : 'Submit Feedback'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
