import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  DEFAULT_BUFFER_SECONDS,
  MAX_BUFFER_SECONDS,
  MIN_BUFFER_SECONDS,
  SPEAKING_RATE_OPTIONS,
  STT_SOURCE_OPTIONS,
  TTS_BACKEND_OPTIONS,
  type StreamExportKind,
  type StreamInputMode,
  type StreamOutputMode,
} from "@shared/live-stream";
import { Button } from "@src/components/ui/button";
import { Input } from "@src/components/ui/input";
import { Progress } from "@src/components/ui/progress";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@src/components/ui/resizable";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@src/components/ui/select";
import { Switch } from "@src/components/ui/switch";
import {
  describeStreamPhase,
  formatDuration,
  formatMilliseconds,
  formatRate,
  isInputStreamStillDraining,
} from "@src/features/stream/lib/format";
import { useHlsPlaybackStore } from "@src/features/stream/stores/hls-playback-store";
import {
  selectCanExport,
  selectCaptionMode,
  selectIsDrainingOutput,
  selectIsPaused,
  selectLiveStatus,
  selectMusicMode,
  selectSessionPhase,
  useLiveStreamStore,
  type StartStreamOptions,
} from "@src/features/stream/stores/live-stream-store";
import { useMediaCaptureStore } from "@src/features/stream/stores/media-capture-store";
import { useStreamEngineStore } from "@src/features/stream/stores/stream-engine-store";
import { useStreamMonitorStore } from "@src/features/stream/stores/stream-monitor-store";
import { useSttSettingsStore } from "@src/features/stream/stores/stt-settings-store";
import { useTtsSettingsStore } from "@src/features/stream/stores/tts-settings-store";

const INPUT_MODE_ITEMS: ReadonlyArray<{ value: StreamInputMode; label: string }> = [
  { value: "audio_video", label: "Camera + mic" },
  { value: "audio", label: "Audio only" },
];

const OUTPUT_MODE_ITEMS: ReadonlyArray<{ value: StreamOutputMode; label: string }> = [
  { value: "audio_video", label: "Translated video" },
  { value: "audio", label: "Translated audio" },
];

const BUFFER_PRESETS = [30, 60, 300, 900] as const;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value * 100)));
}

function deviceLabel(device: MediaDeviceInfo, index: number, fallback: string): string {
  return device.label.trim() || `${fallback} ${index + 1}`;
}

function bufferPresetLabel(seconds: number): string {
  return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
}

function rateLabel(rate: number): string {
  if (rate === 1) {
    return "1× · Natural";
  }
  return `${formatRate(rate)} · ${rate < 1 ? "Slower" : "Faster"}`;
}

