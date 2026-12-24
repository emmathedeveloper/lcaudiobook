import {
  AlertCircle,
  AudioLines,
  Captions,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  StreamCaption,
  StreamOutputMode,
  StreamStatus,
} from "@shared/live-stream";
import { EqualizerBars } from "@src/features/stream/components/primitives";
import {
  formatDuration,
  formatMilliseconds,
  isInputStreamStillDraining,
} from "@src/features/stream/lib/format";
import { cn } from "@src/lib/utils";
import { useHlsPlaybackStore } from "@src/features/stream/stores/hls-playback-store";
import { selectActiveCaption, useStreamMonitorStore } from "@src/features/stream/stores/stream-monitor-store";

type StageState =
  | "standby"
  | "buffering"
  | "playing"
  | "paused"
  | "autoplay"
  | "complete"
  | "error";

type CompletedSession = {
  sessionId: string;
  outputMode: StreamOutputMode;
  totalDurationMs: number;
};

type StageBadge = {
  label: string;
  dotClass: string;
  pulse?: boolean;
};

const CONTROLS_HIDE_DELAY_MS = 2800;

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function resolveOutputMode(status: StreamStatus | null | undefined): StreamOutputMode {
  if (!status) {
    return "audio_video";
  }
  if (status.output_mode) {
    return status.output_mode;
  }
  if (status.input_mode === "audio") {
    return "audio";
  }
  return "audio_video";
}

function getStageBadge(state: StageState, isDraining: boolean): StageBadge {
  switch (state) {
    case "playing":
      return isDraining
        ? { label: "Finishing output", dotClass: "bg-info", pulse: true }
        : { label: "Live output", dotClass: "bg-success", pulse: true };
    case "buffering":
      return { label: "Buffering", dotClass: "bg-info", pulse: true };
    case "paused":
      return { label: "Paused", dotClass: "bg-warning" };
    case "autoplay":
      return { label: "Ready to play", dotClass: "bg-warning" };
    case "complete":
      return { label: "Session complete", dotClass: "bg-success" };
    case "error":
      return { label: "Playback issue", dotClass: "bg-destructive" };
    default:
      return { label: "Standby", dotClass: "bg-stage-foreground/35" };
  }
}

function CaptionOverlay({ caption }: { caption: StreamCaption }) {
  const translatedText = caption.translated_text.trim() || caption.source_text.trim();
  if (!translatedText) {
    return null;
  }
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-20 z-10 flex justify-center px-5 sm:bottom-24 sm:px-8">
      <div className="max-w-5xl rounded-2xl border border-stage-foreground/10 bg-stage/70 px-5 py-3 text-center shadow-2xl backdrop-blur-md sm:px-7 sm:py-4">
        {caption.source_text.trim() ? (
          <p
            dir="auto"
            className="mx-auto line-clamp-2 max-w-3xl text-xs leading-relaxed text-stage-foreground/60 sm:text-sm"
          >
            {caption.source_text}
          </p>
        ) : null}
        <p
          dir="auto"
          className="mt-1 text-balance text-[clamp(1.15rem,2.3vw,2rem)] font-semibold leading-snug tracking-tight text-stage-foreground drop-shadow-sm"
        >
          {translatedText}
        </p>
      </div>
    </div>
  );
}

