import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {
  LyricsReviewRecord,
  SongMaster,
} from '../types/pitchmatch';

interface LyricsIntelligencePageProps {
  songs: SongMaster[];
  initialSongId?: string | null;
  lyricsReviews: LyricsReviewRecord[];
  isAdmin: boolean;
  geminiConfigured: boolean;
  onSubmitLyricsReview: (payload: {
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
  }) => Promise<void>;
  onReviewLyricsEntry: (
    review: LyricsReviewRecord,
    decision: 'approved' | 'rejected',
    edited?: {
      themes: string[];
      moods: string[];
      events: string[];
      audience: string[];
    }
  ) => Promise<void>;
}

interface LrclibSearchHit {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string | null;
  duration: number | null;
  instrumental: boolean;
  plainLyrics: string;
  sourceUrl: string;
}

interface GeminiNlpResult {
  verificationStatus: 'ai_suggested';
  scriptDetected: string;
  detectedLanguage: string;
  suggestedThemes: string[];
  suggestedMoods: string[];
  suggestedEvents: string[];
  suggestedAudience: string[];
  rationale: string;
}

export function LyricsIntelligencePage({
  songs,
  initialSongId,
  lyricsReviews,
  isAdmin,
  geminiConfigured,
  onSubmitLyricsReview,
  onReviewLyricsEntry,
}: LyricsIntelligencePageProps) {
  const [selectedSongId, setSelectedSongId] = useState<string>(initialSongId ?? '');
  const selectedSong = songs.find((s) => s.songId === selectedSongId) ?? null;

  const [trackQuery, setTrackQuery] = useState(selectedSong?.songName ?? '');
  const [artistQuery, setArtistQuery] = useState(selectedSong?.artist ?? '');
  const [lyricsText, setLyricsText] = useState('');
  const [lyricsSource, setLyricsSource] = useState('User Provided / Manual Text');

  const [lrclibHits, setLrclibHits] = useState<LrclibSearchHit[]>([]);
  const [lrclibLoading, setLrclibLoading] = useState(false);
  const [lrclibError, setLrclibError] = useState<string | null>(null);

  const [nlpLoading, setNlpLoading] = useState(false);
  const [nlpError, setNlpError] = useState<string | null>(null);
  const [nlpResult, setNlpResult] = useState<GeminiNlpResult | null>(null);

  // Editable AI-suggested tags before queueing or approving
  const [editThemes, setEditThemes] = useState('');
  const [editMoods, setEditMoods] = useState('');
  const [editEvents, setEditEvents] = useState('');
  const [editAudience, setEditAudience] = useState('');

  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialSongId) {
      setSelectedSongId(initialSongId);
      const found = songs.find((s) => s.songId === initialSongId);
      if (found) {
        setTrackQuery(found.songName);
        setArtistQuery(found.artist);
      }
    }
  }, [initialSongId, songs]);

  function handleSelectSong(songId: string) {
    setSelectedSongId(songId);
    const found = songs.find((s) => s.songId === songId);
    if (found) {
      setTrackQuery(found.songName);
      setArtistQuery(found.artist);
    }
    setLrclibHits([]);
    setLrclibError(null);
    setNlpResult(null);
    setNlpError(null);
    setStatusMessage(null);
  }

  async function handleSearchLrclib(e: React.FormEvent) {
    e.preventDefault();
    if (!trackQuery.trim()) return;
    setLrclibLoading(true);
    setLrclibError(null);
    setLrclibHits([]);

    try {
      const params = new URLSearchParams({ track: trackQuery.trim() });
      if (artistQuery.trim()) params.set('artist', artistQuery.trim());
      const res = await fetch(`/api/external/lrclib?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setLrclibError(data.error || `LRCLIB returned HTTP ${res.status}.`);
      } else {
        const results = (data.results ?? []) as LrclibSearchHit[];
        setLrclibHits(results);
        if (results.length === 0) {
          setLrclibError('No lyrics records found on LRCLIB for this query.');
        }
      }
    } catch (err) {
      setLrclibError(err instanceof Error ? err.message : 'LRCLIB search failed.');
    } finally {
      setLrclibLoading(false);
    }
  }

  function handleUseLrclibHit(hit: LrclibSearchHit) {
    if (hit.instrumental) {
      setLrclibError('Selected LRCLIB entry is marked instrumental (no lyrics text).');
      return;
    }
    if (!hit.plainLyrics?.trim()) {
      setLrclibError('LRCLIB entry contains no plain lyrics text.');
      return;
    }
    setLyricsText(hit.plainLyrics);
    setLyricsSource(`LRCLIB (${hit.sourceUrl})`);
    setStatusMessage(`Loaded real lyrics from LRCLIB for "${hit.trackName}".`);
  }

  async function handleAnalyzeLyrics() {
    if (lyricsText.trim().length < 20) {
      setNlpError('Provide at least 20 characters of genuine song lyrics before running NLP extraction.');
      return;
    }
    setNlpLoading(true);
    setNlpError(null);
    setStatusMessage(null);

    try {
      const res = await fetch('/api/nlp/analyze-lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lyrics: lyricsText.trim(),
          songName: selectedSong?.songName || trackQuery.trim() || 'Unknown Song',
          artist: selectedSong?.artist || artistQuery.trim() || 'Unknown Artist',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNlpError(data.error || `Lyrics analysis failed with HTTP ${res.status}.`);
      } else {
        const parsed = data as GeminiNlpResult;
        setNlpResult(parsed);
        setEditThemes((parsed.suggestedThemes ?? []).join(', '));
        setEditMoods((parsed.suggestedMoods ?? []).join(', '));
        setEditEvents((parsed.suggestedEvents ?? []).join(', '));
        setEditAudience((parsed.suggestedAudience ?? []).join(', '));
      }
    } catch (err) {
      setNlpError(err instanceof Error ? err.message : 'Failed to analyze lyrics.');
    } finally {
      setNlpLoading(false);
    }
  }

  const splitTags = (raw: string) =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

  async function handleQueueForReview() {
    if (!nlpResult) return;
    await onSubmitLyricsReview({
      songId: selectedSong?.songId ?? '',
      songName: selectedSong?.songName || trackQuery.trim() || 'Unlinked Track',
      lyricsSource: lyricsSource.slice(0, 160),
      lyricsExcerpt: lyricsText.trim().slice(0, 400),
      detectedLanguage: nlpResult.detectedLanguage,
      suggestedThemes: splitTags(editThemes),
      suggestedMoods: splitTags(editMoods),
      suggestedEvents: splitTags(editEvents),
      suggestedAudience: splitTags(editAudience),
      rationale: nlpResult.rationale,
    });
    setStatusMessage('AI-suggested lyrical metadata queued for human verification.');
  }

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Lyrics Intelligence & Theme Extraction
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Fetch genuine lyrics from LRCLIB or inspect provided lyrics text via server-side Gemini NLP. All outputs remain marked AI-Suggested until approved by a reviewer.
            </p>
          </div>
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
            Gemini NLP: {geminiConfigured ? 'Configured on Server' : 'Optional (GEMINI_API_KEY needed for AI extraction)'}
          </div>
        </div>

        {/* Song Linkage & LRCLIB Fetch */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Link to Catalogue Song (Optional)
              </label>
              <select
                value={selectedSongId}
                onChange={(e) => handleSelectSong(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              >
                <option value="">Custom / Unlinked Track</option>
                {songs.map((s) => (
                  <option key={s.songId} value={s.songId}>
                    {s.songName} — {s.artist} ({s.language})
                  </option>
                ))}
              </select>
            </div>

            <form
              onSubmit={handleSearchLrclib}
              className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold  text-slate-700 dark:text-slate-300">
                  Live LRCLIB Lyrics Lookup
                </h2>
                <span className="text-xs text-slate-500">lrclib.net API</span>
              </div>
              <input
                required
                value={trackQuery}
                onChange={(e) => setTrackQuery(e.target.value)}
                placeholder="Track title (e.g. Here Comes the Sun)"
                className="w-full px-3 py-2.5 text-sm bg-white dark:bg-[#101526] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
              <input
                value={artistQuery}
                onChange={(e) => setArtistQuery(e.target.value)}
                placeholder="Artist (optional)"
                className="w-full px-3 py-2.5 text-sm bg-white dark:bg-[#101526] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
              <button
                type="submit"
                disabled={lrclibLoading}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium bg-indigo-950 hover:bg-[#0f152a] dark:bg-[#1d274a] dark:hover:bg-[#273461] text-white rounded-md cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{lrclibLoading ? 'Searching LRCLIB...' : 'Search LRCLIB'}</span>
              </button>

              {lrclibError && (
                <p className="text-xs text-red-700 dark:text-red-400 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{lrclibError}</span>
                </p>
              )}

              {lrclibHits.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1f2740] max-h-60 overflow-y-auto">
                  {lrclibHits.map((hit) => (
                    <div
                      key={hit.id}
                      className="p-2.5 bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded text-xs flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {hit.trackName}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 truncate">
                          {hit.artistName}
                          {hit.albumName ? ` · ${hit.albumName}` : ''}
                        </p>
                        <a
                          href={hit.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-indigo-700 dark:text-violet-300 hover:underline mt-0.5"
                        >
                          <span>Source</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleUseLrclibHit(hit)}
                        className="px-2.5 py-1 text-xs font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded shrink-0 cursor-pointer"
                      >
                        Load
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </form>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Genuine Lyrics Text for Analysis
              </label>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Source: {lyricsSource}
              </span>
            </div>
            <textarea
              rows={9}
              value={lyricsText}
              onChange={(e) => {
                setLyricsText(e.target.value);
                if (lyricsSource.startsWith('LRCLIB')) {
                  setLyricsSource('Edited LRCLIB / User Text');
                }
              }}
              placeholder="Paste genuine song lyrics or load a result from LRCLIB. PitchMatch never fabricates song lyrics."
              className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md font-sans leading-relaxed"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Script detection runs locally; semantic mood/theme/event inference uses server-side Gemini.
              </p>
              <button
                type="button"
                disabled={nlpLoading}
                onClick={handleAnalyzeLyrics}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{nlpLoading ? 'Analyzing Lyrics...' : 'Extract Themes & Event Fit'}</span>
              </button>
            </div>

            {nlpError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-md text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{nlpError}</span>
              </div>
            )}

            {statusMessage && (
              <div className="p-3 bg-indigo-50 dark:bg-indigo-500/12 border border-indigo-200 dark:border-indigo-500/30 rounded-md text-xs text-indigo-800 dark:text-indigo-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* AI-Suggested Extraction Output & Human Verification Editor */}
      {nlpResult && (
        <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI-Suggested Extraction (Unverified)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Detected Script: {nlpResult.scriptDetected} · Language: {nlpResult.detectedLanguage}
              </p>
            </div>
            <button
              type="button"
              onClick={handleQueueForReview}
              className="px-4 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
            >
              Submit to Human Review Queue
            </button>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md p-3">
            <span className="font-semibold">Model Rationale:</span> {nlpResult.rationale}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Suggested Themes (comma-separated)
              </label>
              <input
                value={editThemes}
                onChange={(e) => setEditThemes(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Suggested Moods
              </label>
              <input
                value={editMoods}
                onChange={(e) => setEditMoods(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Suggested Events / Occasions
              </label>
              <input
                value={editEvents}
                onChange={(e) => setEditEvents(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Suggested Audience Tags
              </label>
              <input
                value={editAudience}
                onChange={(e) => setEditAudience(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
              />
            </div>
          </div>
        </section>
      )}

      {/* Lyrics Verification Queue */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          Lyrics Extraction Review Queue ({lyricsReviews.length})
        </h2>

        {lyricsReviews.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
            No lyrics intelligence submissions queued yet. Run an analysis above and submit for human review.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80">
            {lyricsReviews.map((rev) => (
              <div key={rev.reviewId} className="py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1.5 text-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rev.songName}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      · {rev.detectedLanguage} · Status:{' '}
                      <strong className="capitalize text-slate-800 dark:text-slate-200">
                        {rev.reviewStatus}
                      </strong>
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">{rev.rationale}</p>
                  <p className="text-slate-500 dark:text-slate-400">
                    Themes: {rev.suggestedThemes.join(' · ') || 'None'} | Moods:{' '}
                    {rev.suggestedMoods.join(' · ') || 'None'} | Events:{' '}
                    {rev.suggestedEvents.join(' · ') || 'None'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Source: {rev.lyricsSource}</p>
                </div>

                {isAdmin && rev.reviewStatus === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onReviewLyricsEntry(rev, 'approved')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Approve & Merge</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onReviewLyricsEntry(rev, 'rejected')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md cursor-pointer"
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
