import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Upload, XCircle } from 'lucide-react';
import { matchAudioFilenameToSong } from '../engine/songAudioAnalysis';
import { PITCH_CLASSES } from '../engine/dataValidation';
import type {
  SongAnalysisStatus,
  SongMaster,
  SongPitchProfile,
} from '../types/pitchmatch';

interface AudioCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  mlVocalSeparationAvailable: boolean;
  vocalSeparationDefaultModel: string;
  pitchAlgorithm: string;
  tempoAlgorithm: string;
  supportedFormats: string[];
  maxFileBytes: number;
  youtubeAudioAcquisition: string;
  policyNote: string;
}

interface QueuedAudioItem {
  id: string;
  file: File;
  songId: string;
  matchReason: string;
  matchConfidence: number;
  status: 'queued' | 'processing' | 'completed' | 'needs_review' | 'skipped_unchanged' | 'failed';
  message?: string;
}

interface BulkSongAudioPanelProps {
  songs: SongMaster[];
  isAdmin: boolean;
  onApplySongAudioAnalysis?: (
    songId: string,
    pitchProfile: SongPitchProfile,
    options?: { overwriteVerified?: boolean }
  ) => Promise<void>;
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf('base64,');
      resolve(idx >= 0 ? res.slice(idx + 7) : res);
    };
    reader.onerror = () => reject(new Error(`Unable to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function BulkSongAudioPanel({
  songs,
  isAdmin,
  onApplySongAudioAnalysis,
}: BulkSongAudioPanelProps) {
  const [capabilities, setCapabilities] = useState<AudioCapabilities | null>(null);
  const [queue, setQueue] = useState<QueuedAudioItem[]>([]);
  const [isolatedVocal, setIsolatedVocal] = useState(false);
  const [overwriteVerified, setOverwriteVerified] = useState(false);
  const [singleSongId, setSingleSongId] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; currentLabel: string }>({
    done: 0,
    total: 0,
    currentLabel: '',
  });
  const [panelNotice, setPanelNotice] = useState<string | null>(null);
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const singleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/audio/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AudioCapabilities | null) => {
        if (active && data) setCapabilities(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const stats = useMemo(() => {
    let completed = 0;
    let needsReview = 0;
    let failed = 0;
    let pitchMeasured = 0;
    let tempoMeasured = 0;
    let awaitingAudio = 0;

    for (const song of songs) {
      const pp = song.pitchProfile;
      if (typeof song.tempoBpm === 'number' && Number.isFinite(song.tempoBpm)) {
        tempoMeasured += 1;
      }
      if (!pp) {
        awaitingAudio += 1;
        continue;
      }
      pitchMeasured += 1;
      const st: SongAnalysisStatus =
        pp.analysisStatus ?? (pp.reviewStatus === 'verified' ? 'completed' : 'needs_review');
      if (st === 'completed') completed += 1;
      else if (st === 'needs_review') needsReview += 1;
      else if (st === 'failed') failed += 1;
      else awaitingAudio += 1;
    }

    return {
      total: songs.length,
      completed,
      needsReview,
      failed,
      awaitingAudio,
      pitchMeasured,
      tempoMeasured,
    };
  }, [songs]);

  const songMap = useMemo(() => new Map(songs.map((s) => [s.songId, s])), [songs]);

  function handleMultiFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const added: QueuedAudioItem[] = [];
    for (const file of Array.from(fileList)) {
      const match = matchAudioFilenameToSong(file.name, songs);
      added.push({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        songId: match?.songId ?? '',
        matchReason: match ? match.reason.replace(/_/g, ' ') : 'unmatched',
        matchConfidence: match?.confidence ?? 0,
        status: file.size > MAX_UPLOAD_BYTES ? 'failed' : 'queued',
        message:
          file.size > MAX_UPLOAD_BYTES
            ? 'File exceeds 15 MB upload limit.'
            : match
              ? `Matched "${match.songName}" (${Math.round(match.confidence * 100)}%)`
              : 'Select a target song before running analysis.',
      });
    }
    setQueue((prev) => [...prev, ...added]);
    setPanelNotice(`Added ${added.length} audio file${added.length === 1 ? '' : 's'} to the analysis queue.`);
    if (multiInputRef.current) multiInputRef.current.value = '';
  }

  function handleSingleFileSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    if (!singleSongId) {
      setPanelNotice('Choose a catalogue song before selecting an audio file.');
      return;
    }
    const file = fileList[0];
    const song = songMap.get(singleSongId);
    const item: QueuedAudioItem = {
      id: `${file.name}-${file.size}-${Date.now()}`,
      file,
      songId: singleSongId,
      matchReason: 'manual selection',
      matchConfidence: 1,
      status: file.size > MAX_UPLOAD_BYTES ? 'failed' : 'queued',
      message:
        file.size > MAX_UPLOAD_BYTES
          ? 'File exceeds 15 MB upload limit.'
          : `Assigned to "${song?.songName ?? singleSongId}"`,
    };
    setQueue((prev) => [...prev, item]);
    setPanelNotice(`Queued "${file.name}" for "${song?.songName ?? singleSongId}".`);
    if (singleInputRef.current) singleInputRef.current.value = '';
  }

  async function runItems(targetItems: QueuedAudioItem[], forceOverwrite = false) {
    if (!isAdmin || !onApplySongAudioAnalysis || targetItems.length === 0 || isRunning) return;
    setIsRunning(true);
    setPanelNotice(null);
    setProgress({ done: 0, total: targetItems.length, currentLabel: '' });

    let doneCount = 0;
    let completedCount = 0;
    let reviewCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const item of targetItems) {
      const targetSong = songMap.get(item.songId);
      setProgress({
        done: doneCount,
        total: targetItems.length,
        currentLabel: `${item.file.name} -> ${targetSong?.songName ?? 'unassigned'}`,
      });

      if (!item.songId || !targetSong) {
        failedCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'failed', message: 'No target song selected.' } : q
          )
        );
        doneCount += 1;
        continue;
      }

      if (item.file.size > MAX_UPLOAD_BYTES) {
        failedCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? { ...q, status: 'failed', message: 'File exceeds 15 MB limit.' }
              : q
          )
        );
        doneCount += 1;
        continue;
      }

      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'processing', message: 'Analyzing audio...' } : q))
      );

      try {
        const base64Audio = await readFileAsBase64(item.file);
        const allowOverwrite = overwriteVerified || forceOverwrite;
        const resp = await fetch('/api/audio/analyze-song', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            songId: targetSong.songId,
            songName: targetSong.songName,
            singerCombination: targetSong.singerCombination,
            fileName: item.file.name,
            base64Audio,
            isolatedVocal,
            method: 'pyin',
            existingFingerprint: forceOverwrite ? null : (targetSong.pitchProfile?.audioFingerprint ?? null),
            existingReviewStatus: targetSong.pitchProfile?.reviewStatus ?? null,
            overwriteVerified: allowOverwrite,
          }),
        });
        const data = (await resp.json()) as {
          status?: string;
          skippedUnchanged?: boolean;
          pitchProfile?: SongPitchProfile | null;
          error?: string;
          report?: { message?: string; vocalSeparationModel?: string; durationSec?: number };
        };

        if (!resp.ok) {
          throw new Error(data.error || `Server returned HTTP ${resp.status}.`);
        }

        if (data.skippedUnchanged) {
          skippedCount += 1;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'skipped_unchanged',
                    message: data.report?.message || 'Unchanged audio fingerprint; skipped.',
                  }
                : q
            )
          );
        } else if (data.pitchProfile) {
          await onApplySongAudioAnalysis(targetSong.songId, data.pitchProfile, {
            overwriteVerified: allowOverwrite,
          });
          if (data.status === 'completed') completedCount += 1;
          else reviewCount += 1;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: data.status === 'completed' ? 'completed' : 'needs_review',
                    message: `${data.pitchProfile!.dominantPitchClass ?? data.pitchProfile!.tonicSa} · ${Math.round(data.pitchProfile!.minHz)}–${Math.round(data.pitchProfile!.maxHz)} Hz · BPM ${data.pitchProfile!.tempoBpm ?? 'unmeasured'} · ${data.report?.vocalSeparationModel ?? 'dsp'}`,
                  }
                : q
            )
          );
        } else {
          failedCount += 1;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'failed',
                    message: data.error || 'No reliable vocal pitch detected.',
                  }
                : q
            )
          );
        }
      } catch (err) {
        failedCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  status: 'failed',
                  message: err instanceof Error ? err.message : 'Analysis request failed.',
                }
              : q
          )
        );
      }

      doneCount += 1;
      setProgress({ done: doneCount, total: targetItems.length, currentLabel: '' });
    }

    setIsRunning(false);
    setPanelNotice(
      `Finished ${targetItems.length} file(s): ${completedCount} completed, ${reviewCount} needs review, ${skippedCount} skipped unchanged, ${failedCount} failed. All new profiles stay Pending Admin Review.`
    );
  }

  const queuedCount = queue.filter((q) => q.status === 'queued').length;
  const failedItems = queue.filter((q) => q.status === 'failed');

  return (
    <div className="mt-4 p-4 rounded-xl bg-slate-50/90 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Bulk Song Audio Analysis
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 max-w-2xl">
            Upload legally obtained song audio or isolated vocal stems (.wav, .mp3, .m4a, .flac, .ogg, .webm up to 15 MB).
            Tempo (BPM) is measured from the full mix and vocal pitch profile from the vocal stem. YouTube ripping is disabled.
          </p>
        </div>
        <div className="text-xs text-slate-600 dark:text-slate-400 text-right">
          <div>
            Decoder: <span className="font-medium text-slate-800 dark:text-slate-200">{capabilities ? (capabilities.ffmpegAvailable ? 'FFmpeg + Native WAV' : 'Native WAV only') : 'Checking...'}</span>
          </div>
          <div>
            Separation: <span className="font-medium text-slate-800 dark:text-slate-200">{capabilities ? (capabilities.mlVocalSeparationAvailable ? 'Demucs ML' : 'DSP mid + bandpass fallback') : 'Checking...'}</span>
          </div>
        </div>
      </div>

      {/* Live catalogue analysis counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Total songs</div>
          <div className="text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">{stats.total}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Completed</div>
          <div className="text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{stats.completed}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Awaiting audio</div>
          <div className="text-base font-semibold tabular-nums text-slate-700 dark:text-slate-300">{stats.awaitingAudio}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Needs review</div>
          <div className="text-base font-semibold tabular-nums text-amber-700 dark:text-amber-400">{stats.needsReview}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Pitch measured</div>
          <div className="text-base font-semibold tabular-nums text-indigo-700 dark:text-indigo-400">{stats.pitchMeasured}</div>
        </div>
        <div className="p-2.5 rounded-lg bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740]">
          <div className="text-slate-500 dark:text-slate-400">Tempo measured</div>
          <div className="text-base font-semibold tabular-nums text-indigo-700 dark:text-indigo-400">{stats.tempoMeasured}</div>
        </div>
      </div>

      {!capabilities?.mlVocalSeparationAvailable && capabilities && (
        <div className="flex items-start gap-2 text-xs p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            ML vocal separation (Demucs/Spleeter) is not installed in this container. Full-mix uploads use DSP mid-channel + 85–3800 Hz bandpass filtering and are flagged as Needs Review. For cleanest vocal pitch detection, upload an isolated solo vocal stem and check the option below.
          </span>
        </div>
      )}

      {isAdmin && onApplySongAudioAnalysis ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isolatedVocal}
                onChange={(e) => setIsolatedVocal(e.target.checked)}
                className="rounded border-slate-300 dark:border-[#2a3454]"
              />
              Audio is already an isolated solo vocal stem
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={overwriteVerified}
                onChange={(e) => setOverwriteVerified(e.target.checked)}
                className="rounded border-slate-300 dark:border-[#2a3454]"
              />
              Allow overwriting verified profiles
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <input
              ref={multiInputRef}
              type="file"
              accept=".wav,.mp3,.m4a,.aac,.flac,.ogg,.opus,.webm,audio/*"
              multiple
              onChange={(e) => handleMultiFilesSelected(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={isRunning}
              onClick={() => multiInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3454] bg-white dark:bg-[#101526] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#172038] font-medium cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Add Bulk Audio Files
            </button>

            <select
              aria-label="Select song for single audio upload"
              value={singleSongId}
              onChange={(e) => setSingleSongId(e.target.value)}
              className="px-2.5 py-2 rounded-md border border-slate-300 dark:border-[#2a3454] bg-white dark:bg-[#101526] text-slate-800 dark:text-slate-200 max-w-xs"
            >
              <option value="">Single song upload...</option>
              {songs.map((s) => (
                <option key={s.songId} value={s.songId}>
                  {s.songName} ({s.language})
                </option>
              ))}
            </select>

            <input
              ref={singleInputRef}
              type="file"
              accept=".wav,.mp3,.m4a,.aac,.flac,.ogg,.opus,.webm,audio/*"
              onChange={(e) => handleSingleFileSelected(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={isRunning || !singleSongId}
              onClick={() => singleInputRef.current?.click()}
              className="px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3454] bg-white dark:bg-[#101526] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#172038] font-medium cursor-pointer disabled:opacity-50"
            >
              Queue Single File
            </button>

            <button
              type="button"
              disabled={isRunning || queuedCount === 0}
              onClick={() => runItems(queue.filter((q) => q.status === 'queued'))}
              className="px-3.5 py-2 rounded-md bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {isRunning ? 'Analyzing...' : `Start Bulk Analysis (${queuedCount})`}
            </button>

            {failedItems.length > 0 && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => runItems(failedItems, true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Failed ({failedItems.length})
              </button>
            )}

            {queue.length > 0 && !isRunning && (
              <button
                type="button"
                onClick={() => setQueue([])}
                className="px-2.5 py-2 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                Clear queue
              </button>
            )}
          </div>

          {isRunning && progress.total > 0 && (
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Processing {progress.done + 1 <= progress.total ? progress.done + 1 : progress.total} of {progress.total}</span>
                <span className="truncate max-w-md">{progress.currentLabel}</span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-[#1f2740] overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {panelNotice && (
            <p className="text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg px-3 py-2">
              {panelNotice}
            </p>
          )}

          {queue.length > 0 && (
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-[#1f2740] bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg text-xs">
              {queue.map((item) => (
                <div key={item.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-[200px] flex-1">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.file.name}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.message || item.matchReason}
                    </div>
                  </div>
                  <select
                    aria-label={`Target song for ${item.file.name}`}
                    value={item.songId}
                    disabled={isRunning}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const nextSong = songMap.get(nextId);
                      setQueue((prev) =>
                        prev.map((q) =>
                          q.id === item.id
                            ? {
                                ...q,
                                songId: nextId,
                                matchReason: 'manual selection',
                                status: q.file.size > MAX_UPLOAD_BYTES ? 'failed' : 'queued',
                                message: nextSong ? `Assigned to "${nextSong.songName}"` : 'Select a song.',
                              }
                            : q
                        )
                      );
                    }}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-[#2a3454] bg-slate-50 dark:bg-[#0b0f1e] max-w-[220px]"
                  >
                    <option value="">-- Assign song --</option>
                    {songs.map((s) => (
                      <option key={s.songId} value={s.songId}>
                        {s.songName}
                      </option>
                    ))}
                  </select>
                  <div className="w-28 text-right font-medium flex items-center justify-end gap-1">
                    {item.status === 'completed' && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Completed
                      </span>
                    )}
                    {item.status === 'needs_review' && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5" /> Review
                      </span>
                    )}
                    {item.status === 'failed' && (
                      <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
                        <XCircle className="w-3.5 h-3.5" /> Failed
                      </span>
                    )}
                    {item.status === 'skipped_unchanged' && (
                      <span className="text-slate-500 dark:text-slate-400">Skipped</span>
                    )}
                    {item.status === 'processing' && (
                      <span className="text-indigo-600 dark:text-indigo-400">Running...</span>
                    )}
                    {item.status === 'queued' && (
                      <span className="text-slate-600 dark:text-slate-400">Queued</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Sign in with an administrator account to upload audio and run bulk pitch/tempo analysis.
        </p>
      )}
    </div>
  );
}

/** Compact octave-free 12-note pitch-class distribution bar chart (C..B). */
export function PitchDistributionStrip({
  distribution,
  dominantPitchClass,
}: {
  distribution?: SongPitchProfile['pitchDistribution'];
  dominantPitchClass?: SongPitchProfile['dominantPitchClass'];
}) {
  if (!distribution || Object.keys(distribution).length === 0) return null;
  const maxPct = Math.max(...PITCH_CLASSES.map((pc) => distribution[pc] ?? 0), 1);

  return (
    <div className="pt-2 space-y-1">
      <div className="text-xs text-slate-600 dark:text-slate-400">
        Pitch-class distribution (C–B, voiced frames)
        {dominantPitchClass ? (
          <span className="ml-2 font-medium text-indigo-700 dark:text-indigo-300">
            Dominant: {dominantPitchClass}
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-12 gap-1 items-end h-12">
        {PITCH_CLASSES.map((pc) => {
          const pct = distribution[pc] ?? 0;
          const heightPct = pct > 0 ? Math.max(12, Math.round((pct / maxPct) * 100)) : 4;
          const isDom = pc === dominantPitchClass;
          return (
            <div key={pc} className="flex flex-col items-center gap-0.5" title={`${pc}: ${pct}%`}>
              <div className="w-full h-7 flex items-end">
                <div
                  className={`w-full rounded-sm ${
                    pct === 0
                      ? 'bg-slate-200/70 dark:bg-[#1f2740]'
                      : isDom
                        ? 'bg-indigo-600 dark:bg-indigo-400'
                        : 'bg-indigo-300 dark:bg-indigo-700/80'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400 leading-none">
                {pc}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
