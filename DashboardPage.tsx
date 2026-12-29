import {
  ArrowRight,
  ChevronDown,
  Mic2,
} from 'lucide-react';
import { HERO_STUDIO_IMAGE, SongArtwork } from '../components/SongArtwork';
import type {
  DatasetCompletenessReport,
  EventCategory,
  FeedbackRecord,
  RecentRecommendationRun,
  SingerVocalProfile,
  SongMaster,
} from '../types/pitchmatch';

interface DashboardPageProps {
  songs: SongMaster[];
  events: EventCategory[];
  completeness: DatasetCompletenessReport;
  feedbackList: FeedbackRecord[];
  recentRuns?: RecentRecommendationRun[];
  singerProfile?: SingerVocalProfile | null;
  backendStatus: {
    online: boolean;
    geminiConfigured: boolean;
    recommendationAlgorithm: string;
    pitchAlgorithm: string;
  };
  firestoreStatus: { online: boolean; detail: string };
  onNavigate: (page: string, songId?: string) => void;
  onQuickRecommendEvent: (eventId: string) => void;
}

export function DashboardPage({
  songs,
  events,
  completeness,
  feedbackList,
  recentRuns = [],
  singerProfile,
  backendStatus,
  firestoreStatus,
  onNavigate,
  onQuickRecommendEvent,
}: DashboardPageProps) {
  const isPitchConfirmed = Boolean(
    singerProfile?.pitchSource && singerProfile.pitchSource !== 'default'
  );
  const languageCounts = Array.from(
    songs.reduce((map, s) => {
      map.set(s.language, (map.get(s.language) ?? 0) + 1);
      return map;
    }, new Map<string, number>())
  ).sort((a, b) => b[1] - a[1]);

  const measuredPitchCount = songs.filter((s) => s.pitchProfile !== null).length;
  const totalSubEvents = events.reduce((acc, e) => acc + e.subEvents.length, 0);
  const recentSongs = songs.slice(0, 5);
  const pendingFeedbackCount = feedbackList.filter((f) => f.reviewStatus === 'pending').length;

  const primaryEvents = events.slice(0, 4);
  const remainingEvents = events.slice(4);

  const renderEventRow = (ev: EventCategory) => {
    const mappedSongs = songs.filter((s) =>
      s.eventSuitability.some(
        (es) =>
          es.eventId === ev.eventId &&
          (es.suitability === 'highly_suitable' || es.suitability === 'suitable')
      )
    );
    const verifiedMappedCount = mappedSongs.filter((s) =>
      s.eventSuitability.some(
        (es) =>
          es.eventId === ev.eventId &&
          (es.suitability === 'highly_suitable' || es.suitability === 'suitable') &&
          es.verificationStatus === 'verified'
      )
    ).length;

    return (
      <div
        key={ev.eventId}
        className="py-4 px-1 flex items-center justify-between gap-4 border-b border-slate-100 dark:border-[#1f2740]/80 last:border-b-0"
      >
        <div className="min-w-0">
          <p className="text-base font-medium text-slate-900 dark:text-slate-100 truncate">
            {ev.name}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5 truncate">
            {ev.subEvents.length} sub-events · {mappedSongs.length} mapped songs ({verifiedMappedCount} verified)
          </p>
        </div>
        <button
          type="button"
          onClick={() => onQuickRecommendEvent(ev.eventId)}
          className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:border-indigo-600 dark:hover:border-violet-400 hover:bg-indigo-50/60 dark:hover:bg-[#171f38] text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Recommend
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-9">
      {/* Focused Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 items-stretch bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl overflow-hidden">
        <div className="lg:col-span-7 p-7 sm:p-9 lg:p-11 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <h1 className="text-3xl sm:text-[2.2rem] font-semibold tracking-tight leading-[1.18] text-slate-900 dark:text-white [text-wrap:balance]">
              Find the right song for every stage and singing voice
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Match your event context, language, singer type, and vocal pitch in one place—with honest visibility into verified and unmeasured metadata.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('recommend')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Open Recommendation Engine</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('audio-pitch')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic2 className="w-4 h-4 text-indigo-600 dark:text-violet-300" />
              <span>
                {isPitchConfirmed && singerProfile?.preferredPitchClass
                  ? `My Pitch: ${singerProfile.preferredPitchClass} (Change)`
                  : 'Set My Singing Pitch'}
              </span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 min-h-[240px] relative bg-[#101526]">
          <img
            src={HERO_STUDIO_IMAGE}
            alt="Acoustic listening studio with warm timber panels and turntable"
            referrerPolicy="no-referrer"
            className="w-full h-full lg:h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent flex items-end p-6">
            <div className="text-white">
              <p className="text-sm text-slate-200">
                {songs.length} catalogued songs across {languageCounts.length} languages
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Clean Key Figures Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-xl p-5 sm:p-6">
          <p className="text-sm text-slate-600 dark:text-slate-400">Song Catalogue</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {songs.length}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {completeness.verifiedSongsCount} verified · {completeness.partiallyVerifiedSongsCount} partial
          </p>
        </div>

        <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-xl p-5 sm:p-6">
          <p className="text-sm text-slate-600 dark:text-slate-400">Completeness</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {completeness.overallCompletenessPct}%
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Across {completeness.rows.length} metadata fields
          </p>
        </div>

        <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-xl p-5 sm:p-6">
          <p className="text-sm text-slate-600 dark:text-slate-400">Event Categories</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {events.length}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {totalSubEvents} sub-event occasions
          </p>
        </div>

        <div className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-xl p-5 sm:p-6">
          <p className="text-sm text-slate-600 dark:text-slate-400">Pitch-Measured</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {measuredPitchCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {songs.length - measuredPitchCount} unmeasured
          </p>
        </div>
      </section>

      {/* Primary Workflow: Start by Event */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-[#1f2740]">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              Start by event
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Choose an occasion to open tailored song recommendations immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('recommend')}
            className="text-sm font-medium text-indigo-700 dark:text-violet-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open all filters
          </button>
        </div>

        <div className="mt-1">
          {primaryEvents.map(renderEventRow)}
        </div>

        {remainingEvents.length > 0 && (
          <details className="group mt-2 border-t border-slate-100 dark:border-[#1f2740]">
            <summary className="py-3.5 inline-flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-indigo-700 dark:hover:text-violet-300 cursor-pointer select-none">
              <span>Show {remainingEvents.length} more event categories</span>
              <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="pt-1">
              {remainingEvents.map(renderEventRow)}
            </div>
          </details>
        )}
      </section>

      {/* Recent Recommendations */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-[#1f2740]">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              Recent Recommendations
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Searches saved when you inspect songs in Recommendations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('recommend')}
            className="text-sm font-medium text-indigo-700 dark:text-violet-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            New search
          </button>
        </div>

        {recentRuns.length === 0 ? (
          <div className="py-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No saved recommendation runs yet. Pick an event above to see matched songs here.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('recommend')}
              className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] text-slate-800 dark:text-slate-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Browse Recommendations
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
            {recentRuns.map((run) => (
              <div
                key={run.runId}
                className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('details', run.topSongId)}
                    className="text-base font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-violet-300 text-left truncate block cursor-pointer"
                  >
                    {run.topSongName}
                  </button>
                  <p className="text-sm text-slate-600 dark:text-slate-400 truncate mt-0.5">
                    {run.label} · {run.totalMatches} match{run.totalMatches === 1 ? '' : 'es'} · {run.createdAt.slice(0, 10)}
                  </p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="text-sm font-mono tabular-nums font-semibold text-indigo-700 dark:text-violet-300">
                    {run.topCompatibility}%
                  </span>
                  <button
                    type="button"
                    onClick={() => onQuickRecommendEvent(run.eventId)}
                    className="px-3.5 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:border-indigo-500 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Open Event
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Secondary Information (Progressive Disclosure) */}
      <div className="space-y-4">
        <details className="group bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl overflow-hidden">
          <summary className="px-6 sm:px-8 py-5 flex items-center justify-between gap-4 cursor-pointer select-none hover:bg-slate-50/70 dark:hover:bg-[#141a30] transition-colors">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Featured repertoire
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Quick preview of {recentSongs.length} songs from the {songs.length}-song catalogue
              </p>
            </div>
            <ChevronDown className="w-5 h-5 text-slate-500 shrink-0 transition-transform group-open:rotate-180" />
          </summary>

          <div className="px-6 sm:px-8 pb-6 border-t border-slate-100 dark:border-[#1f2740]">
            <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
              {recentSongs.map((song) => (
                <div
                  key={song.songId}
                  className="py-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <SongArtwork song={song} size="sm" />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onNavigate('details', song.songId)}
                        className="text-base font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-violet-300 text-left truncate block cursor-pointer"
                      >
                        {song.songName}
                      </button>
                      <p className="text-sm text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {song.artist} · {song.language} · {song.category} · {song.difficulty}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('details', song.songId)}
                    className="px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Inspect
                  </button>
                </div>
              ))}
            </div>
            <div className="pt-4">
              <button
                type="button"
                onClick={() => onNavigate('catalogue')}
                className="text-sm font-medium text-indigo-700 dark:text-violet-300 hover:underline cursor-pointer"
              >
                Browse full catalogue
              </button>
            </div>
          </div>
        </details>

        <details className="group bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl overflow-hidden">
          <summary className="px-6 sm:px-8 py-5 flex items-center justify-between gap-4 cursor-pointer select-none hover:bg-slate-50/70 dark:hover:bg-[#141a30] transition-colors">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Languages and service status
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                {languageCounts.length} languages · Backend {backendStatus.online ? 'active' : 'unavailable'} · {pendingFeedbackCount} feedback pending review
              </p>
            </div>
            <ChevronDown className="w-5 h-5 text-slate-500 shrink-0 transition-transform group-open:rotate-180" />
          </summary>

          <div className="px-6 sm:px-8 py-6 border-t border-slate-100 dark:border-[#1f2740] grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Language distribution
              </h3>
              <div className="space-y-3.5">
                {languageCounts.map(([lang, count]) => {
                  const pct = Math.round((count / Math.max(1, songs.length)) * 100);
                  return (
                    <div key={lang}>
                      <div className="flex items-center justify-between text-sm mb-1.5">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{lang}</span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-100 dark:bg-[#18203a] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 dark:bg-violet-400 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Service readiness
              </h3>
              <dl className="divide-y divide-slate-100 dark:divide-[#1f2740]/80 text-sm">
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Firestore persistence</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">
                    {firestoreStatus.online ? 'Connected' : 'Offline'}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">
                    Audio pitch engine ({backendStatus.pitchAlgorithm})
                  </dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">
                    {backendStatus.online ? 'Active' : 'Unavailable'}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Lyrics analysis (Gemini)</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">
                    {backendStatus.geminiConfigured ? 'Configured' : 'API key required'}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-600 dark:text-slate-400">Feedback pending review</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {pendingFeedbackCount}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
