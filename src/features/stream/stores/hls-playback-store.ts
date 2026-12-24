import Hls from "hls.js";
import { create } from "zustand";
import { STREAM_API_ORIGIN, type StreamStatus } from "@shared/live-stream";

export type HlsPlaybackOptions = {
  media: HTMLVideoElement | null;
  sessionId: string | null;
  status: StreamStatus | null;
  enabled: boolean;
};

type HlsPlaybackStoreState = {
  isAttached: boolean;
  playbackError: string | null;
  autoplayBlocked: boolean;
  sync: (options: HlsPlaybackOptions) => void;
  dispose: () => void;
  retry: () => void;
  resumePlayback: () => void;
};

function absoluteHlsUrl(hlsPath: string): string {
  if (/^https?:\/\//i.test(hlsPath)) {
    return hlsPath;
  }
  return `${STREAM_API_ORIGIN}${hlsPath.startsWith("/") ? "" : "/"}${hlsPath}`;
}

export const useHlsPlaybackStore = create<HlsPlaybackStoreState>()((set) => {
  let active = false;
  let hls: Hls | null = null;
  let attachedSession: string | null = null;
  let manifestParsed = false;
  let options: HlsPlaybackOptions | null = null;
  let lastMedia: HTMLVideoElement | null = null;
  let lastAttachKey = "";
  let lastPauseKey = "";
  let playAttempt = 0;

  const attemptPlay = (): void => {
    const media = options?.media ?? null;
    if (!media) {
      return;
    }
    const attemptId = ++playAttempt;
    const playResult = media.play();
    if (!playResult) {
      return;
    }
    void playResult
      .then(() => {
        if (active && attemptId === playAttempt) {
          set({ autoplayBlocked: false });
        }
      })
      .catch((error: unknown) => {
        if (!active || attemptId !== playAttempt) {
          return;
        }
        if (!(error instanceof DOMException)) {
          set({ playbackError: "Could not start output playback. Use Retry to try again." });
          return;
        }
        if (error.name === "NotAllowedError") {
          set({ autoplayBlocked: true });
          return;
        }
        if (error.name === "AbortError") {
          return;
        }
        set({ playbackError: "Could not start output playback. Use Retry to try again." });
      });
  };

  const destroyPlayer = (): void => {
    const player = hls;
    hls = null;
    attachedSession = null;
    manifestParsed = false;
    if (player) {
      player.destroy();
    }
    const media = options?.media ?? null;
    if (media) {
      media.pause();
    }
  };

  const runAttach = (): void => {
    if (!options) {
      return;
    }
    const media = options.media;
    const activeSessionId = options.enabled ? options.sessionId : null;
    const playbackReady = options.status?.playback_ready === true;
    const hlsPath = options.status?.hls_url ?? null;

    if (!activeSessionId) {
      if (attachedSession !== null || hls !== null) {
        destroyPlayer();
      }
      set({ isAttached: false, playbackError: null, autoplayBlocked: false });
      return;
    }

    if (attachedSession && attachedSession !== activeSessionId) {
      destroyPlayer();
      set({ isAttached: false, playbackError: null, autoplayBlocked: false });
    }

    if (!options.enabled || !playbackReady || !hlsPath || !media) {
      return;
    }
    if (attachedSession === activeSessionId) {
      return;
    }
    if (!Hls.isSupported()) {
      set({ playbackError: "This system cannot play the HLS translated output stream." });
      return;
    }

    const currentClockMs = options.status?.output_clock_ms ?? 0;
    const startPositionSeconds = currentClockMs > 1_500 ? currentClockMs / 1000 : 0;

    const player = new Hls({
      startPosition: startPositionSeconds,
      maxBufferLength: 60,
    });
    hls = player;
    attachedSession = activeSessionId;
    manifestParsed = false;
    set({ playbackError: null, autoplayBlocked: false, isAttached: true });

    let mediaRecoveryAttempted = false;

    player.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== player) {
        return;
      }
      manifestParsed = true;
      const currentMedia = options?.media ?? null;
      if (!currentMedia) {
        return;
      }
      if (startPositionSeconds > 0) {
        try {
          currentMedia.currentTime = startPositionSeconds;
        } catch (seekError) {
          console.warn("[live-stream] Could not seek to the current output position:", seekError);
        }
      } else {
        currentMedia.currentTime = 0;
      }
      if (options?.status?.paused) {
        return;
      }
      attemptPlay();
    });

    player.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) {
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
        mediaRecoveryAttempted = true;
        try {
          player.recoverMediaError();
          return;
        } catch (recoveryError) {
          console.warn("[live-stream] HLS media recovery failed:", recoveryError);
        }
      }
      if (hls !== player) {
        return;
      }
      console.error("[live-stream] Fatal HLS error:", data.type, data.details);
      destroyPlayer();
      set({
        isAttached: false,
        playbackError:
          "The translated output stream could not be played. Check the output window connection and try again.",
      });
    });

    player.loadSource(absoluteHlsUrl(hlsPath));
    player.attachMedia(media);
  };

  const runPauseSync = (): void => {
    if (!options) {
      return;
    }
    const media = options.media;
    const activeSessionId = options.enabled ? options.sessionId : null;
    if (
      !media ||
      activeSessionId === null ||
      !manifestParsed ||
      attachedSession !== activeSessionId
    ) {
      return;
    }
    if (options.status?.paused === true) {
      if (!media.paused) {
        media.pause();
      }
      return;
    }
    if (media.ended) {
      return;
    }
    if (media.paused) {
      attemptPlay();
    }
  };

  return {
    isAttached: false,
    playbackError: null,
    autoplayBlocked: false,

    sync: (nextOptions) => {
      active = true;
      options = nextOptions;
      const media = nextOptions.media;
      const mediaChanged = lastMedia !== media;
      lastMedia = media;

      const activeSessionId = nextOptions.enabled ? nextOptions.sessionId : null;
      const playbackReady = nextOptions.status?.playback_ready === true;
      const hlsPath = nextOptions.status?.hls_url ?? null;
      const attachKey = `${nextOptions.enabled}|${activeSessionId ?? ""}|${playbackReady}|${hlsPath ?? ""}`;
      const pauseKey = `${activeSessionId ?? ""}|${nextOptions.status?.paused === true}`;

      if (attachKey !== lastAttachKey || mediaChanged) {
        lastAttachKey = attachKey;
        runAttach();
      }
      if (pauseKey !== lastPauseKey || mediaChanged) {
        lastPauseKey = pauseKey;
        runPauseSync();
      }
    },

    dispose: () => {
      active = false;
      playAttempt += 1;
      const player = hls;
      hls = null;
      attachedSession = null;
      manifestParsed = false;
      if (player) {
        player.destroy();
      }
      options = null;
      lastMedia = null;
      lastAttachKey = "";
      lastPauseKey = "";
      set({ isAttached: false, playbackError: null, autoplayBlocked: false });
    },

    retry: () => {
      set({ playbackError: null, autoplayBlocked: false });
      if (!options) {
        return;
      }
      const activeSessionId = options.enabled ? options.sessionId : null;
      if (
        attachedSession !== null &&
        attachedSession === activeSessionId &&
        manifestParsed &&
        !options.status?.paused
      ) {
        attemptPlay();
      }
      runAttach();
    },

    resumePlayback: () => {
      set({ autoplayBlocked: false });
      attemptPlay();
    },
  };
});