function StandbyOverlay() {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-stage px-6">
      <div aria-hidden="true" className="output-ambient absolute inset-0" />
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.18] [background-image:linear-gradient(to_right,var(--stage-foreground)_1px,transparent_1px),linear-gradient(to_bottom,var(--stage-foreground)_1px,transparent_1px)] [background-size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_72%)]"
      />
      <div className="relative flex max-w-lg flex-col items-center text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl border border-stage-foreground/12 bg-stage-foreground/[0.06] text-stage-foreground/80 shadow-2xl">
          <MonitorPlay size={28} aria-hidden="true" />
        </div>
        <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.24em] text-stage-foreground/45">
          LCAudioBook Output
        </p>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-stage-foreground sm:text-3xl">
          Ready for translated playback
        </p>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-stage-foreground/55">
          Start live dubbing from the controller window. The buffered translated stream, synced
          captions, and output audio will play here.
        </p>
        <div className="mt-7 inline-flex items-center gap-2 rounded-full border border-stage-foreground/10 bg-stage-foreground/[0.04] px-3.5 py-1.5 text-[11px] text-stage-foreground/50">
          <span className="size-1.5 animate-pulse rounded-full bg-stage-foreground/50" aria-hidden="true" />
          Waiting for a live session on port 5026
        </div>
      </div>
    </div>
  );
}

type BufferingOverlayProps = {
  status: StreamStatus;
  isPaused: boolean;
  isDraining: boolean;
};

function BufferingOverlay({ status, isPaused, isDraining }: BufferingOverlayProps) {
  const bufferSeconds = status.buffer_seconds;
  const remainingSeconds = Math.max(0, status.buffer_remaining_sec);
  const bufferProgress =
    bufferSeconds > 0 ? clampProgress(1 - remainingSeconds / bufferSeconds) : 0;
  const progressPercent = Math.round(bufferProgress * 100);
  const isPreparingPlaylist = status.playback_ready && !status.hls_url;

  let title = "Buffering translated output";
  let description = `Playback begins once ${formatDuration(bufferSeconds)} of translated content is buffered.`;

  if (isDraining) {
    title = "Input stream still in memory";
    description = isPreparingPlaylist
      ? "The input has ended and the engine is preparing the first playable segment."
      : "The input has ended. The engine is finishing the buffered timeline before playback starts.";
  } else if (isPaused) {
    title = "Buffering paused";
    description = "Resume the stream from the controller window to continue filling the delay buffer.";
  } else if (isPreparingPlaylist) {
    title = "Preparing output playlist";
    description = "The delay buffer is ready. Waiting for the HLS playlist to become available.";
  }

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-stage/88 px-6 backdrop-blur-md">
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl border border-stage-foreground/12 bg-stage-foreground/[0.06] text-stage-foreground/80">
          {isPaused && !isDraining ? (
            <Pause size={24} aria-hidden="true" />
          ) : isDraining ? (
            <Loader2 size={24} className="animate-spin" aria-hidden="true" />
          ) : (
            <AudioLines size={24} aria-hidden="true" />
          )}
        </div>
        <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.22em] text-stage-foreground/45">
          {status.output_mode === "audio" ? "Audio-only output" : "Translated output"}
        </p>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-stage-foreground">{title}</p>
        <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-stage-foreground/55">
          {description}
        </p>

        {!isPreparingPlaylist ? (
          <div className="mt-7 w-full">
            <div className="flex items-end justify-between gap-3">
              <div className="text-left">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-stage-foreground/40">
                  Remaining delay
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-stage-foreground">
                  {formatDuration(remainingSeconds)}
                </p>
              </div>
              <p className="font-mono text-[11px] tabular-nums text-stage-foreground/45">
                {formatMilliseconds(status.input_clock_ms)} captured
              </p>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent}
              aria-label="Delay buffer progress"
              className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-stage-foreground/12"
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-500 ease-out",
                  isDraining ? "bg-info" : "bg-stage-foreground/80",
                )}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-stage-foreground/45">
              <span>0:00</span>
              <span>
                {status.hls_segments} {status.hls_segments === 1 ? "segment" : "segments"} cached
              </span>
              <span>{formatDuration(bufferSeconds)}</span>
            </div>
          </div>
        ) : (
          <div className="mt-7 inline-flex items-center gap-2 text-xs text-stage-foreground/50">
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            Waiting for live.m3u8
          </div>
        )}
      </div>
    </div>
  );
}

