import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileAudio,
  Mic,
  RotateCcw,
  Save,
  Sliders,
  Square,
} from 'lucide-react';
import {
  analyzePcmAudio,
  applyVocalBandFocusFilter,
  evaluatePitchBenchmark,
  generateSyntheticReferenceSignal,
  hzToNoteName,
  hzToPitchClass,
  noteNameToHz,
  PITCH_ALGORITHM_COMPARISON,
  PITCH_CLASSES,
  TONIC_OPTIONS,
  type PitchEvaluationMetrics,
} from '../engine/pitchAnalysis';
import type {
  PitchAnalysisResult,
  PitchClass,
  SingerVocalProfile,
  SongMaster,
} from '../types/pitchmatch';

interface AudioPitchPageProps {
  songs: SongMaster[];
  initialSongId?: string | null;
  singerProfile: SingerVocalProfile;
  analysisHistory: Array<{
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
  }>;
  onUpdateSingerProfile: (profile: SingerVocalProfile) => Promise<void>;
  onResetSingerPitch?: () => Promise<void>;
  onSaveAnalysis: (result: PitchAnalysisResult, songId?: string) => Promise<void>;
  onAttachPitchToSong: (songId: string, result: PitchAnalysisResult) => Promise<void>;
}

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

export function AudioPitchPage({
  songs,
  initialSongId,
  singerProfile,
  analysisHistory,
  onUpdateSingerProfile,
  onResetSingerPitch,
  onSaveAnalysis,
  onAttachPitchToSong,
}: AudioPitchPageProps) {
  const [analysisMode, setAnalysisMode] = useState<'singer' | 'song'>(
    initialSongId ? 'song' : 'singer'
  );
  const [inputTab, setInputTab] = useState<'mic' | 'upload' | 'manual'>('mic');
  const [selectedSongId, setSelectedSongId] = useState(initialSongId ?? '');
  const [pitchMethod, setPitchMethod] = useState<'pyin' | 'yin'>('pyin');
  const [manualTonicSa, setManualTonicSa] = useState<string>('');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [currentResult, setCurrentResult] = useState<PitchAnalysisResult | null>(null);
  const [lastProcessingMs, setLastProcessingMs] = useState<number | null>(null);
  const [cautionAcknowledged, setCautionAcknowledged] = useState(false);

  // Simple manual pitch-class state (no octave numbers forced)
  const [manualPitchClass, setManualPitchClass] = useState<PitchClass>(
    singerProfile.preferredPitchClass ?? hzToPitchClass(noteNameToHz(singerProfile.preferredSa))
  );

  // Live microphone recording state
  const [isStartingMic, setIsStartingMic] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [vocalFocusDsp, setVocalFocusDsp] = useState(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const pcmSampleCountRef = useRef(0);
  const pcmSampleRateRef = useRef(44100);
  const peakLevelRef = useRef(0);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const startMsRef = useRef<number>(0);
  const stopRequestedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Advanced / research panels
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showBenchmarks, setShowBenchmarks] = useState(false);
  const [benchmarkData, setBenchmarkData] = useState<{
    pyin: PitchEvaluationMetrics[];
    yin: PitchEvaluationMetrics[];
  } | null>(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);

  // Advanced singer range editor state
  const [lowHz, setLowHz] = useState(singerProfile.lowHz);
  const [highHz, setHighHz] = useState(singerProfile.highHz);
  const [preferredSa, setPreferredSa] = useState(singerProfile.preferredSa);
  const [registerComfort, setRegisterComfort] = useState(singerProfile.registerComfort);
  const [experienceLevel, setExperienceLevel] = useState(singerProfile.experienceLevel);

  useEffect(() => {
    setLowHz(singerProfile.lowHz);
    setHighHz(singerProfile.highHz);
    setPreferredSa(singerProfile.preferredSa);
    setRegisterComfort(singerProfile.registerComfort);
    setExperienceLevel(singerProfile.experienceLevel);
    if (singerProfile.preferredPitchClass) {
      setManualPitchClass(singerProfile.preferredPitchClass);
    }
  }, [singerProfile]);

  useEffect(() => {
    return () => {
      cleanupMic();
    };
  }, []);

  function cleanupMic() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore already disconnected node
      }
      processorRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // ignore
      }
      silentGainRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    mediaRecorderRef.current = null;
    setMicLevel(0);
  }

  function formatMicError(err: unknown): string {
    const domErr = err as { name?: string; message?: string } | null;
    const name = domErr?.name ?? '';
    const msg = domErr?.message ?? '';

    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone permission was blocked. Click the lock/mic icon in your browser address bar, allow Microphone for this site, and try again (or upload a recording / select your pitch manually).';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was detected on this device. Connect or enable a microphone, or upload a recording / choose your pitch manually.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is busy or unavailable (it may be used by another app or tab). Close other audio apps and try again.';
    }
    if (name === 'SecurityError') {
      return 'Microphone access was blocked by browser security policy. Open the app over HTTPS (not an insecure HTTP URL) and allow microphone access.';
    }
    if (name === 'OverconstrainedError') {
      return 'Your microphone did not support the requested audio settings. Please try again or upload a recording.';
    }
    if (name === 'AbortError') {
      return 'Microphone startup was interrupted. Please click Start Recording again.';
    }
    return msg
      ? `Microphone error: ${msg}. You can retry, upload a recording, or select your pitch manually.`
      : 'Unable to access the microphone. Check browser permissions or upload a recording instead.';
  }

  async function requestMicStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? '';
      // Do not re-prompt if the user explicitly denied permission or no device exists
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'NotFoundError' ||
        name === 'DevicesNotFoundError' ||
        name === 'SecurityError'
      ) {
        throw err;
      }
      // Fall back to default browser audio constraints for mics/drivers that reject raw flags
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
  }

  async function analyzeCapturedPcm(chunks: Float32Array[], sampleRate: number, peakLevel: number) {
    const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
    const durationSec = totalSamples / Math.max(1, sampleRate);
    if (totalSamples === 0 || durationSec < 0.25) {
      setError(
        `Recording is too short (${durationSec.toFixed(2)}s). Please sing for at least 1–4 seconds before stopping.`
      );
      return;
    }
    if (peakLevel < 0.004) {
      setError(
        'No voice signal was detected from your microphone. Check that your mic is unmuted and selected as the browser input device, then try again.'
      );
      return;
    }

    const mono = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      mono.set(chunk, offset);
      offset += chunk.length;
    }
    const processedSamples =
      analysisMode === 'song' && vocalFocusDsp
        ? applyVocalBandFocusFilter(mono, sampleRate)
        : mono;

    const label =
      analysisMode === 'song' ? 'Recorded Song Excerpt (Mic)' : 'My Voice Recording (Mic)';
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const analysis = analyzePcmAudio(processedSamples, sampleRate, {
      label,
      sourceType: 'microphone',
      manualTonicSa: manualTonicSa || null,
      method: pitchMethod,
    });
    const elapsedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    );
    setLastProcessingMs(elapsedMs);
    setCautionAcknowledged(false);
    setCurrentResult(analysis);
    await onSaveAnalysis(analysis, analysisMode === 'song' ? selectedSongId : '');
    const pcNote = analysis.suggestedPitchClass
      ? ` Suggested pitch: ${analysis.suggestedPitchClass}.`
      : '';
    setStatusMsg(
      `Analyzed "${label}" with ${analysis.algorithmVersion} in ${elapsedMs} ms.${pcNote} Review and confirm below.`
    );
  }

  async function decodeAndAnalyzeBlob(
    blob: Blob,
    label: string,
    sourceType: 'uploaded_audio' | 'microphone'
  ) {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      let audioBuffer: AudioBuffer;
      try {
        audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      } catch {
        throw new Error(
          'Your browser could not decode this audio format (common with some WebM/Opus or MP4 containers). Please try uploading a standard PCM WAV or MP3 clip, or select your pitch manually.'
        );
      }
      if (audioBuffer.duration < 0.25) {
        throw new Error(
          `Audio clip is too short (${audioBuffer.duration.toFixed(2)}s). Please record or upload at least 1–3 seconds of clear singing.`
        );
      }
      let mono: Float32Array;
      let side: Float32Array | null = null;
      const sr = audioBuffer.sampleRate;
      const extractSlice = (startSample: number, count: number) => {
        const m = new Float32Array(count);
        const s = audioBuffer.numberOfChannels === 2 ? new Float32Array(count) : null;
        if (audioBuffer.numberOfChannels === 2) {
          const lCh = audioBuffer.getChannelData(0);
          const rCh = audioBuffer.getChannelData(1);
          for (let i = 0; i < count; i++) {
            m[i] = (lCh[startSample + i] + rCh[startSample + i]) * 0.5;
            s![i] = (lCh[startSample + i] - rCh[startSample + i]) * 0.5;
          }
        } else {
          for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
            const chData = audioBuffer.getChannelData(ch);
            for (let i = 0; i < count; i++) {
              m[i] += chData[startSample + i] / audioBuffer.numberOfChannels;
            }
          }
        }
        return { m, s };
      };

      // For long songs (> 65s), sample 3 representative 20s segments (20%, 50%, 80%)
      // to avoid pure instrumental intros / tanpura openings distorting the pitch profile.
      if (analysisMode === 'song' && audioBuffer.length > sr * 65) {
        const segLen = sr * 20;
        const maxStart = audioBuffer.length - segLen;
        const starts = [Math.floor(maxStart * 0.2), Math.floor(maxStart * 0.5), Math.floor(maxStart * 0.8)];
        mono = new Float32Array(segLen * starts.length);
        side = audioBuffer.numberOfChannels === 2 ? new Float32Array(segLen * starts.length) : null;
        starts.forEach((st, idx) => {
          const { m, s } = extractSlice(st, segLen);
          mono.set(m, idx * segLen);
          if (side && s) side.set(s, idx * segLen);
        });
      } else {
        const maxSamples = Math.min(audioBuffer.length, sr * 60);
        const extracted = extractSlice(0, maxSamples);
        mono = extracted.m;
        side = extracted.s;
      }

      const processedSamples =
        analysisMode === 'song' && vocalFocusDsp
          ? applyVocalBandFocusFilter(mono, sr, side)
          : mono;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const analysis = analyzePcmAudio(processedSamples, sr, {
        label,
        sourceType,
        manualTonicSa: manualTonicSa || null,
        method: pitchMethod,
        mode: analysisMode === 'song' ? 'song' : 'vocal',
      });
      const elapsedMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
      );
      setLastProcessingMs(elapsedMs);
      setCautionAcknowledged(false);
      setCurrentResult(analysis);
      await onSaveAnalysis(analysis, analysisMode === 'song' ? selectedSongId : '');
      const pcNote = analysis.suggestedPitchClass
        ? ` Suggested pitch: ${analysis.suggestedPitchClass}.`
        : '';
      setStatusMsg(
        `Analyzed "${label}" with ${analysis.algorithmVersion} in ${elapsedMs} ms.${pcNote} Review and confirm below.`
      );
    } finally {
      await ctx.close();
    }
  }

  async function finalizePcmRecording() {
    const chunks = pcmChunksRef.current;
    const sampleRate = pcmSampleRateRef.current;
    const peak = peakLevelRef.current;
    pcmChunksRef.current = [];
    pcmSampleCountRef.current = 0;
    peakLevelRef.current = 0;
    cleanupMic();
    setIsRecording(false);
    setProcessing(true);
    try {
      await analyzeCapturedPcm(chunks, sampleRate, peak);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not analyze microphone recording. Please try again.'
      );
    } finally {
      setProcessing(false);
    }
  }

  async function handleStartMicRecording() {
    if (isStartingMic || isRecording || processing) return;
    setError(null);
    setStatusMsg(null);
    stopRequestedRef.current = false;

    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setError(
        'Microphone access requires HTTPS (or localhost). Open PitchMatch on HTTPS or upload a recording instead.'
      );
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(
        'Microphone access is not available in this browser. Upload a recording or select your pitch manually.'
      );
      return;
    }

    setIsStartingMic(true);
    try {
      const stream = await requestMicStream();
      if (stopRequestedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const meterCtx = new AudioCtx();
      audioCtxRef.current = meterCtx;
      if (meterCtx.state === 'suspended') {
        await meterCtx.resume();
      }
      pcmSampleRateRef.current = meterCtx.sampleRate;
      pcmChunksRef.current = [];
      pcmSampleCountRef.current = 0;
      peakLevelRef.current = 0;

      const source = meterCtx.createMediaStreamSource(stream);
      sourceNodeRef.current = source;

      // Live level meter & waveform via AnalyserNode
      const analyser = meterCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const timeData = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        analyser.getByteTimeDomainData(timeData);
        let sum = 0;
        for (let i = 0; i < timeData.length; i++) {
          const norm = (timeData[i] - 128) / 128;
          sum += norm * norm;
        }
        const rms = Math.sqrt(sum / timeData.length);
        setMicLevel(Math.min(100, Math.round(rms * 280)));

        const canvas = waveformCanvasRef.current;
        if (canvas) {
          const rect = canvas.getBoundingClientRect();
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const targetW = Math.max(300, Math.round(rect.width * dpr));
          const targetH = Math.max(80, Math.round(rect.height * dpr));
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const cctx = canvas.getContext('2d');
          if (cctx) {
            const w = canvas.width;
            const h = canvas.height;
            cctx.clearRect(0, 0, w, h);
            cctx.strokeStyle = 'rgba(99, 102, 241, 0.25)';
            cctx.lineWidth = Math.max(1, dpr);
            cctx.beginPath();
            cctx.moveTo(0, h / 2);
            cctx.lineTo(w, h / 2);
            cctx.stroke();

            cctx.strokeStyle = '#8b5cf6';
            cctx.lineWidth = Math.max(1.5, 2 * dpr);
            cctx.beginPath();
            const sliceWidth = w / timeData.length;
            let x = 0;
            for (let i = 0; i < timeData.length; i++) {
              const v = timeData[i] / 128.0;
              const y = (v * h) / 2;
              if (i === 0) cctx.moveTo(x, y);
              else cctx.lineTo(x, y);
              x += sliceWidth;
            }
            cctx.stroke();
          }
        }
        meterRafRef.current = window.requestAnimationFrame(updateMeter);
      };
      meterRafRef.current = window.requestAnimationFrame(updateMeter);

      // Capture raw Float32 PCM directly (avoids WebM/Opus & MediaRecorder decode failures across Safari/Chrome/iframes)
      const maxSamples = meterCtx.sampleRate * 30;
      if (typeof meterCtx.createScriptProcessor === 'function') {
        const processor = meterCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = meterCtx.createGain();
        silentGain.gain.value = 0;
        processor.onaudioprocess = (ev) => {
          const input = ev.inputBuffer.getChannelData(0);
          const remaining = maxSamples - pcmSampleCountRef.current;
          if (remaining <= 0) return;
          const copyLen = Math.min(input.length, remaining);
          const copy = new Float32Array(copyLen);
          for (let i = 0; i < copyLen; i++) {
            const s = input[i];
            copy[i] = s;
            const abs = Math.abs(s);
            if (abs > peakLevelRef.current) peakLevelRef.current = abs;
          }
          pcmChunksRef.current.push(copy);
          pcmSampleCountRef.current += copyLen;
        };
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(meterCtx.destination);
        processorRef.current = processor;
        silentGainRef.current = silentGain;
      } else if (typeof MediaRecorder !== 'undefined') {
        // Legacy fallback if ScriptProcessor is unavailable
        recordedChunksRef.current = [];
        let preferredMime = '';
        try {
          if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
            preferredMime = 'audio/webm;codecs=opus';
          } else if (MediaRecorder.isTypeSupported('audio/webm')) {
            preferredMime = 'audio/webm';
          } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
            preferredMime = 'audio/mp4';
          }
        } catch {
          preferredMime = '';
        }
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          const chunks = recordedChunksRef.current;
          cleanupMic();
          setIsRecording(false);
          if (chunks.length === 0) {
            setError('No audio was captured. Please try recording for 3–8 seconds.');
            return;
          }
          setProcessing(true);
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || preferredMime || 'audio/webm' });
            await decodeAndAnalyzeBlob(
              blob,
              analysisMode === 'song' ? 'Recorded Song Excerpt (Mic)' : 'My Voice Recording (Mic)',
              'microphone'
            );
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : 'Could not decode or analyze microphone recording.'
            );
          } finally {
            setProcessing(false);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start(250);
      } else {
        throw new Error('This browser does not support Web Audio capture or MediaRecorder.');
      }

      startMsRef.current = Date.now();
      setIsRecording(true);
      setRecordingSec(0);
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startMsRef.current) / 1000);
        setRecordingSec(Math.min(30, elapsed));
        if (elapsed >= 30) {
          handleStopMicRecording();
        }
      }, 250);
    } catch (err) {
      cleanupMic();
      setIsRecording(false);
      setError(formatMicError(err));
    } finally {
      setIsStartingMic(false);
    }
  }

  function handleStopMicRecording() {
    stopRequestedRef.current = true;
    if (processorRef.current) {
      void finalizePcmRecording();
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      return;
    }
    cleanupMic();
    setIsRecording(false);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatusMsg(null);

    if (file.size > MAX_AUDIO_BYTES) {
      setError('Audio file exceeds 15 MB limit. Upload a 10–45 second excerpt.');
      return;
    }

    const allowedExt = /\.(wav|mp3|ogg|flac|m4a|webm)$/i.test(file.name);
    if (!allowedExt && !file.type.startsWith('audio/')) {
      setError('Unsupported file format. Please upload WAV, MP3, OGG, FLAC, M4A, or WebM audio.');
      return;
    }

    setProcessing(true);
    try {
      // Uncompressed WAV files try server-side RIFF WAV endpoint first
      if (file.name.toLowerCase().endsWith('.wav') && file.size <= 10 * 1024 * 1024) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const base64Wav = btoa(binary);
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const res = await fetch('/api/audio/analyze-wav', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            base64Wav,
            label: file.name,
            manualTonicSa: manualTonicSa || null,
            method: pitchMethod,
            sourceType: 'uploaded_audio',
            vocalFocus: analysisMode === 'song' && vocalFocusDsp,
            mode: analysisMode === 'song' ? 'song' : 'vocal',
          }),
        });
        if (res.ok) {
          const elapsedMs = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
          );
          const data = (await res.json()) as { analysis: PitchAnalysisResult };
          setLastProcessingMs(elapsedMs);
          setCautionAcknowledged(false);
          setCurrentResult(data.analysis);
          await onSaveAnalysis(data.analysis, analysisMode === 'song' ? selectedSongId : '');
          setStatusMsg(
            `Analyzed "${file.name}" via server WAV ${data.analysis.algorithmVersion} in ${elapsedMs} ms. Suggested pitch: ${data.analysis.suggestedPitchClass ?? data.analysis.tonicSa}.`
          );
          setProcessing(false);
          e.target.value = '';
          return;
        }
      }

      await decodeAndAnalyzeBlob(file, file.name, 'uploaded_audio');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to decode or extract voiced pitch from this audio file.'
      );
    } finally {
      setProcessing(false);
      e.target.value = '';
    }
  }

  async function handleConfirmSuggestedPitch() {
    if (!currentResult || currentResult.sourceType === 'synthetic_reference') return;
    if (currentResult.suitabilityStatus === 'unsuitable' || currentResult.confidence < 0.5) {
      setError(
        'Cannot confirm an unreliable pitch detection. Please re-record a clearer sustained note in a quiet room or select your pitch manually.'
      );
      return;
    }
    if (currentResult.suitabilityStatus === 'caution' && !cautionAcknowledged) {
      setError('Please check the acknowledgment box below before confirming a caution-rated pitch detection.');
      return;
    }
    setError(null);
    const pitchClass: PitchClass =
      currentResult.suggestedPitchClass ?? hzToPitchClass(currentResult.medianHz);
    const observedSpanSemitones =
      currentResult.minHz > 0 && currentResult.maxHz > currentResult.minHz
        ? 12 * Math.log2(currentResult.maxHz / currentResult.minHz)
        : 0;
    // Only overwrite full comfortable vocal range when sample spans >= 6 semitones
    const updateFullRange = observedSpanSemitones >= 6;
    const next: SingerVocalProfile = {
      ...singerProfile,
      lowHz: updateFullRange ? currentResult.minHz : singerProfile.lowHz,
      highHz: updateFullRange ? currentResult.maxHz : singerProfile.highHz,
      preferredSa: currentResult.tonicSa,
      preferredPitchClass: pitchClass,
      pitchSource: currentResult.sourceType === 'microphone' ? 'microphone' : 'uploaded_audio',
      pitchConfirmedAt: new Date().toISOString(),
    };
    setLowHz(next.lowHz);
    setHighHz(next.highHz);
    setPreferredSa(next.preferredSa);
    setManualPitchClass(pitchClass);
    await onUpdateSingerProfile(next);
    setStatusMsg(
      updateFullRange
        ? `Confirmed! Active singer pitch (${pitchClass}) and observed vocal range (${currentResult.minNote}–${currentResult.maxNote}) are saved and active in Recommendations.`
        : `Confirmed! Active preferred pitch class (${pitchClass}, Sa ${currentResult.tonicSa}) saved. Your existing vocal range was preserved because this short clip spanned only ${observedSpanSemitones.toFixed(1)} semitones (< 6 required to update full range).`
    );
  }

  async function handleConfirmManualPitchClass() {
    const matchedOpt =
      TONIC_OPTIONS.find((t) => t.pitchClass === manualPitchClass && t.note.endsWith('4')) ??
      TONIC_OPTIONS.find((t) => t.pitchClass === manualPitchClass);
    const next: SingerVocalProfile = {
      ...singerProfile,
      preferredPitchClass: manualPitchClass,
      preferredSa: matchedOpt ? matchedOpt.note : `${manualPitchClass}4`,
      pitchSource: 'manual_pitch_class',
      pitchConfirmedAt: new Date().toISOString(),
    };
    setPreferredSa(next.preferredSa);
    await onUpdateSingerProfile(next);
    setStatusMsg(
      `Saved pitch class "${manualPitchClass}" as your active singer pitch until changed or reset.`
    );
  }

  async function handleSaveManualRange(e: React.FormEvent) {
    e.preventDefault();
    if (highHz <= lowHz) {
      setError('Upper pitch (Hz) must be greater than lower pitch (Hz).');
      return;
    }
    setError(null);
    const pc = hzToPitchClass(noteNameToHz(preferredSa));
    await onUpdateSingerProfile({
      displayName: singerProfile.displayName,
      lowHz,
      highHz,
      preferredSa,
      preferredPitchClass: pc,
      pitchSource: 'manual_range',
      pitchConfirmedAt: new Date().toISOString(),
      registerComfort,
      experienceLevel,
    });
    setManualPitchClass(pc);
    setStatusMsg('Saved advanced vocal Hz range profile.');
  }

  async function handleAttachToSong() {
    if (!currentResult || !selectedSongId) return;
    if (currentResult.sourceType === 'synthetic_reference') {
      setError('Synthetic calibration signals cannot be attached as a real song pitch profile.');
      return;
    }
    if (currentResult.suitabilityStatus === 'unsuitable' || currentResult.confidence < 0.55) {
      setError(
        `Cannot attach an unreliable recording (suitability: ${currentResult.suitabilityStatus ?? 'unknown'}, confidence: ${Math.round(currentResult.confidence * 100)}% < 55%). Upload a clean solo-vocal recording instead.`
      );
      return;
    }
    setError(null);
    try {
      await onAttachPitchToSong(selectedSongId, currentResult);
      const attachedBpm =
        typeof currentResult.tempoBpm === 'number' && (currentResult.tempoConfidence ?? 0) >= 0.45;
      setStatusMsg(
        attachedBpm
          ? `Submitted measured SongPitchProfile and Tempo (${currentResult.tempoBpm} BPM, ${Math.round((currentResult.tempoConfidence ?? 0) * 100)}% confidence) for Admin Review (status: Pending).`
          : 'Submitted measured SongPitchProfile for Admin Review (status: Pending; BPM left unmeasured due to low rhythmic confidence or short clip).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach song pitch profile.');
    }
  }

  async function handleRunSyntheticReference(
    preset: 'a3_220' | 'c4_vibrato' | 'bhupali_scale' | 'vocal_harmonics_noisy' | 'with_accompaniment'
  ) {
    setError(null);
    setStatusMsg(null);
    setProcessing(true);
    try {
      const sig = generateSyntheticReferenceSignal(preset);
      const analysis = analyzePcmAudio(sig.samples, sig.sampleRate, {
        label: sig.label,
        sourceType: 'synthetic_reference',
        manualTonicSa: manualTonicSa || (preset === 'a3_220' ? 'A3' : 'C4'),
        method: pitchMethod,
      });
      setCurrentResult(analysis);
      await onSaveAnalysis(analysis, '');
      setStatusMsg(`Ran DSP self-test: ${sig.label} (${analysis.algorithmVersion}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synthetic reference evaluation failed.');
    } finally {
      setProcessing(false);
    }
  }

  async function handleRunBenchmarks() {
    setBenchmarkLoading(true);
    setError(null);
    try {
      const pyin = evaluatePitchBenchmark('pyin');
      const yin = evaluatePitchBenchmark('yin');
      setBenchmarkData({ pyin, yin });
      setShowBenchmarks(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark failed.');
    } finally {
      setBenchmarkLoading(false);
    }
  }

  const isPitchConfirmed =
    Boolean(singerProfile.pitchSource && singerProfile.pitchSource !== 'default');
  const activePitchClass = isPitchConfirmed
    ? (singerProfile.preferredPitchClass ??
      hzToPitchClass(noteNameToHz(singerProfile.preferredSa)))
    : null;

  // SVG Pitch Contour geometry
  const contourGeometry = useMemo(() => {
    if (!currentResult || currentResult.contour.length === 0) return null;
    const width = 760;
    const height = 220;
    const padX = 42;
    const padY = 18;
    const maxT = Math.max(0.1, currentResult.durationSec);
    const yMin = Math.max(60, Math.floor(currentResult.minHz * 0.85));
    const yMax = Math.min(1100, Math.ceil(currentResult.maxHz * 1.15));

    const toX = (t: number) => padX + (t / maxT) * (width - padX * 2);
    const toY = (hz: number) =>
      height - padY - ((hz - yMin) / Math.max(10, yMax - yMin)) * (height - padY * 2);

    const points = currentResult.contour.map((pt) => ({
      ...pt,
      x: toX(pt.timeSec),
      y: pt.f0Hz !== null ? toY(pt.f0Hz) : null,
    }));

    return { width, height, padX, padY, yMin, yMax, points, tonicY: toY(currentResult.tonicHz) };
  }, [currentResult]);

  return (
    <div className="space-y-6">
      {/* Header & Active Confirmed Pitch Summary */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-slate-100">
              Voice Pitch & Audio Lab
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
              Choose whether you are finding <strong className="font-medium text-slate-800 dark:text-slate-200">your own singing pitch</strong> or measuring a <strong className="font-medium text-slate-800 dark:text-slate-200">song recording&apos;s pitch profile</strong>. These are kept strictly separate.
            </p>
          </div>

          <div className="px-4 py-3 bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 rounded-lg flex items-center gap-4 shrink-0">
            <div>
              <p className="text-xs text-indigo-800 dark:text-indigo-300 font-medium">
                Active Singer Pitch
              </p>
              <p className="text-xl font-semibold font-mono text-slate-900 dark:text-slate-100">
                {activePitchClass ?? 'Not set'}
                <span className="ml-2 text-xs font-sans font-normal text-slate-600 dark:text-slate-400">
                  {!isPitchConfirmed
                    ? 'Record or select below'
                    : singerProfile.pitchSource === 'microphone'
                      ? 'From mic'
                      : singerProfile.pitchSource === 'uploaded_audio'
                        ? 'From upload'
                        : singerProfile.pitchSource === 'manual_pitch_class'
                          ? 'Selected manually'
                          : 'Manual range'}
                </span>
              </p>
            </div>
            {onResetSingerPitch && isPitchConfirmed && (
              <button
                type="button"
                onClick={async () => {
                  await onResetSingerPitch();
                  setStatusMsg('Singer pitch cleared. Pitch matching is now off until you record or pick a pitch.');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-sm font-medium border border-indigo-300 dark:border-indigo-600 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Distinct Measurement Target Selector */}
        <div className="mt-5 flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            onClick={() => {
              setAnalysisMode('singer');
              setSelectedSongId('');
            }}
            className={`px-4 py-2 rounded-md border font-medium transition-colors cursor-pointer ${
              analysisMode === 'singer'
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38]'
            }`}
          >
            My Singing Pitch (A & B)
          </button>
          <button
            type="button"
            onClick={() => {
              setAnalysisMode('song');
              setVocalFocusDsp(true);
            }}
            className={`px-4 py-2 rounded-md border font-medium transition-colors cursor-pointer ${
              analysisMode === 'song'
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38]'
            }`}
          >
            Song Recording Pitch Profile (C)
          </button>
        </div>

        {analysisMode === 'song' && (
          <div className="mt-4 max-w-md">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target Catalogue Song
            </label>
            <select
              value={selectedSongId}
              onChange={(e) => setSelectedSongId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
            >
              <option value="">Choose song to attach measured pitch...</option>
              {songs.map((s) => (
                <option key={s.songId} value={s.songId}>
                  {s.songName} — {s.artist} ({s.language})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 3 Simple Input Tabs */}
        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-[#1f2740]">
          <div className="flex flex-wrap gap-2 mb-4">
            {[
              { id: 'mic' as const, label: '1. Record My Voice', icon: Mic },
              { id: 'upload' as const, label: '2. Upload Voice Recording', icon: FileAudio },
              ...(analysisMode === 'singer'
                ? [{ id: 'manual' as const, label: '3. Select Pitch Class (C–B)', icon: Sliders }]
                : []),
            ].map((tab) => {
              const Icon = tab.icon;
              const active = inputTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInputTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0f152a] dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                      : 'border-slate-300 dark:border-[#2a3454] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171f38]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Method 1: Direct Microphone Recording */}
          {inputTab === 'mic' && (
            <div className="p-5 sm:p-6 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-lg space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Record a short solo vocal sample
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                    Sing a comfortable phrase or sustained note (Sa) for 4–10 seconds in a quiet room. No background music.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!isRecording ? (
                    <button
                      type="button"
                      disabled={processing || isStartingMic}
                      onClick={handleStartMicRecording}
                      className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white rounded-md disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                      <span>
                        {isStartingMic
                          ? 'Starting mic...'
                          : processing
                            ? 'Analyzing...'
                            : currentResult
                              ? 'Record Again'
                              : 'Start Recording'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopMicRecording}
                      className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-red-600 hover:bg-red-700 text-white rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-4 h-4" />
                      <span>Stop &amp; Analyze ({recordingSec}s)</span>
                    </button>
                  )}
                </div>
              </div>

              {isRecording ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-medium text-indigo-700 dark:text-violet-300">
                      Recording live · {recordingSec}s / 30s
                    </span>
                    <span className="font-mono tabular-nums">Input level {micLevel}%</span>
                  </div>
                  <div className="w-full h-24 rounded-md border border-slate-200 dark:border-[#242e4d] bg-white dark:bg-[#0c1122] overflow-hidden">
                    <canvas
                      ref={waveformCanvasRef}
                      width={720}
                      height={96}
                      className="w-full h-full block"
                      aria-label="Live microphone waveform"
                    />
                  </div>
                  <div className="h-1.5 w-full bg-slate-200 dark:bg-[#192140] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.round((recordingSec / 30) * 100))}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="w-full h-16 rounded-md border border-dashed border-slate-300 dark:border-[#242e4d] bg-white/50 dark:bg-[#0c1122]/60 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  Live waveform activates while recording your microphone
                </div>
              )}
            </div>
          )}

          {/* Method 2: Upload Audio Recording */}
          {inputTab === 'upload' && (
            <div className="p-5 sm:p-6 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-lg space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Upload an existing audio file
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                    Supports WAV, MP3, OGG, FLAC, M4A, or WebM (up to 15 MB, first 60 seconds analyzed).
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white rounded-md whitespace-nowrap shrink-0 cursor-pointer">
                  <FileAudio className="w-4 h-4" />
                  <span>{processing ? 'Analyzing...' : 'Choose Audio File'}</span>
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm"
                    onChange={handleFileUpload}
                    disabled={processing}
                    className="hidden"
                  />
                </label>
              </div>
              {analysisMode === 'song' && (
                <div className="pt-3 border-t border-slate-200 dark:border-[#1f2740] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vocalFocusDsp}
                      onChange={(e) => setVocalFocusDsp(e.target.checked)}
                      className="rounded border-slate-300 dark:border-[#34406e] text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Apply linear DSP vocal-band filter (110–3200 Hz 4th-order Butterworth &amp; stereo center focus)</span>
                  </label>
                  <span className="text-slate-500 dark:text-slate-400">
                    Heuristic DSP only — ML Demucs/Spleeter unavailable in Node runtime
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Method 3: Simple Manual Pitch Class Selection (C..B) */}
          {inputTab === 'manual' && analysisMode === 'singer' && (
            <div className="p-5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-lg space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Pick your comfortable pitch class (no octave numbers needed)
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                  Choose the note name that matches your natural scale / Shruti (e.g., C, D#, G).
                </p>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-12 gap-2">
                {PITCH_CLASSES.map((pc) => {
                  const selected = manualPitchClass === pc;
                  return (
                    <button
                      key={pc}
                      type="button"
                      onClick={() => setManualPitchClass(pc)}
                      className={`py-2.5 text-sm font-semibold font-mono rounded-md border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-white dark:bg-[#101526] border-slate-300 dark:border-[#2a3454] text-slate-800 dark:text-slate-200 hover:border-indigo-500'
                      }`}
                    >
                      {pc}
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleConfirmManualPitchClass}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Confirm & Use Pitch {manualPitchClass}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 p-3.5 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-md flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {statusMsg && (
          <div className="mt-4 p-3.5 text-sm bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 text-indigo-900 dark:text-indigo-200 rounded-md flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusMsg}</span>
          </div>
        )}
      </section>

      {/* Active Analysis Result + Confirmation */}
      {currentResult && (
        <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1f2740]">
            <div>
              <p className="text-xs font-medium text-indigo-700 dark:text-violet-300">
                {currentResult.sourceType === 'synthetic_reference'
                  ? 'Synthetic DSP Self-Test Signal (Not Real Vocal Accuracy)'
                  : analysisMode === 'song'
                    ? 'Song Recording Pitch Profile'
                    : 'Measured Singer Vocal Sample'}{' '}
                · {currentResult.algorithmVersion}
                {lastProcessingMs !== null ? ` · ${lastProcessingMs} ms` : ''}
              </p>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {currentResult.label}
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              {currentResult.sourceType !== 'synthetic_reference' && analysisMode === 'singer' && (
                <button
                  type="button"
                  disabled={
                    currentResult.suitabilityStatus === 'unsuitable' ||
                    currentResult.confidence < 0.5 ||
                    (currentResult.suitabilityStatus === 'caution' && !cautionAcknowledged)
                  }
                  onClick={handleConfirmSuggestedPitch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-md cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Confirm & Use Pitch ({currentResult.suggestedPitchClass ?? hzToPitchClass(currentResult.medianHz)})</span>
                </button>
              )}
              {currentResult.sourceType !== 'synthetic_reference' &&
                analysisMode === 'song' &&
                selectedSongId && (
                  <button
                    type="button"
                    disabled={
                      currentResult.suitabilityStatus === 'unsuitable' ||
                      currentResult.confidence < 0.55
                    }
                    onClick={handleAttachToSong}
                    className="px-4 py-2 text-sm font-medium bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-md cursor-pointer"
                  >
                    Submit Pitch Profile for Review (Pending)
                  </button>
                )}
            </div>
          </div>

          {/* Recording Suitability Warnings */}
          {currentResult.suitabilityWarnings && currentResult.suitabilityWarnings.length > 0 && (
            <div
              className={`p-4 rounded-md border text-sm space-y-1.5 ${
                currentResult.suitabilityStatus === 'unsuitable'
                  ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
              }`}
            >
              <p className="font-semibold inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Recording Quality:{' '}
                  {currentResult.suitabilityStatus === 'unsuitable'
                    ? 'Unsuitable for Reliable Pitch Measurement (Confirmation Blocked)'
                    : 'Caution — Check Before Confirming'}
                </span>
              </p>
              {currentResult.suitabilityWarnings.map((w, idx) => (
                <p key={idx} className="text-xs leading-relaxed">
                  · {w}
                </p>
              ))}
              {currentResult.suitabilityStatus === 'caution' && analysisMode === 'singer' && (
                <label className="pt-1 flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cautionAcknowledged}
                    onChange={(e) => setCautionAcknowledged(e.target.checked)}
                    className="rounded border-amber-400 text-indigo-700 focus:ring-indigo-500"
                  />
                  <span>I listened to the pitch and still want to use this suggested pitch class.</span>
                </label>
              )}
            </div>
          )}

          {/* Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Suggested Pitch</p>
              <p className="font-mono tabular-nums font-semibold text-base text-indigo-700 dark:text-violet-300 mt-1">
                {currentResult.suggestedPitchClass ?? hzToPitchClass(currentResult.medianHz)}
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Lowest Observed</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {currentResult.minHz} Hz ({currentResult.minNote})
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Highest Observed</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {currentResult.maxHz} Hz ({currentResult.maxNote})
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Median F0</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {currentResult.medianHz} Hz ({currentResult.medianNote})
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Voiced Ratio</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {Math.round(currentResult.voicedRatio * 100)}%
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Confidence / Drift</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {Math.round(currentResult.confidence * 100)}% · {currentResult.pitchStabilityCents ?? 0}¢
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md">
              <p className="text-slate-500">Measured Tempo</p>
              <p className="font-mono tabular-nums font-semibold text-sm mt-1">
                {currentResult.tempoBpm != null
                  ? `${currentResult.tempoBpm} BPM`
                  : 'Unmeasured'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {currentResult.tempoMethod ?? 'onset-acf-v1.0'}
                {typeof currentResult.tempoConfidence === 'number' && currentResult.tempoConfidence > 0
                  ? ` · ${Math.round(currentResult.tempoConfidence * 100)}%`
                  : ''}
              </p>
            </div>
          </div>

          {currentResult.tempoWarnings && currentResult.tempoWarnings.length > 0 && (
            <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md text-xs text-slate-600 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">Tempo note: </span>
              {currentResult.tempoWarnings.join(' ')}
            </div>
          )}

          {/* Pitch Contour SVG */}
          {contourGeometry && (
            <div>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                F0 Pitch Contour (Hz over {currentResult.durationSec}s · dashed line marks Tonic Sa {currentResult.tonicSa})
              </p>
              <div className="w-full overflow-x-auto bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md p-2">
                <svg
                  viewBox={`0 0 ${contourGeometry.width} ${contourGeometry.height}`}
                  className="w-full h-52 min-w-[520px]"
                  role="img"
                  aria-label="F0 Pitch Contour"
                >
                  {contourGeometry.tonicY >= contourGeometry.padY &&
                    contourGeometry.tonicY <= contourGeometry.height - contourGeometry.padY && (
                      <line
                        x1={contourGeometry.padX}
                        x2={contourGeometry.width - contourGeometry.padX}
                        y1={contourGeometry.tonicY}
                        y2={contourGeometry.tonicY}
                        stroke="#6366f1"
                        strokeDasharray="4 4"
                        strokeWidth="1"
                      />
                    )}
                  <text x="6" y={contourGeometry.padY + 6} fontSize="10" fill="#64748b">
                    {contourGeometry.yMax} Hz
                  </text>
                  <text
                    x="6"
                    y={contourGeometry.height - contourGeometry.padY}
                    fontSize="10"
                    fill="#64748b"
                  >
                    {contourGeometry.yMin} Hz
                  </text>
                  {contourGeometry.points.map((pt, idx) => {
                    if (pt.y === null) return null;
                    const prev = idx > 0 ? contourGeometry.points[idx - 1] : null;
                    return (
                      <g key={idx}>
                        {prev && prev.y !== null && (
                          <line
                            x1={prev.x}
                            y1={prev.y}
                            x2={pt.x}
                            y2={pt.y}
                            stroke="#8b5cf6"
                            strokeWidth="2"
                          />
                        )}
                        <circle cx={pt.x} cy={pt.y} r="2.2" fill="#6366f1" />
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          )}

          {/* 12-Tone Chromatic Swara Distribution */}
          <div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
              Relative 12-Tone Chromatic Swara Distribution (Sa = {currentResult.tonicSa})
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
              {currentResult.swaraStats.slice(0, 12).map((sw) => (
                <div
                  key={sw.swara}
                  className="p-2.5 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md"
                >
                  <div className="flex justify-between font-medium">
                    <span>{sw.swara}</span>
                    <span className="font-mono tabular-nums text-indigo-700 dark:text-violet-300">
                      {sw.sharePct}%
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 truncate mt-0.5">{sw.label}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Honest Scientific Limitations */}
          <div className="p-4 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-200 dark:border-[#1f2740] rounded-md text-xs text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-medium text-slate-800 dark:text-slate-200">
              Methodological Scope & Honest Limitations
            </p>
            {currentResult.limitations.map((lim, i) => (
              <p key={i}>· {lim}</p>
            ))}
          </div>
        </section>
      )}

      {/* Collapsible Advanced Settings, Method Comparison & Benchmarks */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200 dark:border-[#1f2740] rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-[#171f38]/60 cursor-pointer"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Advanced Vocal Range, Algorithm Comparison & Benchmarks
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Optional Hz range editor, pYIN vs YIN selector, DSP self-test signals, and method trade-offs
            </p>
          </div>
          {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showAdvanced && (
          <div className="px-6 pb-6 pt-2 border-t border-slate-200 dark:border-[#1f2740] space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Engine & Tonic Override */}
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Pitch Tracking Engine
                  </label>
                  <select
                    value={pitchMethod}
                    onChange={(e) => setPitchMethod(e.target.value as 'pyin' | 'yin')}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  >
                    <option value="pyin">pYIN (HMM Viterbi-smoothed — Recommended Default)</option>
                    <option value="yin">YIN (Single-threshold baseline comparison)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Optional Tonic (Sa) Override for Swara Mapping
                  </label>
                  <select
                    value={manualTonicSa}
                    onChange={(e) => setManualTonicSa(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  >
                    <option value="">Auto-Estimate from Recording</option>
                    {TONIC_OPTIONS.map((t) => (
                      <option key={t.note} value={t.note}>
                        {t.note} ({t.hz} Hz)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Synthetic DSP Self-Test Signals (Never attached to songs)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleRunSyntheticReference('a3_220')}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                    >
                      220 Hz A3
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleRunSyntheticReference('c4_vibrato')}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                    >
                      C4 Vibrato
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleRunSyntheticReference('bhupali_scale')}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                    >
                      Bhupali Scale
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleRunSyntheticReference('vocal_harmonics_noisy')}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                    >
                      Noisy Harmonics
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleRunSyntheticReference('with_accompaniment')}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-[#2a3454] rounded-md cursor-pointer"
                    >
                      Drone Mix Stress
                    </button>
                  </div>
                </div>
              </div>

              {/* Advanced Manual Hz Vocal Range Editor */}
              <form onSubmit={handleSaveManualRange} className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Comfortable Low (Hz)
                  </label>
                  <input
                    type="number"
                    min={65}
                    max={800}
                    step="0.5"
                    value={lowHz}
                    onChange={(e) => setLowHz(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  />
                  <span className="text-xs text-slate-500 mt-0.5 block">
                    {hzToNoteName(lowHz)}
                  </span>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Comfortable High (Hz)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={1500}
                    step="0.5"
                    value={highHz}
                    onChange={(e) => setHighHz(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  />
                  <span className="text-xs text-slate-500 mt-0.5 block">
                    {hzToNoteName(highHz)}
                  </span>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Preferred Tonic (with Octave)
                  </label>
                  <select
                    value={preferredSa}
                    onChange={(e) => setPreferredSa(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  >
                    {TONIC_OPTIONS.map((t) => (
                      <option key={t.note} value={t.note}>
                        {t.note} ({t.hz} Hz)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Register Comfort
                  </label>
                  <select
                    value={registerComfort}
                    onChange={(e) =>
                      setRegisterComfort(e.target.value as SingerVocalProfile['registerComfort'])
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b0f1e] border border-slate-300 dark:border-[#2a3454] rounded-md"
                  >
                    <option value="low">Lower Register</option>
                    <option value="mid">Mid Register</option>
                    <option value="high">Upper Register</option>
                    <option value="wide">Wide Span</option>
                    <option value="unspecified">Unspecified</option>
                  </select>
                </div>
                <div className="col-span-2 flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0f152a] dark:bg-slate-100 text-white dark:text-slate-900 rounded-md font-medium cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Advanced Hz Range</span>
                  </button>
                </div>
              </form>
            </div>

            {/* Algorithm Comparison Matrix */}
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Pitch Algorithm Engineering Comparison
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1f2740] text-slate-500">
                      <th className="py-3 pr-4 font-medium">Method</th>
                      <th className="py-2 px-2 font-medium">Solo Voice</th>
                      <th className="py-2 px-2 font-medium">Accompaniment</th>
                      <th className="py-2 px-2 font-medium">CPU-Only</th>
                      <th className="py-2 pl-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1f2740]">
                    {PITCH_ALGORITHM_COMPARISON.map((row) => (
                      <tr key={row.algorithm}>
                        <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                          {row.algorithm}
                        </td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">
                          {row.soloVoice}
                        </td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">
                          {row.accompaniment}
                        </td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">
                          {row.cpuOnlySpeed}
                        </td>
                        <td className="py-2 pl-2 text-slate-700 dark:text-slate-300">
                          {row.statusInApp}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Honest Synthetic Benchmark Runner */}
            <div className="pt-2 border-t border-slate-200 dark:border-[#1f2740] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Run deterministic DSP benchmarks comparing pYIN vs YIN (synthetic waveforms only — not VocalSet/MIR-1K).
                </p>
                <button
                  type="button"
                  disabled={benchmarkLoading}
                  onClick={handleRunBenchmarks}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-slate-300 dark:border-[#2a3454] hover:bg-slate-100 dark:hover:bg-[#171f38] rounded-md cursor-pointer"
                >
                  <BarChart2 className="w-3.5 h-3.5" />
                  <span>{benchmarkLoading ? 'Running...' : 'Run pYIN vs YIN Benchmark'}</span>
                </button>
              </div>

              {showBenchmarks && benchmarkData && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#1f2740] font-sans text-slate-500">
                        <th className="py-3 pr-4 font-medium">Signal</th>
                        <th className="py-2 px-2 font-medium text-right">Engine</th>
                        <th className="py-2 px-2 font-medium text-right">MAE (¢)</th>
                        <th className="py-2 px-2 font-medium text-right">Med AE (¢)</th>
                        <th className="py-2 px-2 font-medium text-right">25¢ %</th>
                        <th className="py-2 px-2 font-medium text-right">50¢ %</th>
                        <th className="py-2 px-2 font-medium text-right">Oct Err %</th>
                        <th className="py-2 px-2 font-medium text-right">Voiced Acc %</th>
                        <th className="py-2 pl-2 font-medium text-right">Voiced F1</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#1f2740]">
                      {[...benchmarkData.pyin, ...benchmarkData.yin].map((m, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 pr-3 font-sans text-slate-800 dark:text-slate-200">
                            {m.label}
                          </td>
                          <td className="py-1.5 px-2 text-right uppercase">{m.method}</td>
                          <td className="py-1.5 px-2 text-right">{m.maeCents ?? '—'}</td>
                          <td className="py-1.5 px-2 text-right">{m.medianAbsErrorCents ?? '—'}</td>
                          <td className="py-1.5 px-2 text-right">{m.noteAccuracy25CentsPct ?? '—'}%</td>
                          <td className="py-1.5 px-2 text-right">{m.noteAccuracy50CentsPct ?? '—'}%</td>
                          <td className="py-1.5 px-2 text-right">{m.octaveErrorRatePct ?? '—'}%</td>
                          <td className="py-1.5 px-2 text-right">{m.voicedAccuracyPct ?? '—'}%</td>
                          <td className="py-1.5 pl-2 text-right">{m.voicedF1 ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Preserved Analysis History */}
      <section className="bg-white dark:bg-[#101526] border border-slate-200/90 dark:border-[#1f2740] rounded-2xl p-6 sm:p-7">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-[#1f2740]">
          <Activity className="w-4 h-4 text-indigo-700 dark:text-violet-300" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Saved Analysis History ({analysisHistory.length})
          </h2>
        </div>

        {analysisHistory.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-5">
            Record your voice or upload an audio clip above to build your pitch analysis history.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1f2740]/80 max-h-72 overflow-y-auto">
            {analysisHistory.map((item) => (
              <div key={item.analysisId} className="py-3 text-xs flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {item.label}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {item.algorithmVersion} · {item.sourceType.replace('_', ' ')} · Pitch{' '}
                    {hzToPitchClass(noteNameToHz(item.tonicSa))}
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <p className="text-slate-900 dark:text-slate-100">
                    {Math.round(item.minHz)}–{Math.round(item.maxHz)} Hz
                  </p>
                  <p className="text-xs text-slate-500">
                    {Math.round(item.confidence * 100)}% conf
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
