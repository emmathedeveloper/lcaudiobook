import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_BUFFER_SECONDS,
  MIN_BUFFER_SECONDS,
  type StreamEngineState,
  type StreamInputMode,
  type StreamOutputMode,
  type StreamStatus,
} from "@shared/live-stream";
import {
  endStream,
  setCaptionMode as requestCaptionMode,
  setMusicMode as requestMusicMode,
  setStreamPaused,
  skipBuffer,
  startStream,
  stopStream,
  updateStreamConfig,
} from "@src/lib/live-stream/api";
import { isInputStreamStillDraining } from "@src/lib/live-stream/format";
import {
  IngestSession,
  selectRecorderMimeType,
} from "@src/lib/live-stream/ingest-session";
import { useMediaCapture } from "@src/hooks/use-media-capture";
import { useStreamMonitor } from "@src/hooks/use-stream-monitor";

export type SessionPhase = "idle" | "starting" | "live" | "ending" | "ended";

export type StartStreamOptions = {
  inputMode: StreamInputMode;
  outputMode: StreamOutputMode;
  bufferSeconds: number;
};

type ControlKind = "music" | "caption";

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function buildCompletedStatus(
  completed: StreamStatus,
  lastActive: StreamStatus,
): StreamStatus {
  const hlsFinished = completed.hls_finished || lastActive.hls_finished;
  const totalDurationMs = Math.max(completed.total_duration_ms, lastActive.total_duration_ms);
  return {
    ...lastActive,
    active: false,
    ending: false,
    paused: false,
    input_eof: true,
    hls_finished: hlsFinished,
    export_ready: completed.export_ready || lastActive.export_ready,
    hls_segments: Math.max(completed.hls_segments, lastActive.hls_segments),
    captions_count: Math.max(completed.captions_count, lastActive.captions_count),
    utterances_detected: Math.max(
      completed.utterances_detected,
      lastActive.utterances_detected,
    ),
    total_duration_ms: totalDurationMs,
    output_clock_ms: hlsFinished
      ? Math.max(totalDurationMs, completed.output_clock_ms, lastActive.output_clock_ms)
      : Math.max(completed.output_clock_ms, lastActive.output_clock_ms),
    output_mode: completed.output_mode ?? lastActive.output_mode,
    input_mode: completed.input_mode ?? lastActive.input_mode,
    caption_mode: completed.caption_mode ?? lastActive.caption_mode,
    music_mode: completed.music_mode ?? lastActive.music_mode,
    export_ext: completed.export_ext ?? lastActive.export_ext,
    hls_url: completed.hls_url ?? lastActive.hls_url,
    session_id: lastActive.session_id,
  };
}

