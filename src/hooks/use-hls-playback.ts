import Hls from "hls.js";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { STREAM_API_ORIGIN, type StreamStatus } from "@shared/live-stream";

type UseHlsPlaybackOptions = {
  mediaRef: RefObject<HTMLVideoElement>;
  sessionId: string | null;
  status: StreamStatus | null;
  enabled: boolean;
};

function absoluteHlsUrl(hlsPath: string): string {
  if (/^https?:\/\//i.test(hlsPath)) {
    return hlsPath;
  }
  return `${STREAM_API_ORIGIN}${hlsPath.startsWith("/") ? "" : "/"}${hlsPath}`;
}

export function useHlsPlayback({
  mediaRef,
  sessionId,
  status,
  enabled,
}: UseHlsPlaybackOptions) {
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isAttached, setIsAttached] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const hlsRef = useRef<Hls | null>(null);
  const attachedSessionRef = useRef<string | null>(null);
  const manifestParsedRef = useRef(false);
  const statusRef = useRef<StreamStatus | null>(status);
  statusRef.current = status;

  const activeSessionId = enabled ? sessionId : null;
  const playbackReady = status?.playback_ready === true;
  const hlsPath = status?.hls_url ?? null;

  const destroyPlayer = useCallback((): void => {
    const hls = hlsRef.current;
    hlsRef.current = null;
    attachedSessionRef.current = null;
    manifestParsedRef.current = false;
    if (hls) {
      hls.destroy();
    }
    const media = mediaRef.current;
    if (media) {
      media.pause();
    }
  }, [mediaRef]);

  const attemptPlay = useCallback((): void => {
    const media = mediaRef.current;
    if (!media) {
      return;
    }
    const playResult = media.play();
    if (!playResult) {
      return;
    }
    void playResult
      .then(() => {
        setAutoplayBlocked(false);
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException)) {
          setPlaybackError("Could not start output playback. Use Retry to try again.");
          return;
        }
        if (error.name === "NotAllowedError") {
          setAutoplayBlocked(true);
          return;
        }
        if (error.name === "AbortError") {
          return;
        }
        setPlaybackError("Could not start output playback. Use Retry to try again.");
      });
  }, [mediaRef]);

  useEffect(() => {
    return () => {
      const hls = hlsRef.current;
      hlsRef.current = null;
      attachedSessionRef.current = null;
      manifestParsedRef.current = false;
      if (hls) {
        hls.destroy();
      }
    };
  }, []);

  useEffect(() => {
    const media = mediaRef.current;

    if (!activeSessionId) {
      if (attachedSessionRef.current !== null || hlsRef.current !== null) {
        destroyPlayer();
      }
      setIsAttached(false);
      setPlaybackError(null);
      setAutoplayBlocked(false);
      return;
    }

    if (attachedSessionRef.current && attachedSessionRef.current !== activeSessionId) {
      destroyPlayer();
      setIsAttached(false);
      setPlaybackError(null);
      setAutoplayBlocked(false);
    }

    if (!enabled || !playbackReady || !hlsPath || !media) {
      return;
    }
    if (attachedSessionRef.current === activeSessionId) {
      return;
    }
    if (!Hls.isSupported()) {
      setPlaybackError("This system cannot play the HLS translated output stream.");
      return;
    }

    const currentClockMs = statusRef.current?.output_clock_ms ?? 0;
    const startPositionSeconds = currentClockMs > 1_500 ? currentClockMs / 1000 : 0;

    const hls = new Hls({
      startPosition: startPositionSeconds,
      maxBufferLength: 60,
    });
    hlsRef.current = hls;
    attachedSessionRef.current = activeSessionId;
    manifestParsedRef.current = false;
    setPlaybackError(null);
    setAutoplayBlocked(false);
    setIsAttached(true);

    let mediaRecoveryAttempted = false;

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hlsRef.current !== hls) {
        return;
      }
      manifestParsedRef.current = true;
      const currentMedia = mediaRef.current;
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
      const latestStatus = statusRef.current;
      if (latestStatus?.paused) {
        return;
      }
      attemptPlay();
    });

    hls.on(Hls.Events.ERROR, (event, data) => {
      void event;
      if (!data.fatal) {
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
        mediaRecoveryAttempted = true;
        try {
          hls.recoverMediaError();
          return;
        } catch (recoveryError) {
          console.warn("[live-stream] HLS media recovery failed:", recoveryError);
        }
      }
      if (hlsRef.current !== hls) {
        return;
      }
      console.error("[live-stream] Fatal HLS error:", data.type, data.details);
      destroyPlayer();
      setIsAttached(false);
      setPlaybackError(
        "The translated output stream could not be played. Check the output window connection and try again.",
      );
    });

    hls.loadSource(absoluteHlsUrl(hlsPath));
    hls.attachMedia(media);
  }, [
    activeSessionId,
    attemptPlay,
    destroyPlayer,
    enabled,
    hlsPath,
    mediaRef,
    playbackReady,
    retryNonce,
  ]);

  const isPaused = status?.paused === true;

  useEffect(() => {
    const media = mediaRef.current;
    if (
      !media ||
      activeSessionId === null ||
      !manifestParsedRef.current ||
      attachedSessionRef.current !== activeSessionId
    ) {
      return;
    }
    if (isPaused) {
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
  }, [activeSessionId, attemptPlay, isPaused, mediaRef]);

  const retry = useCallback((): void => {
    setPlaybackError(null);
    setAutoplayBlocked(false);
    if (
      attachedSessionRef.current !== null &&
      attachedSessionRef.current === activeSessionId &&
      manifestParsedRef.current &&
      !statusRef.current?.paused
    ) {
      attemptPlay();
    }
    setRetryNonce((value) => value + 1);
  }, [activeSessionId, attemptPlay]);

  const resumePlayback = useCallback((): void => {
    setAutoplayBlocked(false);
    attemptPlay();
  }, [attemptPlay]);

  return {
    isAttached,
    playbackError,
    autoplayBlocked,
    retry,
    resumePlayback,
  };
}
