import { create } from "zustand";
import {
  MAX_BUFFER_SECONDS,
  MIN_BUFFER_SECONDS,
  type StreamEngineState,
  type StreamInputMode,
  type StreamOutputMode,
  type StreamStatus,
  type SttSource,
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
} from "@src/features/stream/lib/api";
import { AssemblyAiSession } from "@src/features/stream/lib/assembly-ai-session";
import { isInputStreamStillDraining } from "@src/features/stream/lib/format";
import { IngestSession, selectRecorderMimeType } from "@src/features/stream/lib/ingest-session";
import { useMediaCaptureStore } from "./media-capture-store";
import { useStreamEngineStore } from "./stream-engine-store";
import { useStreamMonitorStore } from "./stream-monitor-store";
import { useSttSettingsStore } from "./stt-settings-store";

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

function buildCompletedStatus(completed: StreamStatus, lastActive: StreamStatus): StreamStatus {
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
    utterances_detected: Math.max(completed.utterances_detected, lastActive.utterances_detected),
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

type LiveStreamStoreState = {
  startPending: boolean;
  sessionActive: boolean;
  endRequested: boolean;
  sessionId: string | null;
  localError: string | null;
  pausePending: boolean;
  pauseOptimistic: boolean | null;
  controlsPending: ControlKind | null;
  musicDesired: boolean;
  captionDesired: boolean;
  musicOptimistic: boolean | null;
  captionOptimistic: boolean | null;
  skipPending: boolean;
  isResetting: boolean;
  completedStatus: StreamStatus | null;
  serverStatus: StreamStatus | null;
  init: () => void;
  dispose: () => void;
  start: (options: StartStreamOptions) => Promise<boolean>;
  endGracefully: () => Promise<void>;
  resetSession: () => Promise<boolean>;
  togglePause: (nextPaused: boolean) => Promise<void>;
  toggleMusicMode: (nextEnabled: boolean) => Promise<void>;
  toggleCaptionMode: (nextEnabled: boolean) => Promise<void>;
  skipBufferNow: () => Promise<void>;
  openOutputWindow: () => Promise<boolean>;
  clearError: () => void;
};

function selectMatchedStatus(state: LiveStreamStoreState): StreamStatus | null {
  return state.sessionId &&
    state.serverStatus &&
    state.serverStatus.session_id === state.sessionId
    ? state.serverStatus
    : null;
}

export function selectLiveStatus(state: LiveStreamStoreState): StreamStatus | null {
  return state.completedStatus ?? selectMatchedStatus(state);
}

export function selectSessionPhase(state: LiveStreamStoreState): SessionPhase {
  if (state.startPending) {
    return "starting";
  }
  if (state.sessionActive) {
    if (state.completedStatus) {
      return "ended";
    }
    if (state.endRequested) {
      return "ending";
    }
    return "live";
  }
  return "idle";
}

export function selectIsPaused(state: LiveStreamStoreState): boolean {
  return state.pauseOptimistic ?? selectLiveStatus(state)?.paused ?? false;
}

export function selectMusicMode(state: LiveStreamStoreState): boolean {
  const serverMode = selectLiveStatus(state)?.music_mode;
  return state.musicOptimistic ?? (typeof serverMode === "boolean" ? serverMode : state.musicDesired);
}

export function selectCaptionMode(state: LiveStreamStoreState): boolean {
  const serverMode = selectLiveStatus(state)?.caption_mode;
  return (
    state.captionOptimistic ??
    (typeof serverMode === "boolean" ? serverMode : state.captionDesired)
  );
}

export function selectIsDrainingOutput(state: LiveStreamStoreState): boolean {
  return isInputStreamStillDraining(selectLiveStatus(state));
}

export function selectCanExport(state: LiveStreamStoreState): boolean {
  const status = selectLiveStatus(state);
  return (
    selectSessionPhase(state) === "ended" &&
    status?.export_ready === true &&
    status.hls_finished === true &&
    !isInputStreamStillDraining(status)
  );
}

export const useLiveStreamStore = create<LiveStreamStoreState>()((set, get) => {
  let mounted = false;
  let startPending = false;
  let sessionActive = false;
  let endRequested = false;
  let sessionId: string | null = null;
  let hasSeenActive = false;
  let lastMatchedStatus: StreamStatus | null = null;
  let staleMonitorStatus: StreamStatus | null = null;
  let ingest: IngestSession | null = null;
  let externalStt: AssemblyAiSession | null = null;
  let startAttempt = 0;
  let pauseDesired = false;
  let unsubscribeStore: (() => void) | null = null;
  let unsubscribeMonitor: (() => void) | null = null;
  let unsubscribeEngine: (() => void) | null = null;
  let previousMonitorStatus: StreamStatus | null = null;
  let lastProcessedState: LiveStreamStoreState | null = null;
  let pendingMountEffects = false;
  let reactionScheduled = false;
  let reactionGeneration = 0;

  const clearLocalSession = (): void => {
    startAttempt += 1;
    const currentIngest = ingest;
    ingest = null;
    currentIngest?.abort();
    const currentExternalStt = externalStt;
    externalStt = null;
    currentExternalStt?.abort();
    useMediaCaptureStore.getState().release();
    sessionActive = false;
    endRequested = false;
    hasSeenActive = false;
    sessionId = null;
    lastMatchedStatus = null;
    pauseDesired = false;
    set({
      sessionActive: false,
      endRequested: false,
      sessionId: null,
      completedStatus: null,
      pauseOptimistic: null,
      musicOptimistic: null,
      captionOptimistic: null,
      pausePending: false,
      controlsPending: null,
      skipPending: false,
    });
  };

  const failActiveSession = async (
    message: string,
    expectedSessionId?: string,
  ): Promise<void> => {
    if (expectedSessionId && sessionId !== expectedSessionId) {
      return;
    }
    startAttempt += 1;
    const currentIngest = ingest;
    ingest = null;
    currentIngest?.abort();
    useMediaCaptureStore.getState().release();
    sessionActive = false;
    endRequested = false;
    hasSeenActive = false;
    sessionId = null;
    lastMatchedStatus = null;
    pauseDesired = false;
    const patch: Partial<LiveStreamStoreState> = {
      sessionActive: false,
      endRequested: false,
      completedStatus: null,
      sessionId: null,
      pauseOptimistic: null,
      musicOptimistic: null,
      captionOptimistic: null,
      pausePending: false,
      controlsPending: null,
      skipPending: false,
    };
    if (mounted) {
      patch.localError = message;
    }
    set(patch);
    if (useStreamEngineStore.getState().engine?.phase === "ready") {
      try {
        await stopStream();
      } catch (stopError) {
        console.warn("[live-stream] Could not reset the engine after a stream failure:", stopError);
      }
    }
  };

  const handleEnginePhaseChange = (phase: StreamEngineState["phase"] | undefined): void => {
    if (!phase || phase === "ready") {
      return;
    }
    if (!sessionActive && !startPending) {
      return;
    }
    void failActiveSession("The streaming engine stopped unexpectedly.");
  };

  const processReactions = (): void => {
    const state = get();
    const prev = lastProcessedState ?? state;
    lastProcessedState = state;
    const force = pendingMountEffects;
    pendingMountEffects = false;

    const matched = selectMatchedStatus(state);
    if (matched?.active) {
      lastMatchedStatus = matched;
    }

    const status = selectLiveStatus(state);
    const prevStatus = selectLiveStatus(prev);
    const serverMusicMode = status?.music_mode;
    const prevServerMusicMode = prevStatus?.music_mode;
    const serverCaptionMode = status?.caption_mode;
    const prevServerCaptionMode = prevStatus?.caption_mode;
    const serverPaused = status?.paused;
    const prevServerPaused = prevStatus?.paused;
    const patch: Partial<LiveStreamStoreState> = {};

    if (
      (force ||
        state.musicOptimistic !== prev.musicOptimistic ||
        serverMusicMode !== prevServerMusicMode) &&
      state.musicOptimistic !== null &&
      serverMusicMode === state.musicOptimistic
    ) {
      patch.musicOptimistic = null;
    }
    if (
      (force ||
        state.captionOptimistic !== prev.captionOptimistic ||
        serverCaptionMode !== prevServerCaptionMode) &&
      state.captionOptimistic !== null &&
      serverCaptionMode === state.captionOptimistic
    ) {
      patch.captionOptimistic = null;
    }
    if ((force || serverMusicMode !== prevServerMusicMode) && typeof serverMusicMode === "boolean") {
      if (state.musicDesired !== serverMusicMode) {
        patch.musicDesired = serverMusicMode;
      }
    }
    if (
      (force || serverCaptionMode !== prevServerCaptionMode) &&
      typeof serverCaptionMode === "boolean"
    ) {
      if (state.captionDesired !== serverCaptionMode) {
        patch.captionDesired = serverCaptionMode;
      }
    }
    if (
      (force ||
        state.pauseOptimistic !== prev.pauseOptimistic ||
        serverPaused !== prevServerPaused) &&
      state.pauseOptimistic !== null &&
      serverPaused === state.pauseOptimistic
    ) {
      patch.pauseOptimistic = null;
    }
    if (
      (force ||
        state.pauseOptimistic !== prev.pauseOptimistic ||
        serverPaused !== prevServerPaused) &&
      state.pauseOptimistic === null &&
      typeof serverPaused === "boolean"
    ) {
      pauseDesired = serverPaused;
    }
    if (Object.keys(patch).length > 0) {
      set(patch);
    }

    const monitorActive = state.serverStatus?.active ?? null;
    const prevMonitorActive = prev.serverStatus?.active ?? null;
    const monitorSessionId = state.serverStatus?.session_id ?? null;
    const prevMonitorSessionId = prev.serverStatus?.session_id ?? null;
    if (force || monitorActive !== prevMonitorActive || monitorSessionId !== prevMonitorSessionId) {
      if (sessionActive && !endRequested) {
        if (
          monitorActive === true &&
          monitorSessionId !== null &&
          monitorSessionId === sessionId
        ) {
          hasSeenActive = true;
        } else if (monitorActive === false && hasSeenActive) {
          void failActiveSession("The engine stopped the stream unexpectedly.");
        }
      }
    }

    if (force || state.completedStatus !== prev.completedStatus || state.serverStatus !== prev.serverStatus) {
      if (sessionActive && state.completedStatus === null) {
        const current = state.serverStatus;
        const currentSessionId = sessionId;
        if (current && currentSessionId) {
          if (current.active === true) {
            if (
              current.session_id === currentSessionId &&
              endRequested &&
              current.hls_finished === true &&
              current.export_ready === true &&
              !isInputStreamStillDraining(current)
            ) {
              set({ completedStatus: buildCompletedStatus(current, current) });
            }
          } else if (
            endRequested &&
            current !== staleMonitorStatus &&
            lastMatchedStatus &&
            lastMatchedStatus.session_id === currentSessionId
          ) {
            set({ completedStatus: buildCompletedStatus(current, lastMatchedStatus) });
          }
        }
      }
    }
  };

  const scheduleReactions = (): void => {
    if (reactionScheduled || !mounted) {
      return;
    }
    reactionScheduled = true;
    const generation = reactionGeneration;
    queueMicrotask(() => {
      if (generation !== reactionGeneration) {
        return;
      }
      reactionScheduled = false;
      if (!mounted) {
        return;
      }
      processReactions();
    });
  };

  return {
    startPending: false,
    sessionActive: false,
    endRequested: false,
    sessionId: null,
    localError: null,
    pausePending: false,
    pauseOptimistic: null,
    controlsPending: null,
    musicDesired: false,
    captionDesired: true,
    musicOptimistic: null,
    captionOptimistic: null,
    skipPending: false,
    isResetting: false,
    completedStatus: null,
    serverStatus: null,

    init: () => {
      if (mounted) {
        return;
      }
      mounted = true;
      reactionGeneration += 1;
      reactionScheduled = false;
      pendingMountEffects = true;
      lastProcessedState = get();
      const matched = selectMatchedStatus(get());
      if (matched?.active) {
        lastMatchedStatus = matched;
      }

      unsubscribeStore = useLiveStreamStore.subscribe((state) => {
        const nextMatched = selectMatchedStatus(state);
        if (nextMatched?.active) {
          lastMatchedStatus = nextMatched;
        }
        scheduleReactions();
      });

      previousMonitorStatus = useStreamMonitorStore.getState().status;
      unsubscribeMonitor = useStreamMonitorStore.subscribe((monitorState) => {
        if (monitorState.status === previousMonitorStatus) {
          return;
        }
        previousMonitorStatus = monitorState.status;
        set({ serverStatus: monitorState.status });
      });
      if (get().serverStatus !== previousMonitorStatus) {
        set({ serverStatus: previousMonitorStatus });
      }

      let previousEnginePhase = useStreamEngineStore.getState().engine?.phase;
      unsubscribeEngine = useStreamEngineStore.subscribe((engineState) => {
        const phase = engineState.engine?.phase;
        if (phase === previousEnginePhase) {
          return;
        }
        previousEnginePhase = phase;
        handleEnginePhaseChange(phase);
      });
      handleEnginePhaseChange(previousEnginePhase);
      scheduleReactions();
    },

    dispose: () => {
      mounted = false;
      reactionGeneration += 1;
      reactionScheduled = false;
      pendingMountEffects = false;
      lastProcessedState = null;
      unsubscribeStore?.();
      unsubscribeMonitor?.();
      unsubscribeEngine?.();
      unsubscribeStore = null;
      unsubscribeMonitor = null;
      unsubscribeEngine = null;

      startAttempt += 1;
      const currentIngest = ingest;
      ingest = null;
      currentIngest?.abort();
      const currentExternalStt = externalStt;
      externalStt = null;
      currentExternalStt?.abort();
      useMediaCaptureStore.getState().release();
      if (
        sessionActive &&
        useStreamEngineStore.getState().engine?.phase === "ready"
      ) {
        void stopStream().catch((stopError: unknown) => {
          console.warn("[live-stream] Could not stop the stream during cleanup:", stopError);
        });
      }
      startPending = false;
      sessionActive = false;
      endRequested = false;
      sessionId = null;
      hasSeenActive = false;
      lastMatchedStatus = null;
      staleMonitorStatus = null;
      pauseDesired = false;
      set({
        startPending: false,
        sessionActive: false,
        endRequested: false,
        sessionId: null,
        localError: null,
        pausePending: false,
        pauseOptimistic: null,
        controlsPending: null,
        musicDesired: false,
        captionDesired: true,
        musicOptimistic: null,
        captionOptimistic: null,
        skipPending: false,
        isResetting: false,
        completedStatus: null,
        serverStatus: null,
      });
    },

    start: async (options) => {
      if (startPending || sessionActive) {
        return false;
      }
      const currentEngine = useStreamEngineStore.getState().engine;
      if (!currentEngine || currentEngine.phase !== "ready" || !currentEngine.readyToStream) {
        set({
          localError:
            "The streaming engines are not ready yet. Wait for them to finish starting, then try again.",
        });
        return false;
      }

      const sttSource: SttSource = useSttSettingsStore.getState().sttSource;
      const assemblyAiToken = useSttSettingsStore.getState().assemblyAiToken.trim();
      if (currentEngine.sttSource !== sttSource) {
        set({
          localError:
            "The engine pipeline is running in a different STT mode. Wait for it to switch modes and try again.",
        });
        return false;
      }
      if (sttSource === "external" && !assemblyAiToken) {
        set({
          localError: "Enter an AssemblyAI API key or token in the STT panel before starting.",
        });
        return false;
      }

      const bufferSeconds = Math.round(options.bufferSeconds);
      if (
        !Number.isFinite(bufferSeconds) ||
        bufferSeconds < MIN_BUFFER_SECONDS ||
        bufferSeconds > MAX_BUFFER_SECONDS
      ) {
        set({
          localError: `Buffer duration must be between ${MIN_BUFFER_SECONDS} and ${MAX_BUFFER_SECONDS} seconds.`,
        });
        return false;
      }

      const inputMode = options.inputMode;
      const outputMode: StreamOutputMode = inputMode === "audio" ? "audio" : options.outputMode;
      const mimeType = selectRecorderMimeType(inputMode);
      if (!mimeType) {
        set({
          localError:
            "This system cannot record WebM audio/video, which is required by the streaming engine.",
        });
        return false;
      }

      const musicDesiredAtStart = get().musicDesired;
      const captionDesiredAtStart = get().captionDesired;
      const attempt = ++startAttempt;
      staleMonitorStatus = useStreamMonitorStore.getState().status;
      startPending = true;
      lastMatchedStatus = null;
      set({
        startPending: true,
        localError: null,
        completedStatus: null,
        pauseOptimistic: null,
        musicOptimistic: null,
        captionOptimistic: null,
      });
      let serverStarted = false;

      try {
        const mediaStream = await useMediaCaptureStore.getState().prepareForStream(inputMode);
        if (startAttempt !== attempt) {
          useMediaCaptureStore.getState().release();
          return false;
        }

        await updateStreamConfig({
          stt_source: sttSource,
          buffer_seconds: bufferSeconds,
          input_mode: inputMode,
          output_mode: outputMode,
          music_mode: musicDesiredAtStart,
          caption_mode: captionDesiredAtStart,
        });
        if (startAttempt !== attempt) {
          useMediaCaptureStore.getState().release();
          return false;
        }

        const started = await startStream({
          stt_source: sttSource,
          source_type: "live",
          input_mode: inputMode,
          output_mode: outputMode,
          buffer_seconds: bufferSeconds,
        });
        if (startAttempt !== attempt) {
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not stop a superseded session:", stopError);
          }
          useMediaCaptureStore.getState().release();
          return false;
        }
        serverStarted = true;

        const newSessionId = started.session_id;
        if (!newSessionId) {
          throw new Error("The engine started the stream but did not return a session id.");
        }
        sessionId = newSessionId;
        lastMatchedStatus = started.active === true ? started : null;
        hasSeenActive = false;
        set({ sessionId: newSessionId });

        const activeIngest = new IngestSession(mediaStream, mimeType, (message) => {
          if (sessionId === newSessionId) {
            void failActiveSession(message, newSessionId);
          }
        });
        ingest = activeIngest;

        if (sttSource === "external") {
          const activeExternalStt = new AssemblyAiSession(
            mediaStream,
            assemblyAiToken,
            (message) => {
              if (sessionId === newSessionId) {
                void failActiveSession(message, newSessionId);
              }
            },
          );
          externalStt = activeExternalStt;
          await Promise.all([activeIngest.start(), activeExternalStt.start()]);
        } else {
          await activeIngest.start();
        }

        if (startAttempt !== attempt || sessionId !== newSessionId) {
          activeIngest.abort();
          if (ingest === activeIngest) {
            ingest = null;
          }
          const staleExternalStt = externalStt;
          externalStt = null;
          staleExternalStt?.abort();
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not stop a superseded session:", stopError);
          }
          useMediaCaptureStore.getState().release();
          return false;
        }

        endRequested = false;
        pauseDesired = started.paused === true;
        sessionActive = true;
        set({ endRequested: false, sessionActive: true });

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
        const failedIngest = ingest;
        ingest = null;
        failedIngest?.abort();
        const failedExternalStt = externalStt;
        externalStt = null;
        failedExternalStt?.abort();
        if (serverStarted) {
          try {
            await stopStream();
          } catch (stopError) {
            console.warn("[live-stream] Could not reset the engine after a start failure:", stopError);
          }
        }
        useMediaCaptureStore.getState().release();
        if (mounted && startAttempt === attempt) {
          sessionActive = false;
          endRequested = false;
          sessionId = null;
          lastMatchedStatus = null;
          hasSeenActive = false;
          pauseDesired = false;
          set({
            sessionActive: false,
            endRequested: false,
            sessionId: null,
            localError: messageFromError(error, "Could not start the live stream."),
          });
        }
        return false;
      } finally {
        startPending = false;
        if (mounted) {
          set({ startPending: false });
        }
      }
    },

    endGracefully: async () => {
      if (!sessionActive || endRequested || startPending) {
        return;
      }
      endRequested = true;
      set({
        endRequested: true,
        localError: null,
        pauseOptimistic: null,
        pausePending: false,
        controlsPending: null,
      });

      const activeIngest = ingest;
      const activeExternalStt = externalStt;
      try {
        await Promise.all([
          activeIngest ? activeIngest.finish() : Promise.resolve(),
          activeExternalStt ? activeExternalStt.finish() : Promise.resolve(),
        ]);
      } catch (finishError) {
        console.warn("[live-stream] Could not finish the ingest sockets cleanly:", finishError);
        activeIngest?.abort();
        activeExternalStt?.abort();
      }
      if (ingest === activeIngest) {
        ingest = null;
      }
      if (externalStt === activeExternalStt) {
        externalStt = null;
      }
      if (!sessionActive || !endRequested) {
        return;
      }

      useMediaCaptureStore.getState().release();
      if (selectLiveStatus(get())?.paused === true || pauseDesired) {
        try {
          await setStreamPaused(false);
          pauseDesired = false;
        } catch (resumeError) {
          console.warn(
            "[live-stream] Could not resume the paused engine clocks before ending:",
            resumeError,
          );
        }
      }
      try {
        await endStream();
      } catch (endError) {
        if (mounted) {
          set({
            localError: messageFromError(
              endError,
              "The input stopped, but the engine could not finalize the stream. Use Stop now to reset the session.",
            ),
          });
        }
      }
    },

    resetSession: async () => {
      if (get().isResetting) {
        return false;
      }
      const hadSession =
        sessionActive || sessionId !== null || ingest !== null || startPending;
      set({ localError: null });
      if (!hadSession) {
        clearLocalSession();
        return true;
      }
      set({ isResetting: true });
      clearLocalSession();
      try {
        await stopStream();
        return true;
      } catch (resetError) {
        if (mounted) {
          set({
            localError: messageFromError(
              resetError,
              "Could not reset the streaming session. Make sure the engine is still running and try again.",
            ),
          });
        }
        return false;
      } finally {
        if (mounted) {
          set({ isResetting: false });
        }
      }
    },

    togglePause: async (nextPaused) => {
      if (get().pausePending || !sessionActive || endRequested) {
        return;
      }
      const activeIngest = ingest;
      const activeExternalStt = externalStt;
      if (!activeIngest) {
        return;
      }
      set({ pausePending: true, localError: null, pauseOptimistic: nextPaused });
      if (nextPaused) {
        activeIngest.pause();
        activeExternalStt?.pause();
      } else {
        activeIngest.resume();
        activeExternalStt?.resume();
      }
      try {
        await setStreamPaused(nextPaused);
        pauseDesired = nextPaused;
      } catch (pauseError) {
        if (nextPaused) {
          activeIngest.resume();
          activeExternalStt?.resume();
        } else {
          activeIngest.pause();
          activeExternalStt?.pause();
        }
        if (mounted) {
          set({
            pauseOptimistic: null,
            localError: messageFromError(
              pauseError,
              nextPaused ? "Could not pause the stream." : "Could not resume the stream.",
            ),
          });
        }
      } finally {
        if (mounted) {
          set({ pausePending: false });
        }
      }
    },

    toggleMusicMode: async (nextEnabled) => {
      if (get().controlsPending !== null) {
        return;
      }
      if (!sessionActive || endRequested) {
        set({ musicDesired: nextEnabled, musicOptimistic: null });
        return;
      }
      set({ controlsPending: "music", musicOptimistic: nextEnabled, localError: null });
      try {
        const confirmed = await requestMusicMode(nextEnabled);
        set({ musicDesired: confirmed, musicOptimistic: confirmed });
      } catch (musicError) {
        if (mounted) {
          set({
            musicOptimistic: null,
            localError: messageFromError(musicError, "Could not change Music Mode."),
          });
        }
      } finally {
        if (mounted) {
          set({ controlsPending: null });
        }
      }
    },

    toggleCaptionMode: async (nextEnabled) => {
      if (get().controlsPending !== null) {
        return;
      }
      if (!sessionActive || endRequested) {
        set({ captionDesired: nextEnabled, captionOptimistic: null });
        return;
      }
      set({ controlsPending: "caption", captionOptimistic: nextEnabled, localError: null });
      try {
        const confirmed = await requestCaptionMode(nextEnabled);
        set({ captionDesired: confirmed, captionOptimistic: confirmed });
      } catch (captionError) {
        if (mounted) {
          set({
            captionOptimistic: null,
            localError: messageFromError(captionError, "Could not change Caption Mode."),
          });
        }
      } finally {
        if (mounted) {
          set({ controlsPending: null });
        }
      }
    },

    skipBufferNow: async () => {
      if (get().skipPending) {
        return;
      }
      set({ skipPending: true, localError: null });
      try {
        await skipBuffer();
      } catch (skipError) {
        if (mounted) {
          set({ localError: messageFromError(skipError, "Could not skip the buffer.") });
        }
      } finally {
        if (mounted) {
          set({ skipPending: false });
        }
      }
    },

    openOutputWindow: async () => {
      const bridge = window.lcaudio?.stream;
      if (!bridge) {
        set({
          localError: "The live-stream bridge is unavailable. Restart the application and try again.",
        });
        return false;
      }
      try {
        const result = await bridge.openOutputWindow();
        if (!result.ok) {
          set({ localError: result.error.message });
          return false;
        }
        return true;
      } catch (windowError) {
        console.error("[live-stream] Output window IPC failed:", windowError);
        set({ localError: "Could not open the output window." });
        return false;
      }
    },

    clearError: () => {
      set({ localError: null });
    },
  };
});