function PausedOverlay({ outputClockMs }: { outputClockMs: number }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-stage/70 px-6 backdrop-blur-sm">
      <div className="flex max-w-sm flex-col items-center text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl border border-warning/25 bg-warning/15 text-warning">
          <Pause size={24} aria-hidden="true" />
        </div>
        <p className="mt-4 text-2xl font-semibold tracking-tight text-stage-foreground">
          Playback paused
        </p>
        <p className="mt-2 text-sm leading-relaxed text-stage-foreground/55">
          The output clock is frozen at{" "}
          <span className="font-mono font-medium tabular-nums text-stage-foreground/80">
            {formatMilliseconds(outputClockMs)}
          </span>
          . Resume from the controller window to continue from the exact frame.
        </p>
      </div>
    </div>
  );
}

type CompleteOverlayProps = {
  outputMode: StreamOutputMode;
  totalDurationMs: number;
};

function CompleteOverlay({ outputMode, totalDurationMs }: CompleteOverlayProps) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-stage/82 px-6 backdrop-blur-sm">
      <div className="flex max-w-sm flex-col items-center text-center">
        <div className="flex size-14 items-center justify-center rounded-full border border-success/25 bg-success/15 text-success">
          <Check size={26} aria-hidden="true" />
        </div>
        <p className="mt-4 text-2xl font-semibold tracking-tight text-stage-foreground">
          Session complete
        </p>
        <p className="mt-2 text-sm leading-relaxed text-stage-foreground/55">
          The buffered translated stream finished playing.
          {totalDurationMs > 0 ? (
            <>
              {" "}
              Total output length{" "}
              <span className="font-mono font-medium tabular-nums text-stage-foreground/80">
                {formatMilliseconds(totalDurationMs)}
              </span>
              .
            </>
          ) : null}
        </p>
        <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-stage-foreground/10 bg-stage-foreground/[0.05] px-3 py-1.5 text-[11px] text-stage-foreground/50">
          {outputMode === "audio" ? (
            <AudioLines size={13} aria-hidden="true" />
          ) : (
            <MonitorPlay size={13} aria-hidden="true" />
          )}
          {outputMode === "audio" ? "Audio-only output finished" : "Video + audio output finished"}
        </div>
        <p className="mt-4 text-xs text-stage-foreground/40">
          Save the MP4/WAV and caption exports from the controller window.
        </p>
      </div>
    </div>
  );
}