function PanelHeader({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-xs font-semibold uppercase tracking-wide text-foreground">
          {title}
        </span>
        {meta ? (
          <span className="truncate text-[11px] text-muted-foreground">{meta}</span>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-1">{action}</div> : null}
    </div>
  );
}

function TelemetrySection() {
  const status = useLiveStreamStore(selectLiveStatus);
  const phase = useLiveStreamStore(selectSessionPhase);
  const statusConnected = useStreamMonitorStore((state) => state.statusConnected);

  const isActive = status?.active === true;
  const isDraining = isInputStreamStillDraining(status);
  const isBuffering = isActive && status.playback_ready === false;
  const totalDurationMs = status?.total_duration_ms ?? 0;
  const outputClockMs = status?.output_clock_ms ?? 0;
  const bufferSeconds = status?.buffer_seconds ?? 0;
  const bufferRemaining = status?.buffer_remaining_sec ?? 0;

  const progressValue = isBuffering
    ? clampPercent(1 - bufferRemaining / Math.max(1, bufferSeconds))
    : status && (isActive || phase === "ended") && totalDurationMs > 0
      ? clampPercent(outputClockMs / Math.max(1, totalDurationMs))
      : 0;

  const phaseLabel = status
    ? describeStreamPhase(status)
    : phase === "idle"
      ? "Idle"
      : "Waiting";

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Telemetry"
        meta={statusConnected ? "Live" : phase === "idle" ? "Idle" : "Offline"}
      />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-lg font-semibold tabular-nums">
            {status ? formatMilliseconds(outputClockMs) : "--:--"}
          </span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            / {status ? formatMilliseconds(totalDurationMs) : "--:--"}
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>{isBuffering ? "Delay buffer" : phaseLabel}</span>
            <span className="font-mono tabular-nums">
              {isBuffering ? `${formatDuration(bufferRemaining)} left` : `${progressValue}%`}
            </span>
          </div>
          <Progress value={progressValue} />
        </div>

        {isDraining ? (
          <p className="text-[11px] text-muted-foreground">
            Input stream still in memory. Finishing buffered output.
          </p>
        ) : null}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-2 text-[11px]">
          <div>
            <dt className="text-muted-foreground">Input clock</dt>
            <dd className="font-mono font-medium tabular-nums">
              {status ? formatMilliseconds(status.input_clock_ms) : "--:--"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Delay</dt>
            <dd className="font-mono font-medium tabular-nums">
              {status && bufferSeconds > 0 ? formatDuration(bufferSeconds) : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">HLS segments</dt>
            <dd className="font-mono font-medium tabular-nums">{status?.hls_segments ?? 0}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Utterances</dt>
            <dd className="font-mono font-medium tabular-nums">
              {status?.utterances_detected ?? 0}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Captions</dt>
            <dd className="font-mono font-medium tabular-nums">{status?.captions_count ?? 0}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Exports</dt>
            <dd className="font-medium">
              {status?.export_ready
                ? `Ready${status.export_ext ? ` (.${status.export_ext})` : ""}`
                : "Not ready"}
            </dd>
          </div>
          {status?.session_id ? (
            <div className="col-span-2">
              <dt className="text-muted-foreground">Session ID</dt>
              <dd className="truncate font-mono">{status.session_id}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </section>
  );
}

function filenameFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function ExportsSection({
  fallbackOutputMode,
}: {
  fallbackOutputMode: StreamOutputMode;
}) {
  const phase = useLiveStreamStore(selectSessionPhase);
  const canExport = useLiveStreamStore(selectCanExport);
  const status = useLiveStreamStore(selectLiveStatus);
  const [pendingKind, setPendingKind] = useState<StreamExportKind | null>(null);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (phase === "idle" || phase === "starting") {
      setLastSaved(null);
      setError(null);
    }
  }, [phase]);

  useEffect(() => {
    if (!status?.session_id) {
      return;
    }
    setLastSaved(null);
    setError(null);
  }, [status?.session_id]);

  const isEnded = phase === "ended";
  const isDisabled = !canExport || pendingKind !== null;

  const exportExt = (
    status?.export_ext ??
    (status?.output_mode === "audio"
      ? "wav"
      : status?.output_mode === "audio_video"
        ? "mp4"
        : fallbackOutputMode === "audio"
          ? "wav"
          : "mp4")
  ).toLowerCase();
  const mediaFormat = exportExt === "wav" ? "WAV" : "MP4";

  const meta = canExport
    ? "Ready"
    : isEnded || phase === "ending"
      ? "Finalizing"
      : "Locked";

  const helperText = canExport
    ? "Exports are ready to save."
    : phase === "ending"
      ? "Waiting for the engine to finish the last sentences."
      : isEnded
        ? status?.active === false
          ? "Session was reset. Start a new session to export."
          : "Finalizing export files."
        : "End a session gracefully to unlock exports.";

  const handleSave = async (kind: StreamExportKind): Promise<void> => {
    const bridge = window.lcaudio?.stream;
    if (!bridge) {
      setError("The live-stream bridge is unavailable. Restart the application and try again.");
      return;
    }
    setPendingKind(kind);
    setError(null);
    try {
      const result = await bridge.saveExport(kind);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (result.data) {
        setLastSaved(result.data.savedPath);
      }
    } catch (saveError) {
      console.error("[live-stream] Export save IPC failed:", saveError);
      setError("The export could not be saved. Please try again.");
    } finally {
      setPendingKind(null);
    }
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Exports" meta={meta} />
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
        <p className="text-[11px] text-muted-foreground">{helperText}</p>

        {error ? (
          <div className="space-y-1.5 border border-destructive/30 p-2 text-[11px] text-destructive">
            <p className="leading-snug">{error}</p>
            <Button size="xs" variant="outline" onClick={() => setError(null)}>
              Dismiss
            </Button>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Button
            size="sm"
            disabled={isDisabled}
            onClick={() => void handleSave("media")}
            className="w-full justify-start"
          >
            {pendingKind === "media" ? `Saving ${mediaFormat}…` : `Save dubbed ${mediaFormat}`}
          </Button>
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={isDisabled}
              onClick={() => void handleSave("english-srt")}
            >
              {pendingKind === "english-srt" ? "Saving…" : "English SRT"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isDisabled}
              onClick={() => void handleSave("translated-srt")}
            >
              {pendingKind === "translated-srt" ? "Saving…" : "Translated SRT"}
            </Button>
          </div>
        </div>

        {lastSaved ? (
          <p className="truncate text-[11px] text-muted-foreground" title={lastSaved}>
            Saved: <span className="text-foreground">{filenameFromPath(lastSaved)}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function EngineStatusSection() {
  const engine = useStreamEngineStore((state) => state.engine);
  const actionError = useStreamEngineStore((state) => state.actionError);
  const isRequesting = useStreamEngineStore((state) => state.isRequesting);
  const startEngine = useStreamEngineStore((state) => state.startEngine);
  const stopEngine = useStreamEngineStore((state) => state.stopEngine);
  const clearActionError = useStreamEngineStore((state) => state.clearActionError);

  const livePhase = useLiveStreamStore(selectSessionPhase);
  const isResetting = useLiveStreamStore((state) => state.isResetting);
  const isDrainingOutput = useLiveStreamStore(selectIsDrainingOutput);
  const isSessionBusy = livePhase !== "idle" || isResetting || isDrainingOutput;

  const isReady = engine?.phase === "ready";
  const isStarting = !engine || engine.phase === "starting" || isRequesting;
  const canStop = engine !== null && engine.phase !== "stopped" && engine.phase !== "starting";

  const phaseLabel = !engine
    ? "Starting"
    : engine.phase === "ready"
      ? engine.readyToStream
        ? "Ready"
        : "Warming up"
      : engine.phase === "error"
        ? "Error"
        : engine.phase === "stopped"
          ? "Stopped"
          : "Starting";

  const engineError =
    actionError ?? (engine?.phase === "error" ? (engine.error ?? "Engine error.") : null);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Engine status" meta={phaseLabel} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        <dl className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">STT · LCABS</dt>
            <dd className="font-medium">
              {engine?.sttRequired === false
                ? "Not required"
                : engine?.sttOnline
                  ? engine.sttStreamMode
                    ? "Online · stream on"
                    : "Online · stream off"
                  : "Offline"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">TTS · LCABT</dt>
            <dd className="font-medium">
              {engine?.ttsOnline
                ? engine.ttsStreamMode
                  ? "Online · stream on"
                  : "Online · stream off"
                : "Offline"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">FFmpeg</dt>
            <dd className="font-medium">
              {engine?.ffmpegAvailable === true
                ? "Available"
                : engine?.ffmpegAvailable === false
                  ? "Missing"
                  : "Checking"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Process</dt>
            <dd className="font-medium">
              {engine?.ownedByApp && engine.phase !== "stopped"
                ? "Managed"
                : engine?.phase === "ready"
                  ? "Reused"
                  : "Detached"}
            </dd>
          </div>
        </dl>

        {engineError ? (
          <div className="space-y-1.5 border border-destructive/30 p-2 text-[11px] text-destructive">
            <p className="leading-snug">{engineError}</p>
            {actionError && engine?.phase !== "error" ? (
              <Button size="xs" variant="outline" onClick={clearActionError}>
                Dismiss
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {!isReady ? (
            <Button
              size="sm"
              disabled={
                isRequesting || !(engine?.phase === "error" || engine?.phase === "stopped")
              }
              onClick={() => void startEngine()}
            >
              {isStarting
                ? "Starting…"
                : engine?.phase === "error"
                  ? "Retry engines"
                  : "Start engines"}
            </Button>
          ) : null}

          {canStop ? (
            <Button
              size="sm"
              variant="outline"
              disabled={isRequesting || isSessionBusy}
              onClick={() => void stopEngine()}
            >
              {isRequesting ? "Stopping…" : "Shut down engines"}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function CameraStreamSection({
  inputMode,
  locked,
}: {
  inputMode: StreamInputMode;
  locked: boolean;
}) {
  const stream = useMediaCaptureStore((state) => state.stream);
  const isAcquiring = useMediaCaptureStore((state) => state.isAcquiring);
  const error = useMediaCaptureStore((state) => state.error);
  const startPreview = useMediaCaptureStore((state) => state.startPreview);
  const clearError = useMediaCaptureStore((state) => state.clearError);

  const videoRef = useRef<HTMLVideoElement>(null);
  const includeVideo = inputMode === "audio_video";
  const hasLiveVideo =
    stream !== null &&
    includeVideo &&
    stream.getVideoTracks().some((track) => track.readyState === "live");
  const hasLiveAudio =
    stream !== null && stream.getAudioTracks().some((track) => track.readyState === "live");

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (hasLiveVideo && stream) {
      video.srcObject = stream;
      const playAttempt = video.play();
      if (playAttempt) {
        void playAttempt.catch((playError: unknown) => {
          if (!(playError instanceof DOMException) || playError.name !== "AbortError") {
            console.warn("[live-stream] Local preview could not autoplay:", playError);
          }
        });
      }
      return () => {
        video.pause();
        video.srcObject = null;
      };
    }
    video.srcObject = null;
    return undefined;
  }, [hasLiveVideo, stream]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Camera stream"
        meta={isAcquiring ? "Connecting" : hasLiveVideo || hasLiveAudio ? "Preview" : "Off"}
        action={
          <Button
            size="xs"
            variant="outline"
            disabled={locked || isAcquiring}
            onClick={() => void startPreview(includeVideo)}
          >
            {hasLiveVideo || hasLiveAudio ? "Restart preview" : "Start preview"}
          </Button>
        }
      />
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/30">
        {includeVideo && hasLiveVideo ? (
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            aria-label="Muted local camera preview"
            className="size-full object-contain bg-stage"
          />
        ) : error ? (
          <div className="space-y-2 p-3 text-center text-xs text-destructive">
            <p>{error}</p>
            <Button size="xs" variant="outline" onClick={clearError}>
              Dismiss
            </Button>
          </div>
        ) : (
          <p className="px-3 text-center text-xs text-muted-foreground">
            {isAcquiring
              ? "Opening capture devices…"
              : includeVideo
                ? "Camera preview is off."
                : hasLiveAudio
                  ? "Audio-only capture active."
                  : "Microphone preview is off."}
          </p>
        )}
      </div>
    </section>
  );
}

function OutputStreamSection() {
  const status = useStreamMonitorStore((state) => state.status);
  const playbackError = useHlsPlaybackStore((state) => state.playbackError);
  const autoplayBlocked = useHlsPlaybackStore((state) => state.autoplayBlocked);
  const syncPlayback = useHlsPlaybackStore((state) => state.sync);
  const disposePlayback = useHlsPlaybackStore((state) => state.dispose);
  const retryPlayback = useHlsPlaybackStore((state) => state.retry);
  const resumePlayback = useHlsPlaybackStore((state) => state.resumePlayback);
  const openOutputWindow = useLiveStreamStore((state) => state.openOutputWindow);

  const mediaRef = useRef<HTMLVideoElement>(null);
  const activeSessionId =
    status?.active === true && status.session_id ? status.session_id : null;
  const isAudioOnly = status?.output_mode === "audio" || status?.input_mode === "audio";
  const playbackReady = status?.playback_ready === true && Boolean(status?.hls_url);

  useEffect(() => {
    syncPlayback({
      media: mediaRef.current,
      sessionId: activeSessionId,
      status,
      enabled: true,
    });
  }, [activeSessionId, status, syncPlayback]);

  useEffect(() => {
    return () => {
      disposePlayback();
    };
  }, [disposePlayback]);

  const bufferProgress =
    status && status.buffer_seconds > 0
      ? clampPercent(1 - Math.max(0, status.buffer_remaining_sec) / status.buffer_seconds)
      : 0;

  const meta = playbackError
    ? "Error"
    : !activeSessionId
      ? "Standby"
      : !playbackReady
        ? "Buffering"
        : status?.paused
          ? "Paused"
          : status?.hls_finished
            ? "Finished"
            : "Live";

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Output stream"
        meta={meta}
        action={
          <Button size="xs" variant="outline" onClick={() => void openOutputWindow()}>
            Open window
          </Button>
        }
      />
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/30">
        <video
          ref={mediaRef}
          playsInline
          preload="auto"
          muted
          aria-label="Translated HLS output stream"
          className={
            activeSessionId && playbackReady && !isAudioOnly
              ? "size-full bg-stage object-contain"
              : "pointer-events-none absolute size-px opacity-0"
          }
        />

        {!activeSessionId ? (
          <p className="px-3 text-center text-xs text-muted-foreground">
            Output stream will appear here when a session starts.
          </p>
        ) : playbackError ? (
          <div className="space-y-2 p-3 text-center text-xs text-destructive">
            <p>{playbackError}</p>
            <Button size="xs" variant="outline" onClick={retryPlayback}>
              Retry
            </Button>
          </div>
        ) : !playbackReady ? (
          <div className="w-full max-w-xs space-y-2 px-4 text-center text-xs text-muted-foreground">
            <p>
              Buffering output ({formatDuration(status?.buffer_remaining_sec ?? 0)} remaining)
            </p>
            <Progress value={bufferProgress} />
          </div>
        ) : autoplayBlocked ? (
          <div className="space-y-2 p-3 text-center text-xs">
            <p className="text-muted-foreground">Autoplay was blocked.</p>
            <Button size="xs" onClick={resumePlayback}>
              Start playback
            </Button>
          </div>
        ) : isAudioOnly ? (
          <p className="px-3 text-center text-xs text-muted-foreground">
            Playing audio-only translated output.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function ControlsSection({
  inputMode,
  outputMode,
  bufferSeconds,
  onInputModeChange,
  onOutputModeChange,
  onBufferSecondsChange,
  startOptions,
}: {
  inputMode: StreamInputMode;
  outputMode: StreamOutputMode;
  bufferSeconds: number;
  onInputModeChange: (mode: StreamInputMode) => void;
  onOutputModeChange: (mode: StreamOutputMode) => void;
  onBufferSecondsChange: (seconds: number) => void;
  startOptions: StartStreamOptions;
}) {
  const engine = useStreamEngineStore((state) => state.engine);
  const cameras = useMediaCaptureStore((state) => state.cameras);
  const microphones = useMediaCaptureStore((state) => state.microphones);
  const selectedCameraId = useMediaCaptureStore((state) => state.selectedCameraId);
  const selectedMicrophoneId = useMediaCaptureStore((state) => state.selectedMicrophoneId);
  const audioProcessing = useMediaCaptureStore((state) => state.audioProcessing);
  const isPreviewing = useMediaCaptureStore((state) => state.stream !== null);
  const refreshDevices = useMediaCaptureStore((state) => state.refreshDevices);
  const startPreview = useMediaCaptureStore((state) => state.startPreview);
  const setSelectedCameraId = useMediaCaptureStore((state) => state.setSelectedCameraId);
  const setSelectedMicrophoneId = useMediaCaptureStore((state) => state.setSelectedMicrophoneId);
  const setAudioProcessing = useMediaCaptureStore((state) => state.setAudioProcessing);

  const livePhase = useLiveStreamStore(selectSessionPhase);
  const liveStatus = useLiveStreamStore(selectLiveStatus);
  const isPaused = useLiveStreamStore(selectIsPaused);
  const musicMode = useLiveStreamStore(selectMusicMode);
  const captionMode = useLiveStreamStore(selectCaptionMode);
  const isDraining = useLiveStreamStore(selectIsDrainingOutput);
  const pausePending = useLiveStreamStore((state) => state.pausePending);
  const controlsPending = useLiveStreamStore((state) => state.controlsPending);
  const skipPending = useLiveStreamStore((state) => state.skipPending);
  const isResetting = useLiveStreamStore((state) => state.isResetting);
  const localError = useLiveStreamStore((state) => state.localError);
  const start = useLiveStreamStore((state) => state.start);
  const endGracefully = useLiveStreamStore((state) => state.endGracefully);
  const resetSession = useLiveStreamStore((state) => state.resetSession);
  const togglePause = useLiveStreamStore((state) => state.togglePause);
  const toggleMusicMode = useLiveStreamStore((state) => state.toggleMusicMode);
  const toggleCaptionMode = useLiveStreamStore((state) => state.toggleCaptionMode);
  const skipBufferNow = useLiveStreamStore((state) => state.skipBufferNow);
  const clearError = useLiveStreamStore((state) => state.clearError);

  const [bufferDraft, setBufferDraft] = useState(String(bufferSeconds));

  useEffect(() => {
    setBufferDraft(String(bufferSeconds));
  }, [bufferSeconds]);

  const cameraItems = useMemo(
    () =>
      cameras.map((device, index) => ({
        value: device.deviceId,
        label: deviceLabel(device, index, "Camera"),
      })),
    [cameras],
  );
  const microphoneItems = useMemo(
    () =>
      microphones.map((device, index) => ({
        value: device.deviceId,
        label: deviceLabel(device, index, "Microphone"),
      })),
    [microphones],
  );

  const locked = livePhase !== "idle" || isResetting;
  const modesDisabled =
    controlsPending !== null ||
    isResetting ||
    livePhase === "starting" ||
    livePhase === "ending" ||
    livePhase === "ended";
  const canStart =
    engine?.phase === "ready" && engine.readyToStream && livePhase === "idle" && !isResetting;
  const effectiveOutputMode: StreamOutputMode = inputMode === "audio" ? "audio" : outputMode;

  const parsedDraft = Number(bufferDraft);
  const isBufferValid =
    bufferDraft.trim() !== "" &&
    Number.isInteger(parsedDraft) &&
    parsedDraft >= MIN_BUFFER_SECONDS &&
    parsedDraft <= MAX_BUFFER_SECONDS;

  const handleCameraChange = (value: string | null) => {
    if (!value) {
      return;
    }
    setSelectedCameraId(value);
    if (isPreviewing && inputMode === "audio_video") {
      void startPreview(true);
    }
  };

  const handleMicrophoneChange = (value: string | null) => {
    if (!value) {
      return;
    }
    setSelectedMicrophoneId(value);
    if (isPreviewing) {
      void startPreview(inputMode === "audio_video");
    }
  };

  const handleAudioProcessingChange = (checked: boolean) => {
    setAudioProcessing(checked);
    if (isPreviewing) {
      void startPreview(inputMode === "audio_video");
    }
  };

  const handleBufferDraftChange = (raw: string) => {
    setBufferDraft(raw);
    const next = Number(raw);
    if (
      raw.trim() !== "" &&
      Number.isInteger(next) &&
      next >= MIN_BUFFER_SECONDS &&
      next <= MAX_BUFFER_SECONDS
    ) {
      onBufferSecondsChange(next);
    }
  };

  const handleStopNow = () => {
    const confirmed =
      livePhase === "live" || livePhase === "starting"
        ? window.confirm(
            "Stop this session now? Any buffered translated content will be discarded and exports will not be available.",
          )
        : true;
    if (confirmed) {
      void resetSession();
    }
  };

  const handleNewSession = () => {
    if (
      isDraining &&
      !window.confirm(
        "The output is still finishing buffered playback. Starting a new session will stop it. Continue?",
      )
    ) {
      return;
    }
    void resetSession();
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Controls"
        meta={livePhase}
        action={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Refresh camera and microphone devices"
            onClick={() => void refreshDevices()}
          >
            <RefreshCw />
          </Button>
        }
      />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        {localError ? (
          <div className="flex items-center justify-between gap-2 border border-destructive/30 p-2 text-[11px] text-destructive">
            <p>{localError}</p>
            <Button size="xs" variant="outline" onClick={clearError}>
              Dismiss
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {livePhase === "idle" ? (
            <Button disabled={!canStart} onClick={() => void start(startOptions)}>
              {isResetting ? "Resetting…" : "Start live dubbing"}
            </Button>
          ) : null}

          {livePhase === "starting" ? <Button disabled>Starting…</Button> : null}

          {livePhase === "live" ? (
            <>
              <Button
                variant={isPaused ? "default" : "outline"}
                disabled={pausePending || isResetting}
                onClick={() => void togglePause(!isPaused)}
              >
                {isPaused ? "Resume" : "Pause"}
              </Button>
              <Button
                disabled={pausePending || isResetting}
                onClick={() => void endGracefully()}
              >
                End stream
              </Button>
              <Button variant="destructive" disabled={isResetting} onClick={handleStopNow}>
                Stop now
              </Button>
            </>
          ) : null}

          {livePhase === "ending" ? (
            <>
              <Button disabled>Finishing…</Button>
              <Button variant="destructive" disabled={isResetting} onClick={handleStopNow}>
                Stop now
              </Button>
            </>
          ) : null}

          {livePhase === "ended" ? (
            <Button disabled={isResetting} onClick={handleNewSession}>
              {isResetting ? "Resetting…" : "New session"}
            </Button>
          ) : null}

          {liveStatus?.active === true &&
          (livePhase === "live" || livePhase === "ending") &&
          !liveStatus.playback_ready ? (
            <Button
              variant="outline"
              disabled={skipPending}
              onClick={() => void skipBufferNow()}
            >
              Start playback now
            </Button>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Input mode</label>
            <Select
              value={inputMode}
              items={INPUT_MODE_ITEMS}
              disabled={locked}
              onValueChange={(value) => {
                if (value === "audio_video" || value === "audio") {
                  onInputModeChange(value);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INPUT_MODE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Output mode</label>
            <Select
              value={effectiveOutputMode}
              items={OUTPUT_MODE_ITEMS}
              disabled={locked || inputMode === "audio"}
              onValueChange={(value) => {
                if (value === "audio_video" || value === "audio") {
                  onOutputModeChange(value);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OUTPUT_MODE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Camera</label>
            <Select
              value={selectedCameraId || cameras[0]?.deviceId || ""}
              items={cameraItems}
              disabled={locked || inputMode === "audio" || cameras.length === 0}
              onValueChange={handleCameraChange}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="No camera" />
              </SelectTrigger>
              <SelectContent>
                {cameraItems.map((item, index) => (
                  <SelectItem key={item.value || `camera-${index}`} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Microphone</label>
            <Select
              value={selectedMicrophoneId || microphones[0]?.deviceId || ""}
              items={microphoneItems}
              disabled={locked || microphones.length === 0}
              onValueChange={handleMicrophoneChange}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="No microphone" />
              </SelectTrigger>
              <SelectContent>
                {microphoneItems.map((item, index) => (
                  <SelectItem key={item.value || `mic-${index}`} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3">
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={musicMode}
              disabled={modesDisabled}
              onCheckedChange={(checked) => void toggleMusicMode(checked)}
            />
            <span>Music mode</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={captionMode}
              disabled={modesDisabled}
              onCheckedChange={(checked) => void toggleCaptionMode(checked)}
            />
            <span>Caption mode</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={audioProcessing}
              disabled={locked}
              onCheckedChange={handleAudioProcessingChange}
            />
            <span>Clean audio</span>
          </label>
        </div>

        <div className="space-y-1.5 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="delay-buffer-seconds"
              className="text-[11px] font-medium text-muted-foreground"
            >
              Delay buffer ({MIN_BUFFER_SECONDS}–{MAX_BUFFER_SECONDS}s)
            </label>
            <span className="text-[11px] text-muted-foreground">
              {formatDuration(bufferSeconds)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {BUFFER_PRESETS.map((preset) => (
              <Button
                key={preset}
                size="xs"
                variant={bufferSeconds === preset ? "default" : "outline"}
                disabled={locked}
                onClick={() => {
                  setBufferDraft(String(preset));
                  onBufferSecondsChange(preset);
                }}
              >
                {bufferPresetLabel(preset)}
              </Button>
            ))}
            <Input
              id="delay-buffer-seconds"
              type="number"
              min={MIN_BUFFER_SECONDS}
              max={MAX_BUFFER_SECONDS}
              step={1}
              value={bufferDraft}
              disabled={locked}
              aria-invalid={!isBufferValid}
              onChange={(event) => handleBufferDraftChange(event.target.value)}
              onBlur={() => {
                if (!isBufferValid) {
                  setBufferDraft(String(bufferSeconds));
                }
              }}
              className="w-24 tabular-nums"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function VoiceCloneSection() {
  const engineReady = useStreamEngineStore((state) => state.engine?.phase === "ready");
  const voiceCloningAvailable = useTtsSettingsStore((state) => state.voiceCloningAvailable);
  const voiceCloneActive = useTtsSettingsStore((state) => state.voiceCloneActive);
  const customVoice = useTtsSettingsStore((state) => state.customVoice);
  const isVoiceUpdating = useTtsSettingsStore((state) => state.isVoiceUpdating);
  const isUpdating = useTtsSettingsStore((state) => state.isUpdating);
  const voiceError = useTtsSettingsStore((state) => state.voiceError);
  const uploadVoiceClone = useTtsSettingsStore((state) => state.uploadVoiceClone);
  const resetVoiceClone = useTtsSettingsStore((state) => state.resetVoiceClone);
  const clearVoiceError = useTtsSettingsStore((state) => state.clearVoiceError);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isUnavailable = voiceCloningAvailable === false;
  const isDisabled = !engineReady || isVoiceUpdating || isUpdating || isUnavailable;
  const hasCustomVoice = voiceCloneActive || Boolean(customVoice);

  const meta = isVoiceUpdating
    ? "Updating"
    : hasCustomVoice
      ? "Cloned"
      : "Default";

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void uploadVoiceClone(file);
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Voice cloning" meta={meta} />
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
        <div className="space-y-0.5 text-[11px]">
          <p className="text-muted-foreground">Active voice</p>
          <p className="truncate font-medium" title={customVoice ?? "Default (native voice)"}>
            {customVoice ?? "Default (native voice)"}
          </p>
        </div>

        {voiceError ? (
          <div className="space-y-1.5 border border-destructive/30 p-2 text-[11px] text-destructive">
            <p className="leading-snug">{voiceError}</p>
            <Button size="xs" variant="outline" onClick={clearVoiceError}>
              Dismiss
            </Button>
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4"
          disabled={isDisabled}
          onChange={handleFileChange}
          className="sr-only"
          aria-label="Upload reference voice clip"
        />

        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            disabled={isDisabled}
            onClick={() => fileInputRef.current?.click()}
          >
            {isVoiceUpdating ? "Uploading…" : "Upload clip"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isDisabled || !hasCustomVoice}
            onClick={() => void resetVoiceClone()}
          >
            Reset default
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground">
          {!engineReady
            ? "Waiting for engines."
            : isUnavailable
              ? "OpenVoice v2 cloning is not available."
              : "Shared across MMS & Piper. Upload a 3–10s WAV, MP3, or M4A clip."}
        </p>
      </div>
    </section>
  );
}

function TtsControlSection() {
  const engineReady = useStreamEngineStore((state) => state.engine?.phase === "ready");
  const backend = useTtsSettingsStore((state) => state.backend);
  const languages = useTtsSettingsStore((state) => state.languages);
  const targetLang = useTtsSettingsStore((state) => state.targetLang);
  const speakingRate = useTtsSettingsStore((state) => state.speakingRate);
  const isLoading = useTtsSettingsStore((state) => state.isLoading);
  const isUpdating = useTtsSettingsStore((state) => state.isUpdating);
  const error = useTtsSettingsStore((state) => state.error);
  const reload = useTtsSettingsStore((state) => state.reload);
  const changeBackend = useTtsSettingsStore((state) => state.changeBackend);
  const changeLanguage = useTtsSettingsStore((state) => state.changeLanguage);
  const changeSpeakingRate = useTtsSettingsStore((state) => state.changeSpeakingRate);

  const isBusy = isLoading || isUpdating;
  const controlsDisabled = !engineReady || isBusy || backend === null;
  const rateOptions = Array.from(new Set<number>([...SPEAKING_RATE_OPTIONS, speakingRate])).sort(
    (left, right) => left - right,
  );
  const hasCurrentLanguage = languages.some((language) => language.nllb === targetLang);
  const backendItems = useMemo(
    () => TTS_BACKEND_OPTIONS.map((option) => ({ value: option.id, label: option.label })),
    [],
  );
  const languageItems = useMemo(() => {
    const items = languages.map((language) => ({ value: language.nllb, label: language.name }));
    if (!hasCurrentLanguage && targetLang) {
      items.unshift({ value: targetLang, label: `${targetLang} (current)` });
    }
    return items;
  }, [hasCurrentLanguage, languages, targetLang]);
  const rateItems = useMemo(
    () => rateOptions.map((rate) => ({ value: String(rate), label: rateLabel(rate) })),
    [rateOptions],
  );

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="TTS control"
        meta={isUpdating ? "Applying" : isLoading ? "Loading" : undefined}
        action={
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!engineReady || isBusy}
            aria-label="Reload TTS settings"
            onClick={() => void reload()}
          >
            <RefreshCw />
          </Button>
        }
      />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        {error ? (
          <div className="space-y-1.5 border border-destructive/30 p-2 text-[11px] text-destructive">
            <p>{error}</p>
            <Button
              size="xs"
              variant="outline"
              disabled={!engineReady || isBusy}
              onClick={() => void reload()}
            >
              Try again
            </Button>
          </div>
        ) : null}

        {backend === null ? (
          <p className="text-muted-foreground">
            {isLoading
              ? "Loading voice settings…"
              : engineReady
                ? "Voice settings could not be loaded."
                : "Waiting for engines."}
          </p>
        ) : (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Voice engine
              </label>
              <Select
                value={backend}
                items={backendItems}
                disabled={controlsDisabled}
                onValueChange={(value) => {
                  const option = TTS_BACKEND_OPTIONS.find(
                    (candidate) => candidate.id === value,
                  );
                  if (option) {
                    void changeBackend(option.id);
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {backendItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Target language
              </label>
              <Select
                value={targetLang}
                items={languageItems}
                disabled={controlsDisabled || languages.length === 0}
                onValueChange={(value) => {
                  if (typeof value === "string" && value) {
                    void changeLanguage(value);
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="No installed voices" />
                </SelectTrigger>
                <SelectContent>
                  {languageItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Speaking rate
              </label>
              <Select
                value={String(speakingRate)}
                items={rateItems}
                disabled={controlsDisabled || !targetLang}
                onValueChange={(value) => {
                  const next = Number(value);
                  if (Number.isFinite(next)) {
                    void changeSpeakingRate(next);
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {rateItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function SttControlSection() {
  const engine = useStreamEngineStore((state) => state.engine);
  const startEngine = useStreamEngineStore((state) => state.startEngine);
  const isEngineRequesting = useStreamEngineStore((state) => state.isRequesting);
  const livePhase = useLiveStreamStore(selectSessionPhase);
  const isResetting = useLiveStreamStore((state) => state.isResetting);

  const sttSource = useSttSettingsStore((state) => state.sttSource);
  const assemblyAiToken = useSttSettingsStore((state) => state.assemblyAiToken);
  const isSavingKey = useSttSettingsStore((state) => state.isSavingKey);
  const keySavedAt = useSttSettingsStore((state) => state.keySavedAt);
  const keyError = useSttSettingsStore((state) => state.keyError);
  const setSttSource = useSttSettingsStore((state) => state.setSttSource);
  const setAssemblyAiToken = useSttSettingsStore((state) => state.setAssemblyAiToken);
  const saveAssemblyAiToken = useSttSettingsStore((state) => state.saveAssemblyAiToken);

  const sttOnline = engine?.phase === "ready" && engine.sttOnline === true;
  const models = useSttSettingsStore((state) => state.models);
  const currentModelId = useSttSettingsStore((state) => state.currentModelId);
  const isLoading = useSttSettingsStore((state) => state.isLoading);
  const isUpdating = useSttSettingsStore((state) => state.isUpdating);
  const error = useSttSettingsStore((state) => state.error);
  const reload = useSttSettingsStore((state) => state.reload);
  const changeModel = useSttSettingsStore((state) => state.changeModel);

  const isBusy = isLoading || isUpdating;
  const sessionLocked = livePhase !== "idle" || isResetting;
  const hasSettings = models.length > 0 || currentModelId !== "";
  const controlsDisabled = !sttOnline || isBusy || !hasSettings;
  const selectedModel = models.find((model) => model.id === currentModelId) ?? null;
  const sttSourceItems = useMemo(
    () => STT_SOURCE_OPTIONS.map((option) => ({ value: option.id, label: option.label })),
    [],
  );
  const modelItems = useMemo(() => {
    const items = models.map((model) => ({ value: model.id, label: model.name }));
    if (!selectedModel && currentModelId) {
      items.unshift({ value: currentModelId, label: `${currentModelId} (current)` });
    }
    return items;
  }, [currentModelId, models, selectedModel]);

  const handleSourceChange = (value: string | null) => {
    if (value !== "local" && value !== "external") {
      return;
    }
    if (value === sttSource || sessionLocked) {
      return;
    }
    setSttSource(value);
    if (engine && engine.phase !== "starting" && engine.sttSource !== value) {
      void startEngine(value);
    }
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="STT control"
        meta={
          sttSource === "external"
            ? "External"
            : isUpdating
              ? "Switching"
              : isLoading
                ? "Loading"
                : undefined
        }
        action={
          sttSource === "local" ? (
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!sttOnline || isBusy}
              aria-label="Reload STT models"
              onClick={() => void reload()}
            >
              <RefreshCw />
            </Button>
          ) : undefined
        }
      />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-muted-foreground">STT source</label>
          <Select
            value={sttSource}
            items={sttSourceItems}
            disabled={sessionLocked || isEngineRequesting}
            onValueChange={handleSourceChange}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sttSourceItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {sttSource === "external" ? (
          <div className="space-y-1.5">
            <label
              htmlFor="assemblyai-token"
              className="text-[11px] font-medium text-muted-foreground"
            >
              AssemblyAI API key / token
            </label>
            <Input
              id="assemblyai-token"
              type="password"
              value={assemblyAiToken}
              disabled={sessionLocked || isSavingKey}
              placeholder="Paste token or API key"
              onChange={(event) => setAssemblyAiToken(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                disabled={sessionLocked || isSavingKey}
                onClick={() => void saveAssemblyAiToken(assemblyAiToken)}
              >
                {isSavingKey ? "Saving…" : "Save key"}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={sessionLocked || isSavingKey || !assemblyAiToken}
                onClick={() => void saveAssemblyAiToken("")}
              >
                Clear
              </Button>
              {keySavedAt !== null ? (
                <span className="text-[11px] text-muted-foreground">Saved</span>
              ) : null}
            </div>
            {keyError ? (
              <p className="text-[11px] text-destructive">{keyError}</p>
            ) : null}
          </div>
        ) : (
          <>
            {error ? (
              <div className="space-y-1.5 border border-destructive/30 p-2 text-[11px] text-destructive">
                <p>{error}</p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!sttOnline || isBusy}
                  onClick={() => void reload()}
                >
                  Try again
                </Button>
              </div>
            ) : null}

            {!hasSettings ? (
              <p className="text-muted-foreground">
                {isLoading
                  ? "Loading speech models…"
                  : sttOnline
                    ? "Speech models could not be loaded."
                    : "Waiting for STT engine."}
              </p>
            ) : (
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">STT model</label>
                <Select
                  value={currentModelId}
                  items={modelItems}
                  disabled={controlsDisabled || models.length === 0}
                  onValueChange={(value) => {
                    if (typeof value === "string" && value) {
                      void changeModel(value);
                    }
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="No installed models" />
                  </SelectTrigger>
                  <SelectContent>
                    {modelItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedModel ? (
                  <p className="pt-1 text-[11px] text-muted-foreground">{selectedModel.name}</p>
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const MainScreen = () => {
  const engine = useStreamEngineStore((state) => state.engine);
  const engineReady = engine?.phase === "ready";
  const sttSource = useSttSettingsStore((state) => state.sttSource);
  const sttOnline = engineReady === true && engine.sttOnline === true && sttSource === "local";
  const captureStartPreview = useMediaCaptureStore((state) => state.startPreview);
  const isPreviewing = useMediaCaptureStore((state) => state.stream !== null);
  const isAcquiring = useMediaCaptureStore((state) => state.isAcquiring);
  const livePhase = useLiveStreamStore(selectSessionPhase);
  const isResetting = useLiveStreamStore((state) => state.isResetting);

  const [inputMode, setInputMode] = useState<StreamInputMode>("audio_video");
  const [outputMode, setOutputMode] = useState<StreamOutputMode>("audio_video");
  const [bufferSeconds, setBufferSeconds] = useState(DEFAULT_BUFFER_SECONDS);
  const didAutoPreviewRef = useRef(false);

  const sessionLocked = livePhase !== "idle" || isResetting;

  useEffect(() => {
    useStreamEngineStore.getState().connect();
    return () => {
      useStreamEngineStore.getState().disconnect();
    };
  }, []);

  useEffect(() => {
    useMediaCaptureStore.getState().init();
    return () => {
      useMediaCaptureStore.getState().dispose();
    };
  }, []);

  useEffect(() => {
    useStreamMonitorStore
      .getState()
      .setEnabled(engineReady === true, { loadHistory: true });
    return () => {
      useStreamMonitorStore.getState().setEnabled(false, { loadHistory: true });
    };
  }, [engineReady]);

  useEffect(() => {
    useLiveStreamStore.getState().init();
    return () => {
      useLiveStreamStore.getState().dispose();
    };
  }, []);

  useEffect(() => {
    useSttSettingsStore.getState().setEnabled(sttOnline);
  }, [sttOnline]);

  useEffect(() => {
    void useSttSettingsStore.getState().loadAssemblyAiToken();
  }, []);

  useEffect(() => {
    useTtsSettingsStore.getState().setEnabled(engineReady === true);
  }, [engineReady]);

  useEffect(() => {
    if (didAutoPreviewRef.current) {
      return;
    }
    didAutoPreviewRef.current = true;
    void captureStartPreview(true);
  }, [captureStartPreview]);

  const effectiveOutputMode: StreamOutputMode = inputMode === "audio" ? "audio" : outputMode;

  const startOptions = useMemo<StartStreamOptions>(
    () => ({
      inputMode,
      outputMode: effectiveOutputMode,
      bufferSeconds,
    }),
    [bufferSeconds, effectiveOutputMode, inputMode],
  );

  const handleInputModeChange = (nextMode: StreamInputMode) => {
    if (sessionLocked || nextMode === inputMode) {
      return;
    }
    setInputMode(nextMode);
    if (isPreviewing || isAcquiring) {
      void captureStartPreview(nextMode === "audio_video");
    }
  };

  const handleOutputModeChange = (nextMode: StreamOutputMode) => {
    if (sessionLocked) {
      return;
    }
    setOutputMode(nextMode === "audio" ? "audio" : nextMode);
  };

  const handleBufferSecondsChange = (nextSeconds: number) => {
    if (sessionLocked) {
      return;
    }
    setBufferSeconds(nextSeconds);
  };

  return (
    <div className="size-full">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel minSize={"10%"} maxSize={"30%"}>
          <ResizablePanelGroup orientation="vertical">
            {/**Telemetry */}
            <ResizablePanel minSize={"10%"} maxSize={"30%"}>
              <TelemetrySection />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/** Export area */}
            <ResizablePanel minSize={"10%"} maxSize={"30%"}>
              <ExportsSection fallbackOutputMode={effectiveOutputMode} />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/**Engine status */}
            <ResizablePanel defaultSize={"40%"}>
              <EngineStatusSection />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>

        <ResizableHandle withHandle />

        {/* Video and controls */}
        <ResizablePanel defaultSize={"40%"}>
          <ResizablePanelGroup orientation="vertical">
            {/**Camera stream */}
            <ResizablePanel minSize={"10%"} maxSize={"30%"}>
              <CameraStreamSection inputMode={inputMode} locked={sessionLocked} />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/**Output stream */}
            <ResizablePanel minSize={"10%"} maxSize={"30%"}>
              <OutputStreamSection />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/**controls like start button, music mode toggle, select for camera + mic and mic only and the rest */}
            <ResizablePanel defaultSize={"40%"}>
              <ControlsSection
                inputMode={inputMode}
                outputMode={outputMode}
                bufferSeconds={bufferSeconds}
                onInputModeChange={handleInputModeChange}
                onOutputModeChange={handleOutputModeChange}
                onBufferSecondsChange={handleBufferSecondsChange}
                startOptions={startOptions}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>

        <ResizableHandle withHandle />

        <ResizablePanel minSize={"10%"} maxSize={"30%"}>
          <ResizablePanelGroup orientation="vertical">
            {/**Voice cloning */}
            <ResizablePanel minSize={"15%"} defaultSize={"28%"}>
              <VoiceCloneSection />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/**TTS control */}
            <ResizablePanel minSize={"20%"} defaultSize={"40%"}>
              <TtsControlSection />
            </ResizablePanel>
            <ResizableHandle withHandle />
            {/**STT control */}
            <ResizablePanel minSize={"15%"} defaultSize={"32%"}>
              <SttControlSection />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
};

export default MainScreen;