export function useLiveStream(engine: StreamEngineState | null) {
  const capture = useMediaCapture();
  const {
    prepareForStream,
    release: releaseCapture,
  } = capture;
  const engineReady = engine?.phase === "ready";
  const monitor = useStreamMonitor({ enabled: engineReady, loadHistory: true });

  const [startPending, setStartPending] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [endRequested, setEndRequested] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pausePending, setPausePending] = useState(false);
  const [pauseOptimistic, setPauseOptimistic] = useState<boolean | null>(null);
  const [controlsPending, setControlsPending] = useState<ControlKind | null>(null);
  const [musicDesired, setMusicDesired] = useState(false);
  const [captionDesired, setCaptionDesired] = useState(true);
  const [musicOptimistic, setMusicOptimistic] = useState<boolean | null>(null);
  const [captionOptimistic, setCaptionOptimistic] = useState<boolean | null>(null);
  const [skipPending, setSkipPending] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [completedStatus, setCompletedStatus] = useState<StreamStatus | null>(null);

  const mountedRef = useRef(true);
  const engineRef = useRef<StreamEngineState | null>(engine);
  engineRef.current = engine;
  const startPendingRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const endRequestedRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const hasSeenActiveRef = useRef(false);
  const lastMatchedStatusRef = useRef<StreamStatus | null>(null);
  const monitorStatusRef = useRef<StreamStatus | null>(monitor.status);
  monitorStatusRef.current = monitor.status;
  const staleMonitorStatusRef = useRef<StreamStatus | null>(null);
  const ingestRef = useRef<IngestSession | null>(null);
  const startAttemptRef = useRef(0);

  const matchedStatus =
    sessionId && monitor.status && monitor.status.session_id === sessionId
      ? monitor.status
      : null;

  if (matchedStatus?.active) {
    lastMatchedStatusRef.current = matchedStatus;
  }

  const status = completedStatus ?? matchedStatus;

  let phase: SessionPhase = "idle";
  if (startPending) {
    phase = "starting";
  } else if (sessionActive) {
    if (completedStatus) {
      phase = "ended";
    } else if (endRequested) {
      phase = "ending";
    } else {
      phase = "live";
    }
  }

  const serverPaused = status?.paused;
  const serverMusicMode = status?.music_mode;
  const serverCaptionMode = status?.caption_mode;
  const serverPausedRef = useRef(false);
  serverPausedRef.current = serverPaused === true;
  const pauseDesiredRef = useRef(false);

  const isPaused = pauseOptimistic ?? serverPaused ?? false;
  const musicMode =
    musicOptimistic ??
    (typeof serverMusicMode === "boolean" ? serverMusicMode : musicDesired);
  const captionMode =
    captionOptimistic ??
    (typeof serverCaptionMode === "boolean" ? serverCaptionMode : captionDesired);

  const isDrainingOutput = isInputStreamStillDraining(status);
  const canExport =
    phase === "ended" &&
    status?.export_ready === true &&
    status.hls_finished === true &&
    !isDrainingOutput;

  const clearLocalSession = useCallback((): void => {
    startAttemptRef.current += 1;
    const ingest = ingestRef.current;
    ingestRef.current = null;
    ingest?.abort();
    releaseCapture();
    sessionActiveRef.current = false;
    setSessionActive(false);
    endRequestedRef.current = false;
    setEndRequested(false);
    hasSeenActiveRef.current = false;
    sessionIdRef.current = null;
    lastMatchedStatusRef.current = null;
    setCompletedStatus(null);
    setSessionId(null);
    setPauseOptimistic(null);
    pauseDesiredRef.current = false;
    setMusicOptimistic(null);
    setCaptionOptimistic(null);
    setPausePending(false);
    setControlsPending(null);
    setSkipPending(false);
  }, [releaseCapture]);

  const failActiveSession = useCallback(
    async (message: string, expectedSessionId?: string): Promise<void> => {
      if (expectedSessionId && sessionIdRef.current !== expectedSessionId) {
        return;
      }
      startAttemptRef.current += 1;
      const ingest = ingestRef.current;
      ingestRef.current = null;
      ingest?.abort();
      releaseCapture();
      sessionActiveRef.current = false;
      setSessionActive(false);
      endRequestedRef.current = false;
      setEndRequested(false);
      hasSeenActiveRef.current = false;
      sessionIdRef.current = null;
      lastMatchedStatusRef.current = null;
      setCompletedStatus(null);
      setSessionId(null);
      setPauseOptimistic(null);
      pauseDesiredRef.current = false;
      setMusicOptimistic(null);
      setCaptionOptimistic(null);
      setPausePending(false);
      setControlsPending(null);
      setSkipPending(false);
      if (mountedRef.current) {
        setLocalError(message);
      }
      if (engineRef.current?.phase === "ready") {
        try {
          await stopStream();
        } catch (stopError) {
          console.warn("[live-stream] Could not reset the engine after a stream failure:", stopError);
        }
      }
    },
    [releaseCapture],
  );

  const start = useCallback(
    async (options: StartStreamOptions): Promise<boolean> => {
      if (startPendingRef.current || sessionActiveRef.current) {
        return false;
      }
      const currentEngine = engineRef.current;
      if (!currentEngine || currentEngine.phase !== "ready" || !currentEngine.readyToStream) {
        setLocalError(
          "The streaming engines are not ready yet. Wait for them to finish starting, then try again.",
        );
        return false;
      }

      const bufferSeconds = Math.round(options.bufferSeconds);
      if (
        !Number.isFinite(bufferSeconds) ||
        bufferSeconds < MIN_BUFFER_SECONDS ||
        bufferSeconds > MAX_BUFFER_SECONDS
      ) {
        setLocalError(
          `Buffer duration must be between ${MIN_BUFFER_SECONDS} and ${MAX_BUFFER_SECONDS} seconds.`,
        );
        return false;
      }

      const inputMode = options.inputMode;
      const outputMode: StreamOutputMode =
        inputMode === "audio" ? "audio" : options.outputMode;
      const mimeType = selectRecorderMimeType(inputMode);
      if (!mimeType) {
        setLocalError(
          "This system cannot record WebM audio/video, which is required by the streaming engine.",
        );
        return false;
      }

      const attempt = ++startAttemptRef.current;
      staleMonitorStatusRef.current = monitorStatusRef.current;
      startPendingRef.current = true;
      setStartPending(true);
      setLocalError(null);
      setCompletedStatus(null);
      lastMatchedStatusRef.current = null;
      setPauseOptimistic(null);
      setMusicOptimistic(null);
      setCaptionOptimistic(null);
      let serverStarted = false;

      try {
        const mediaStream = await prepareForStream(inputMode);
        if (startAttemptRef.current !== attempt) {
          releaseCapture();
          return false;
        }

        await updateStreamConfig({
          buffer_seconds: bufferSeconds,
          input_mode: inputMode,
          output_mode: outputMode,
          music_mode: musicDesired,
          caption_mode: captionDesired,
        });
        if (startAttemptRef.current !== attempt) {
          releaseCapture();
          return false;
        }

        const started = await startStream({
          source_type: "live",
          input_mode: inputMode,
          output_mode: outputMode,
          buffer_seconds: bufferSeconds,
        });
        if (startAttemptRef.current !== attempt) {
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not stop a superseded session:", stopError);
          }
          releaseCapture();
          return false;
        }
        serverStarted = true;

        const newSessionId = started.session_id;
        if (!newSessionId) {
          throw new Error("The engine started the stream but did not return a session id.");
        }
        sessionIdRef.current = newSessionId;
        lastMatchedStatusRef.current = started.active === true ? started : null;
        setSessionId(newSessionId);
        hasSeenActiveRef.current = false;

        const ingest = new IngestSession(mediaStream, mimeType, (message) => {
          if (sessionIdRef.current === newSessionId) {
            void failActiveSession(message, newSessionId);
          }
        });
        ingestRef.current = ingest;
        await ingest.start();

        if (startAttemptRef.current !== attempt || sessionIdRef.current !== newSessionId) {
          ingest.abort();
          if (ingestRef.current === ingest) {
            ingestRef.current = null;
          }
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not stop a superseded session:", stopError);
          }
          releaseCapture();
          return false;
        }

        endRequestedRef.current = false;
        setEndRequested(false);
        pauseDesiredRef.current = started.paused === true;
        sessionActiveRef.current = true;
        setSessionActive(true);

        const bridge = window.lcaudio?.stream;
        if (bridge) {
          try {
            const outputResult = await bridge.openOutputWindow();
            if (!outputResult.ok) {
              console.warn(
                "[live-stream] Could not open the output window:",
                outputResult.error.message,
              );
            }
          } catch (windowError) {
            console.warn("[live-stream] Could not open the output window:", windowError);
          }
        }
        return true;
      } catch (error) {
        const ingest = ingestRef.current;
        ingestRef.current = null;
        ingest?.abort();
        if (serverStarted) {
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not reset the engine after a start failure:", stopError);
          }
        }
        releaseCapture();
        if (mountedRef.current && startAttemptRef.current === attempt) {
          sessionActiveRef.current = false;
          setSessionActive(false);
          endRequestedRef.current = false;
          setEndRequested(false);
          sessionIdRef.current = null;
          lastMatchedStatusRef.current = null;
          setSessionId(null);
          hasSeenActiveRef.current = false;
          pauseDesiredRef.current = false;
          setLocalError(messageFromError(error, "Could not start the live stream."));
        }
        return false;
      } finally {
        startPendingRef.current = false;
        if (mountedRef.current) {
          setStartPending(false);
        }
      }
    },
    [
      captionDesired,
      failActiveSession,
      musicDesired,
      prepareForStream,
      releaseCapture,
    ],
  );

  const endGracefully = useCallback(async (): Promise<void> => {
    if (!sessionActiveRef.current || endRequestedRef.current || startPendingRef.current) {
      return;
    }
    endRequestedRef.current = true;
    setEndRequested(true);
    setLocalError(null);
    setPauseOptimistic(null);
    setPausePending(false);
    setControlsPending(null);

    const ingest = ingestRef.current;
    try {
      if (ingest) {
        await ingest.finish();
      }
    } catch (finishError) {
      console.warn("[live-stream] Could not finish the ingest socket cleanly:", finishError);
      ingest?.abort();
    }
    if (ingestRef.current === ingest) {
      ingestRef.current = null;
    }
    if (!sessionActiveRef.current || !endRequestedRef.current) {
      return;
    }

    releaseCapture();
    if (serverPausedRef.current || pauseDesiredRef.current) {
      try {
        await setStreamPaused(false);
        pauseDesiredRef.current = false;
      } catch (resumeError) {
        console.warn("[live-stream] Could not resume the paused engine clocks before ending:", resumeError);
      }
    }
    try {
      await endStream();
    } catch (endError) {
      if (mountedRef.current) {
        setLocalError(
          messageFromError(
            endError,
            "The input stopped, but the engine could not finalize the stream. Use Stop now to reset the session.",
          ),
        );
      }
    }
  }, [releaseCapture]);

  const resetSession = useCallback(async (): Promise<boolean> => {
    if (isResetting) {
      return false;
    }
    const hadSession =
      sessionActiveRef.current ||
      sessionIdRef.current !== null ||
      ingestRef.current !== null ||
      startPendingRef.current;
    setLocalError(null);
    if (!hadSession) {
      clearLocalSession();
      return true;
    }
    setIsResetting(true);
    clearLocalSession();
    try {
      await stopStream();
      return true;
    } catch (resetError) {
      if (mountedRef.current) {
        setLocalError(
          messageFromError(
            resetError,
            "Could not reset the streaming session. Make sure the engine is still running and try again.",
          ),
        );
      }
      return false;
    } finally {
      if (mountedRef.current) {
        setIsResetting(false);
      }
    }
  }, [clearLocalSession, isResetting]);

  const togglePause = useCallback(
    async (nextPaused: boolean): Promise<void> => {
      if (pausePending || !sessionActiveRef.current || endRequestedRef.current) {
        return;
      }
      const ingest = ingestRef.current;
      if (!ingest) {
        return;
      }
      setPausePending(true);
      setLocalError(null);
      setPauseOptimistic(nextPaused);
      if (nextPaused) {
        ingest.pause();
      } else {
        ingest.resume();
      }
      try {
        await setStreamPaused(nextPaused);
        pauseDesiredRef.current = nextPaused;
      } catch (pauseError) {
        if (nextPaused) {
          ingest.resume();
        } else {
          ingest.pause();
        }
        if (mountedRef.current) {
          setPauseOptimistic(null);
          setLocalError(
            messageFromError(
              pauseError,
              nextPaused ? "Could not pause the stream." : "Could not resume the stream.",
            ),
          );
        }
      } finally {
        if (mountedRef.current) {
          setPausePending(false);
        }
      }
    },
    [pausePending],
  );

  const toggleMusicMode = useCallback(
    async (nextEnabled: boolean): Promise<void> => {
      if (controlsPending !== null) {
        return;
      }
      if (!sessionActiveRef.current || endRequestedRef.current) {
        setMusicDesired(nextEnabled);
        setMusicOptimistic(null);
        return;
      }
      setControlsPending("music");
      setMusicOptimistic(nextEnabled);
      setLocalError(null);
      try {
        const confirmed = await requestMusicMode(nextEnabled);
        setMusicDesired(confirmed);
        setMusicOptimistic(confirmed);
      } catch (musicError) {
        if (mountedRef.current) {
          setMusicOptimistic(null);
          setLocalError(messageFromError(musicError, "Could not change Music Mode."));
        }
      } finally {
        if (mountedRef.current) {
          setControlsPending(null);
        }
      }
    },
    [controlsPending],
  );

  const toggleCaptionMode = useCallback(
    async (nextEnabled: boolean): Promise<void> => {
      if (controlsPending !== null) {
        return;
      }
      if (!sessionActiveRef.current || endRequestedRef.current) {
        setCaptionDesired(nextEnabled);
        setCaptionOptimistic(null);
        return;
      }
      setControlsPending("caption");
      setCaptionOptimistic(nextEnabled);
      setLocalError(null);
      try {
        const confirmed = await requestCaptionMode(nextEnabled);
        setCaptionDesired(confirmed);
        setCaptionOptimistic(confirmed);
      } catch (captionError) {
        if (mountedRef.current) {
          setCaptionOptimistic(null);
          setLocalError(messageFromError(captionError, "Could not change Caption Mode."));
        }
      } finally {
        if (mountedRef.current) {
          setControlsPending(null);
        }
      }
    },
    [controlsPending],
  );

  const skipBufferNow = useCallback(async (): Promise<void> => {
    if (skipPending) {
      return;
    }
    setSkipPending(true);
    setLocalError(null);
    try {
      await skipBuffer();
    } catch (skipError) {
      if (mountedRef.current) {
        setLocalError(messageFromError(skipError, "Could not skip the buffer."));
      }
    } finally {
      if (mountedRef.current) {
        setSkipPending(false);
      }
    }
  }, [skipPending]);

  const openOutputWindow = useCallback(async (): Promise<boolean> => {
    const bridge = window.lcaudio?.stream;
    if (!bridge) {
      setLocalError("The live-stream bridge is unavailable. Restart the application and try again.");
      return false;
    }
    try {
      const result = await bridge.openOutputWindow();
      if (!result.ok) {
        setLocalError(result.error.message);
        return false;
      }
      return true;
    } catch (windowError) {
      console.error("[live-stream] Output window IPC failed:", windowError);
      setLocalError("Could not open the output window.");
      return false;
    }
  }, []);

  const clearError = useCallback((): void => {
    setLocalError(null);
  }, []);

  useEffect(() => {
    if (musicOptimistic !== null && serverMusicMode === musicOptimistic) {
      setMusicOptimistic(null);
    }
  }, [musicOptimistic, serverMusicMode]);

  useEffect(() => {
    if (captionOptimistic !== null && serverCaptionMode === captionOptimistic) {
      setCaptionOptimistic(null);
    }
  }, [captionOptimistic, serverCaptionMode]);

  useEffect(() => {
    if (typeof serverMusicMode === "boolean") {
      setMusicDesired(serverMusicMode);
    }
  }, [serverMusicMode]);

  useEffect(() => {
    if (typeof serverCaptionMode === "boolean") {
      setCaptionDesired(serverCaptionMode);
    }
  }, [serverCaptionMode]);

  useEffect(() => {
    if (pauseOptimistic !== null && serverPaused === pauseOptimistic) {
      setPauseOptimistic(null);
    }
  }, [pauseOptimistic, serverPaused]);

  useEffect(() => {
    if (pauseOptimistic === null && typeof serverPaused === "boolean") {
      pauseDesiredRef.current = serverPaused;
    }
  }, [pauseOptimistic, serverPaused]);

  const monitorActive = monitor.status?.active ?? null;
  const monitorSessionId = monitor.status?.session_id ?? null;

  useEffect(() => {
    if (!sessionActiveRef.current || endRequestedRef.current) {
      return;
    }
    if (
      monitorActive === true &&
      monitorSessionId !== null &&
      monitorSessionId === sessionIdRef.current
    ) {
      hasSeenActiveRef.current = true;
      return;
    }
    if (monitorActive === false && hasSeenActiveRef.current) {
      void failActiveSession("The engine stopped the stream unexpectedly.");
    }
  }, [failActiveSession, monitorActive, monitorSessionId]);

  useEffect(() => {
    if (!sessionActiveRef.current || completedStatus !== null) {
      return;
    }
    const current = monitor.status;
    const currentSessionId = sessionIdRef.current;
    if (!current || !currentSessionId) {
      return;
    }

    if (current.active === true) {
      if (current.session_id !== currentSessionId) {
        return;
      }
      if (
        endRequestedRef.current &&
        current.hls_finished === true &&
        current.export_ready === true &&
        !isInputStreamStillDraining(current)
      ) {
        setCompletedStatus(buildCompletedStatus(current, current));
      }
      return;
    }

    if (!endRequestedRef.current) {
      return;
    }
    // Ignore the inactive monitor snapshot that was already in state when this
    // session started; only a fresh inactive snapshot after /stream/end counts.
    if (current === staleMonitorStatusRef.current) {
      return;
    }
    const lastActive = lastMatchedStatusRef.current;
    if (!lastActive || lastActive.session_id !== currentSessionId) {
      return;
    }
    // The engine clears session_id and stops broadcasting once the graceful
    // end has fully finalized. Keep the completed snapshot so exports remain
    // available until the user explicitly starts a new session or resets.
    setCompletedStatus(buildCompletedStatus(current, lastActive));
  }, [completedStatus, monitor.status]);

  const enginePhase = engine?.phase;
  useEffect(() => {
    if (!enginePhase || enginePhase === "ready") {
      return;
    }
    if (!sessionActiveRef.current && !startPendingRef.current) {
      return;
    }
    void failActiveSession("The streaming engine stopped unexpectedly.");
  }, [enginePhase, failActiveSession]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startAttemptRef.current += 1;
      const ingest = ingestRef.current;
      ingestRef.current = null;
      ingest?.abort();
      releaseCapture();
      if (sessionActiveRef.current && engineRef.current?.phase === "ready") {
        void stopStream().catch((stopError: unknown) => {
          console.warn("[live-stream] Could not stop the stream during cleanup:", stopError);
        });
      }
      sessionActiveRef.current = false;
      endRequestedRef.current = false;
      sessionIdRef.current = null;
      lastMatchedStatusRef.current = null;
    };
  }, [releaseCapture]);

  const actions = useMemo(
    () => ({
      start,
      endGracefully,
      resetSession,
      togglePause,
      toggleMusicMode,
      toggleCaptionMode,
      skipBufferNow,
      openOutputWindow,
      clearError,
    }),
    [
      clearError,
      endGracefully,
      openOutputWindow,
      resetSession,
      skipBufferNow,
      start,
      toggleCaptionMode,
      toggleMusicMode,
      togglePause,
    ],
  );

  return {
    capture,
    phase,
    sessionId,
    status,
    serverStatus: monitor.status,
    captions: monitor.captions,
    activeCaption: monitor.activeCaption,
    statusConnected: monitor.statusConnected,
    captionsConnected: monitor.captionsConnected,
    localError,
    isPaused,
    pausePending,
    musicMode,
    captionMode,
    controlsPending,
    skipPending,
    isResetting,
    canExport,
    isDrainingOutput,
    actions,
  };
}

export type LiveStreamController = ReturnType<typeof useLiveStream>;