export default function OutputScreen() {
  const status = useStreamMonitorStore((state) => state.status);
  const statusConnected = useStreamMonitorStore((state) => state.statusConnected);
  const activeCaption = useStreamMonitorStore(selectActiveCaption);
  const playbackError = useHlsPlaybackStore((state) => state.playbackError);
  const autoplayBlocked = useHlsPlaybackStore((state) => state.autoplayBlocked);
  const retryPlayback = useHlsPlaybackStore((state) => state.retry);
  const resumePlayback = useHlsPlaybackStore((state) => state.resumePlayback);
  const mediaRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [mediaEnded, setMediaEnded] = useState(false);
  const [completedSession, setCompletedSession] = useState<CompletedSession | null>(null);
  const [playbackSessionId, setPlaybackSessionId] = useState<string | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const mediaEndedRef = useRef(false);
  const lastActiveStatusRef = useRef<StreamStatus | null>(null);
  const wasActiveRef = useRef(false);

  useEffect(() => {
    useStreamMonitorStore.getState().setEnabled(true, { loadHistory: true });
    return () => {
      useStreamMonitorStore.getState().setEnabled(false);
    };
  }, []);

  useEffect(() => {
    return () => {
      useHlsPlaybackStore.getState().dispose();
    };
  }, []);

  const activeSessionId =
    status?.active === true && status.session_id ? status.session_id : null;
  const hasActiveSession = activeSessionId !== null;

  if (status?.active === true && status.session_id) {
    lastActiveStatusRef.current = status;
  }

  useEffect(() => {
    useHlsPlaybackStore.getState().sync({
      media: mediaRef.current,
      sessionId: playbackSessionId,
      status,
      enabled: true,
    });
  }, [playbackSessionId, status]);

  const playbackReady = status?.playback_ready === true;
  const hlsUrl = status?.hls_url ?? null;
  const isPaused = status?.paused === true;
  const isDraining = isInputStreamStillDraining(status);
  const outputMode = hasActiveSession
    ? resolveOutputMode(status)
    : (completedSession?.outputMode ??
      resolveOutputMode(lastActiveStatusRef.current ?? status));
  const isAudioOnly = outputMode === "audio";

  const reachedEnd =
    hasActiveSession &&
    status !== null &&
    playbackReady &&
    status.hls_finished === true &&
    !isDraining;

  useEffect(() => {
    mediaEndedRef.current = false;
    setMediaEnded(false);
  }, [activeSessionId]);

  useEffect(() => {
    if (!status) {
      return;
    }
    const isActive = status.active === true && Boolean(status.session_id);
    if (isActive) {
      const sessionId = status.session_id;
      if (!sessionId) {
        return;
      }
      lastActiveStatusRef.current = status;
      wasActiveRef.current = true;
      setPlaybackSessionId((current) => (current === sessionId ? current : sessionId));
      if (
        status.playback_ready &&
        status.hls_finished &&
        !isInputStreamStillDraining(status)
      ) {
        setCompletedSession((current) => {
          if (current && current.sessionId === sessionId) {
            return current;
          }
          return {
            sessionId,
            outputMode: resolveOutputMode(status),
            totalDurationMs: status.total_duration_ms,
          };
        });
      }
      return;
    }

    // When the engine resets to inactive it stops broadcasting, so the poll
    // fallback in the stream monitor store delivers this snapshot. Decide from the last
    // active status whether playback completed or the session was aborted.
    if (!wasActiveRef.current) {
      return;
    }
    wasActiveRef.current = false;
    const lastActive = lastActiveStatusRef.current;
    const completedSessionId = lastActive?.session_id ?? null;
    const completed =
      lastActive !== null &&
      completedSessionId !== null &&
      lastActive.playback_ready &&
      (lastActive.hls_finished || status.hls_finished || mediaEndedRef.current);
    // Any inactive snapshot is an engine reset/abort. Tear down the HLS player
    // so the next session starts clean, while preserving the completion card
    // when the last active snapshot had already finished playing out.
    setPlaybackSessionId(null);
    if (completed && lastActive && completedSessionId) {
      setCompletedSession({
        sessionId: completedSessionId,
        outputMode: resolveOutputMode(lastActive),
        totalDurationMs:
          lastActive.total_duration_ms || status.total_duration_ms,
      });
    } else {
      setCompletedSession(null);
    }
  }, [status]);

  useEffect(() => {
    if (!hasActiveSession || !activeSessionId) {
      return;
    }
    if (completedSession && completedSession.sessionId !== activeSessionId) {
      setCompletedSession(null);
    }
  }, [activeSessionId, completedSession, hasActiveSession]);

  const showComplete = hasActiveSession
    ? reachedEnd || (mediaEnded && status?.hls_finished === true)
    : completedSession !== null;
  const summary: CompletedSession | null = showComplete
    ? hasActiveSession && activeSessionId
      ? {
          sessionId: activeSessionId,
          outputMode,
          totalDurationMs: status?.total_duration_ms ?? 0,
        }
      : completedSession
    : null;

  let stageState: StageState;
  if (hasActiveSession) {
    if (playbackError) {
      stageState = "error";
    } else if (!playbackReady || !hlsUrl) {
      stageState = "buffering";
    } else if (isPaused) {
      stageState = "paused";
    } else if (autoplayBlocked) {
      stageState = "autoplay";
    } else if (showComplete) {
      stageState = "complete";
    } else {
      stageState = "playing";
    }
  } else {
    stageState = completedSession ? "complete" : "standby";
  }

  const isPlaying = stageState === "playing";
  const badge = getStageBadge(stageState, isDraining);
  const captionModeOn = status?.caption_mode === true;
  const showCaptionLayer =
    hasActiveSession &&
    playbackReady &&
    captionModeOn &&
    activeCaption !== null &&
    !showComplete;

  const totalDurationMs = hasActiveSession
    ? (status?.total_duration_ms ?? 0)
    : (completedSession?.totalDurationMs ?? 0);
  const outputClockMs = hasActiveSession
    ? (status?.output_clock_ms ?? 0)
    : showComplete
      ? totalDurationMs
      : 0;
  const outputProgress =
    showComplete && totalDurationMs <= 0
      ? 1
      : clampProgress(outputClockMs / Math.max(1, totalDurationMs));
  const outputPercent = Math.round(outputProgress * 100);
  const showTimeline = hasActiveSession || showComplete;
  const showPersistentDrainNotice =
    hasActiveSession && isDraining && playbackReady;
  const showReconnectNotice =
    hasActiveSession && !statusConnected && stageState !== "complete";

  const clearHideTimer = useCallback((): void => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback((): void => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setControlsVisible(false);
    }, CONTROLS_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  const revealControls = useCallback((): void => {
    setControlsVisible(true);
    if (isPlaying) {
      scheduleHide();
    }
  }, [isPlaying, scheduleHide]);

  useEffect(() => {
    clearHideTimer();
    if (!isPlaying) {
      setControlsVisible(true);
      return;
    }
    scheduleHide();
  }, [clearHideTimer, isPlaying, scheduleHide]);

  useEffect(() => {
    return () => {
      clearHideTimer();
    };
  }, [clearHideTimer]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const toggleFullscreen = useCallback((): void => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen().catch((fullscreenError: unknown) => {
        console.warn("[live-stream] Could not leave fullscreen:", fullscreenError);
      });
      return;
    }
    if (!stage.requestFullscreen) {
      return;
    }
    void stage.requestFullscreen().catch((fullscreenError: unknown) => {
      console.warn("[live-stream] Could not enter fullscreen:", fullscreenError);
    });
  }, []);

  const controlsHidden = isPlaying && !controlsVisible;
  const badgeColorClass = useMemo(() => {
    if (stageState === "playing") {
      return isDraining ? "border-info/25 bg-info/15 text-info" : "border-success/25 bg-success/15 text-success";
    }
    if (stageState === "buffering") {
      return "border-info/25 bg-info/15 text-info";
    }
    if (stageState === "paused" || stageState === "autoplay") {
      return "border-warning/25 bg-warning/15 text-warning";
    }
    if (stageState === "complete") {
      return "border-success/25 bg-success/15 text-success";
    }
    if (stageState === "error") {
      return "border-destructive/25 bg-destructive/15 text-destructive";
    }
    return "border-stage-foreground/10 bg-stage-foreground/[0.06] text-stage-foreground/65";
  }, [isDraining, stageState]);

  const modeLabel = isAudioOnly ? "Audio only" : "Video + audio";

  return (
    <div
      ref={stageRef}
      onPointerMove={revealControls}
      onPointerDown={revealControls}
      onFocusCapture={() => {
        setControlsVisible(true);
        clearHideTimer();
      }}
      className="relative h-svh w-full overflow-hidden bg-stage text-stage-foreground select-none"
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <video
          ref={mediaRef}
          playsInline
          preload="auto"
          aria-label={
            isAudioOnly ? "Translated audio-only HLS output" : "Translated video HLS output"
          }
          onEnded={() => {
            mediaEndedRef.current = true;
            setMediaEnded(true);
          }}
          className={
            isAudioOnly
              ? "pointer-events-none absolute size-px opacity-0"
              : "size-full bg-stage object-contain"
          }
        />
      </div>

      {isAudioOnly && stageState !== "standby" ? (
        <div className="absolute inset-0 z-0 flex items-center justify-center overflow-hidden">
          <div aria-hidden="true" className="output-ambient absolute inset-0" />
          <div className="relative flex flex-col items-center px-8 pb-16 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl border border-stage-foreground/12 bg-stage-foreground/[0.06] text-stage-foreground/80">
              <AudioLines size={28} aria-hidden="true" />
            </div>
            <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.26em] text-stage-foreground/40">
              Audio-only output
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-stage-foreground sm:text-3xl">
              Translated audio stream
            </p>
            <div className="mt-9 flex h-28 items-end justify-center">
              <EqualizerBars
                active={isPlaying && !isPaused}
                count={28}
                className="h-28 gap-1.5 text-stage-foreground/70 sm:gap-2"
                barClassName="w-1.5 sm:w-2"
              />
            </div>
            <p className="mt-8 text-xs text-stage-foreground/40">
              HLS AAC · No video track · Sync captions appear in the lower third
            </p>
          </div>
        </div>
      ) : null}

      {showCaptionLayer && activeCaption ? (
        <CaptionOverlay caption={activeCaption} />
      ) : null}

      {stageState === "standby" ? <StandbyOverlay /> : null}

      {stageState === "buffering" && status ? (
        <BufferingOverlay status={status} isPaused={isPaused} isDraining={isDraining} />
      ) : null}

      {stageState === "paused" && status ? (
        <PausedOverlay outputClockMs={status.output_clock_ms} />
      ) : null}

      {stageState === "autoplay" ? (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-stage/78 px-6 backdrop-blur-sm">
          <div className="flex max-w-sm flex-col items-center text-center">
            <div className="flex size-14 items-center justify-center rounded-full border border-stage-foreground/15 bg-stage-foreground/10 text-stage-foreground">
              <Play size={24} fill="currentColor" aria-hidden="true" />
            </div>
            <p className="mt-4 text-2xl font-semibold tracking-tight text-stage-foreground">
              Playback is ready
            </p>
            <p className="mt-2 text-sm leading-relaxed text-stage-foreground/55">
              Autoplay was blocked in this window. Start the translated stream to continue with
              synced audio and captions.
            </p>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                resumePlayback();
              }}
              className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-stage-foreground px-5 text-sm font-semibold text-stage transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-stage-foreground/50 focus-visible:ring-offset-2 focus-visible:ring-offset-stage focus-visible:outline-none active:scale-[0.98]"
            >
              <Play size={16} fill="currentColor" aria-hidden="true" />
              Start playback
            </button>
          </div>
        </div>
      ) : null}

      {stageState === "error" ? (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-stage/88 px-6 backdrop-blur-md">
          <div className="flex max-w-sm flex-col items-center text-center">
            <div className="flex size-14 items-center justify-center rounded-2xl border border-destructive/25 bg-destructive/15 text-destructive">
              <AlertCircle size={26} aria-hidden="true" />
            </div>
            <p className="mt-4 text-2xl font-semibold tracking-tight text-stage-foreground">
              Output playback interrupted
            </p>
            <p className="mt-2 text-sm leading-relaxed text-stage-foreground/55">
              {playbackError ??
                "The translated HLS stream could not be played. Check the engine and try again."}
            </p>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                retryPlayback();
              }}
              className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-stage-foreground px-5 text-sm font-semibold text-stage transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-stage-foreground/50 focus-visible:ring-offset-2 focus-visible:ring-offset-stage focus-visible:outline-none active:scale-[0.98]"
            >
              <RefreshCw size={15} aria-hidden="true" />
              Retry playback
            </button>
          </div>
        </div>
      ) : null}

      {stageState === "complete" && summary ? (
        <CompleteOverlay
          outputMode={summary.outputMode}
          totalDurationMs={summary.totalDurationMs}
        />
      ) : null}

      {showPersistentDrainNotice || showReconnectNotice ? (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-30 flex flex-col items-center gap-2 px-4">
          {showPersistentDrainNotice ? (
            <div
              role="status"
              className="inline-flex items-center gap-2 rounded-full border border-warning/25 bg-stage/75 px-3.5 py-1.5 text-[11px] font-medium text-warning shadow-lg backdrop-blur-md"
            >
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              Input stream still in memory
            </div>
          ) : null}
          {showReconnectNotice ? (
            <div className="inline-flex items-center gap-2 rounded-full border border-stage-foreground/10 bg-stage/75 px-3.5 py-1.5 text-[11px] text-stage-foreground/65 shadow-lg backdrop-blur-md">
              <span className="size-1.5 animate-pulse rounded-full bg-warning" aria-hidden="true" />
              Reconnecting to stream telemetry…
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        aria-hidden={controlsHidden}
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-50 bg-gradient-to-b from-stage/90 via-stage/45 to-transparent px-4 pt-3.5 pb-12 transition-opacity duration-300 sm:px-6",
          controlsHidden && "opacity-0",
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-stage-foreground/12 bg-stage-foreground/[0.07] text-stage-foreground/85 backdrop-blur-sm">
              <AudioLines size={15} aria-hidden="true" />
            </span>
            <span className="hidden text-xs font-semibold tracking-tight text-stage-foreground/85 sm:inline">
              LCAudioBook Output
            </span>
            <span
              className={cn(
                "pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur-md",
                badgeColorClass,
              )}
            >
              <span
                aria-hidden="true"
                className={cn("size-1.5 rounded-full", badge.dotClass, badge.pulse && "animate-pulse")}
              />
              {badge.label}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {hasActiveSession ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-stage-foreground/10 bg-stage/55 px-2.5 py-1 text-[11px] text-stage-foreground/65 backdrop-blur-md">
                {isAudioOnly ? (
                  <AudioLines size={12} aria-hidden="true" />
                ) : (
                  <MonitorPlay size={12} aria-hidden="true" />
                )}
                {modeLabel}
              </span>
            ) : null}
            {captionModeOn && hasActiveSession ? (
              <span className="hidden items-center gap-1.5 rounded-full border border-stage-foreground/10 bg-stage/55 px-2.5 py-1 text-[11px] text-stage-foreground/65 backdrop-blur-md sm:inline-flex">
                <Captions size={12} aria-hidden="true" />
                Captions
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div
        aria-hidden={controlsHidden}
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-50 bg-gradient-to-t from-stage/92 via-stage/55 to-transparent px-4 pb-4 pt-14 transition-opacity duration-300 sm:px-6",
          controlsHidden && "opacity-0",
        )}
      >
        <div className="flex items-center gap-4">
          {showTimeline ? (
            <>
              <span className="shrink-0 font-mono text-xs tabular-nums text-stage-foreground/80">
                {formatMilliseconds(outputClockMs)}
                <span className="text-stage-foreground/40">
                  {" "}
                  / {totalDurationMs > 0 ? formatMilliseconds(totalDurationMs) : "--:--"}
                </span>
              </span>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={outputPercent}
                aria-label="Output playback progress"
                className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stage-foreground/15"
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-500 ease-out",
                    stageState === "paused"
                      ? "bg-warning"
                      : stageState === "complete"
                        ? "bg-success"
                        : isDraining
                          ? "bg-info"
                          : "bg-stage-foreground/85",
                  )}
                  style={{ width: `${outputPercent}%` }}
                />
              </div>
            </>
          ) : (
            <span className="text-[11px] text-stage-foreground/40">
              Output audio and video appear when a session begins
            </span>
          )}

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              toggleFullscreen();
            }}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="pointer-events-auto inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-stage-foreground/12 bg-stage/55 text-stage-foreground/80 backdrop-blur-md transition-colors hover:bg-stage-foreground/15 hover:text-stage-foreground focus-visible:ring-2 focus-visible:ring-stage-foreground/50 focus-visible:outline-none"
          >
            {isFullscreen ? (
              <Minimize2 size={16} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
