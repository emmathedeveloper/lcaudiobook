import { Maximize2, Minimize2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  StreamCaption,
  StreamOutputMode,
  StreamStatus,
} from "@shared/live-stream";
import { Button } from "@src/components/ui/button";
import { Progress } from "@src/components/ui/progress";
import {
  formatDuration,
  formatMilliseconds,
  isInputStreamStillDraining,
} from "@src/features/stream/lib/format";
import { useHlsPlaybackStore } from "@src/features/stream/stores/hls-playback-store";
import {
  selectActiveCaption,
  useStreamMonitorStore,
} from "@src/features/stream/stores/stream-monitor-store";
import { cn } from "@src/lib/utils";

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

const CONTROLS_HIDE_DELAY_MS = 2800;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value * 100)));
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

function getStageLabel(state: StageState, isDraining: boolean): string {
  switch (state) {
    case "playing":
      return isDraining ? "Finishing output" : "Live";
    case "buffering":
      return "Buffering";
    case "paused":
      return "Paused";
    case "autoplay":
      return "Ready to play";
    case "complete":
      return "Complete";
    case "error":
      return "Error";
    default:
      return "Standby";
  }
}

function CaptionOverlay({ caption }: { caption: StreamCaption }) {
  const translatedText = caption.translated_text.trim() || caption.source_text.trim();
  if (!translatedText) {
    return null;
  }
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex justify-center px-6">
      <div className="max-w-4xl border border-stage-foreground/15 bg-stage/90 px-5 py-3 text-center">
        {caption.source_text.trim() ? (
          <p
            dir="auto"
            className="line-clamp-2 text-xs text-stage-foreground/65"
          >
            {caption.source_text}
          </p>
        ) : null}
        <p
          dir="auto"
          className="mt-1 text-[clamp(1.1rem,2.2vw,1.75rem)] font-semibold leading-snug text-stage-foreground"
        >
          {translatedText}
        </p>
      </div>
    </div>
  );
}

function StateMessage({
  label,
  title,
  description,
  children,
}: {
  label: string;
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-stage px-6">
      <div className="w-full max-w-sm border border-stage-foreground/15 bg-stage p-6 text-center">
        <p className="text-[11px] font-medium uppercase tracking-wider text-stage-foreground/55">
          {label}
        </p>
        <p className="mt-2 text-lg font-semibold text-stage-foreground">{title}</p>
        {description ? (
          <p className="mt-2 text-xs leading-relaxed text-stage-foreground/65">
            {description}
          </p>
        ) : null}
        {children ? <div className="mt-5">{children}</div> : null}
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
  const hideTimerRef = useRef<number | null>(null);
  const mediaEndedRef = useRef(false);
  const lastActiveStatusRef = useRef<StreamStatus | null>(null);
  const wasActiveRef = useRef(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [mediaEnded, setMediaEnded] = useState(false);
  const [completedSession, setCompletedSession] = useState<CompletedSession | null>(null);
  const [playbackSessionId, setPlaybackSessionId] = useState<string | null>(null);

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

    setPlaybackSessionId(null);
    if (completed && lastActive && completedSessionId) {
      setCompletedSession({
        sessionId: completedSessionId,
        outputMode: resolveOutputMode(lastActive),
        totalDurationMs: lastActive.total_duration_ms || status.total_duration_ms,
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
  const stageLabel = getStageLabel(stageState, isDraining);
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
  const outputPercent =
    showComplete && totalDurationMs <= 0
      ? 100
      : clampPercent(outputClockMs / Math.max(1, totalDurationMs));
  const bufferPercent =
    status && status.buffer_seconds > 0
      ? clampPercent(1 - Math.max(0, status.buffer_remaining_sec) / status.buffer_seconds)
      : 0;
  const showTimeline = hasActiveSession || showComplete;
  const showDrainNotice = hasActiveSession && isDraining && playbackReady;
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

      {isAudioOnly && stageState === "playing" ? (
        <div className="absolute inset-0 z-0 flex items-center justify-center bg-stage px-6">
          <div className="text-center">
            <p className="text-[11px] font-medium uppercase tracking-wider text-stage-foreground/55">
              Audio-only output
            </p>
            <p className="mt-1 text-base font-semibold text-stage-foreground">
              Translated audio stream
            </p>
          </div>
        </div>
      ) : null}

      {showCaptionLayer && activeCaption ? (
        <CaptionOverlay caption={activeCaption} />
      ) : null}

      {stageState === "standby" ? (
        <StateMessage
          label="LC AudioBook Output"
          title="Standby"
          description="Start live dubbing from the controller window to play translated output here."
        />
      ) : null}

      {stageState === "buffering" && status ? (
        <StateMessage
          label={isAudioOnly ? "Audio-only output" : "Translated output"}
          title={
            isDraining
              ? "Input stream still in memory"
              : isPaused
                ? "Buffering paused"
                : status.playback_ready && !status.hls_url
                  ? "Preparing playlist"
                  : "Buffering output"
          }
          description={
            isDraining
              ? "Finishing the buffered timeline before playback starts."
              : isPaused
                ? "Resume from the controller window to continue buffering."
                : status.playback_ready && !status.hls_url
                  ? "Waiting for live.m3u8 to become available."
                  : `Playback begins once ${formatDuration(status.buffer_seconds)} is buffered.`
          }
        >
          {!(status.playback_ready && !status.hls_url) ? (
            <div className="space-y-2 text-left">
              <div className="flex items-center justify-between font-mono text-xs tabular-nums text-stage-foreground/75">
                <span>{formatDuration(Math.max(0, status.buffer_remaining_sec))} left</span>
                <span>{bufferPercent}%</span>
              </div>
              <Progress value={bufferPercent} className="w-full" />
              <div className="flex items-center justify-between text-[11px] text-stage-foreground/55">
                <span>
                  {status.hls_segments}{" "}
                  {status.hls_segments === 1 ? "segment" : "segments"} cached
                </span>
                <span className="font-mono tabular-nums">
                  {formatMilliseconds(status.input_clock_ms)} captured
                </span>
              </div>
            </div>
          ) : null}
        </StateMessage>
      ) : null}

      {stageState === "paused" && status ? (
        <StateMessage
          label="Paused"
          title="Playback paused"
          description={`Frozen at ${formatMilliseconds(status.output_clock_ms)}. Resume from the controller window.`}
        />
      ) : null}

      {stageState === "autoplay" ? (
        <StateMessage
          label="Ready"
          title="Playback blocked"
          description="Autoplay was blocked in this window."
        >
          <Button
            variant="secondary"
            onClick={(event) => {
              event.stopPropagation();
              resumePlayback();
            }}
          >
            Start playback
          </Button>
        </StateMessage>
      ) : null}

      {stageState === "error" ? (
        <StateMessage
          label="Error"
          title="Playback interrupted"
          description={playbackError ?? "The translated HLS stream could not be played."}
        >
          <Button
            variant="secondary"
            onClick={(event) => {
              event.stopPropagation();
              retryPlayback();
            }}
          >
            Retry playback
          </Button>
        </StateMessage>
      ) : null}

      {stageState === "complete" && summary ? (
        <StateMessage
          label={summary.outputMode === "audio" ? "Audio-only output" : "Video + audio output"}
          title="Session complete"
          description={
            summary.totalDurationMs > 0
              ? `Finished playing ${formatMilliseconds(summary.totalDurationMs)}. Save exports from the controller window.`
              : "Finished playing. Save exports from the controller window."
          }
        />
      ) : null}

      {showDrainNotice || showReconnectNotice ? (
        <div className="pointer-events-none absolute inset-x-0 top-12 z-30 flex flex-col items-center gap-1.5 px-4">
          {showDrainNotice ? (
            <p className="border border-stage-foreground/20 bg-stage/90 px-3 py-1 text-[11px] font-medium text-stage-foreground">
              Input stream still in memory
            </p>
          ) : null}
          {showReconnectNotice ? (
            <p className="border border-stage-foreground/20 bg-stage/90 px-3 py-1 text-[11px] text-stage-foreground/75">
              Reconnecting to stream telemetry…
            </p>
          ) : null}
        </div>
      ) : null}

      <header
        aria-hidden={controlsHidden}
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-50 flex items-center justify-between gap-3 border-b border-stage-foreground/10 bg-stage/85 px-4 py-2 transition-opacity duration-200",
          controlsHidden && "opacity-0",
        )}
      >
        <div className="flex min-w-0 items-center gap-3 text-xs">
          <span className="font-semibold uppercase tracking-wide text-stage-foreground">
            Output
          </span>
          <span className="text-stage-foreground/65">{stageLabel}</span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[11px] text-stage-foreground/65">
          {hasActiveSession ? <span>{modeLabel}</span> : null}
          {hasActiveSession && captionModeOn ? <span>Captions</span> : null}
        </div>
      </header>

      <footer
        aria-hidden={controlsHidden}
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-50 flex items-center gap-3 border-t border-stage-foreground/10 bg-stage/85 px-4 py-2 transition-opacity duration-200",
          controlsHidden && "opacity-0",
        )}
      >
        {showTimeline ? (
          <>
            <span className="shrink-0 font-mono text-xs tabular-nums text-stage-foreground/85">
              {formatMilliseconds(outputClockMs)}
              <span className="text-stage-foreground/50">
                {" "}
                / {totalDurationMs > 0 ? formatMilliseconds(totalDurationMs) : "--:--"}
              </span>
            </span>
            <Progress value={outputPercent} className="min-w-0 flex-1" />
          </>
        ) : (
          <span className="flex-1 text-[11px] text-stage-foreground/55">
            Waiting for session
          </span>
        )}

        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          onClick={(event) => {
            event.stopPropagation();
            toggleFullscreen();
          }}
          className="pointer-events-auto text-stage-foreground hover:bg-stage-foreground/10 hover:text-stage-foreground"
        >
          {isFullscreen ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </footer>
    </div>
  );
}
