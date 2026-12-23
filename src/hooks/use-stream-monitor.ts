import { useEffect, useMemo, useRef, useState } from "react";
import {
  STREAM_WS_ORIGIN,
  streamCaptionSchema,
  streamStatusSchema,
  type StreamCaption,
  type StreamStatus,
} from "@shared/live-stream";
import { fetchCaptions, getStreamStatus } from "@src/lib/live-stream/api";
import { findActiveCaption, mergeCaptions } from "@src/lib/live-stream/format";

type UseStreamMonitorOptions = {
  enabled: boolean;
  loadHistory?: boolean;
};

function reconnectDelay(attempt: number): number {
  return Math.min(1_000 * 2 ** attempt, 5_000);
}

export function useStreamMonitor({
  enabled,
  loadHistory = true,
}: UseStreamMonitorOptions) {
  const [status, setStatus] = useState<StreamStatus | null>(null);
  const [captions, setCaptions] = useState<StreamCaption[]>([]);
  const [statusConnected, setStatusConnected] = useState(false);
  const [captionsConnected, setCaptionsConnected] = useState(false);
  const activeSessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setStatusConnected(false);
      setStatus(null);
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pollTimer: number | null = null;
    let attempt = 0;
    let socketMessages = 0;

    const refreshSnapshot = () => {
      const messagesBeforeRequest = socketMessages;
      void getStreamStatus()
        .then((snapshot) => {
          // The engine does not broadcast after /stream/stop, so poll as a
          // safety net but never let an older HTTP reply overwrite WS data.
          if (!disposed && messagesBeforeRequest === socketMessages) {
            setStatus(snapshot);
          }
        })
        .catch(() => {
          // The status WebSocket remains the primary source once the engine is reachable.
        });
    };

    const connect = () => {
      if (disposed) {
        return;
      }
      socket = new WebSocket(`${STREAM_WS_ORIGIN}/ws/status`);

      socket.onopen = () => {
        if (disposed) {
          return;
        }
        attempt = 0;
        setStatusConnected(true);
      };

      socket.onmessage = (event: MessageEvent) => {
        if (disposed || typeof event.data !== "string") {
          return;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        const parsed = streamStatusSchema.safeParse(payload);
        if (!parsed.success) {
          return;
        }
        socketMessages += 1;
        setStatus(parsed.data);
      };

      socket.onerror = () => {
        // The close event that follows drives reconnection.
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setStatusConnected(false);
        const delay = reconnectDelay(attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    refreshSnapshot();
    pollTimer = window.setInterval(refreshSnapshot, 1_000);

    return () => {
      disposed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setCaptionsConnected(false);
      setCaptions([]);
      activeSessionRef.current = null;
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) {
        return;
      }
      socket = new WebSocket(`${STREAM_WS_ORIGIN}/ws/captions`);

      socket.onopen = () => {
        if (disposed) {
          return;
        }
        attempt = 0;
        setCaptionsConnected(true);
      };

      socket.onmessage = (event: MessageEvent) => {
        if (disposed || typeof event.data !== "string") {
          return;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        const parsed = streamCaptionSchema.safeParse(payload);
        if (!parsed.success) {
          return;
        }
        setCaptions((current) => mergeCaptions(current, [parsed.data]));
      };

      socket.onerror = () => {
        // The close event that follows drives reconnection.
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setCaptionsConnected(false);
        const delay = reconnectDelay(attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [enabled]);

  const activeSessionId =
    enabled && status?.active ? (status.session_id ?? null) : null;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (activeSessionId === null) {
      // Keep the last transcript visible after a session ends or resets.
      return;
    }
    if (activeSessionRef.current === activeSessionId) {
      return;
    }
    activeSessionRef.current = activeSessionId;
    setCaptions([]);
    if (!loadHistory) {
      return;
    }

    let cancelled = false;
    void fetchCaptions()
      .then((history) => {
        if (cancelled || activeSessionRef.current !== activeSessionId) {
          return;
        }
        setCaptions((current) => mergeCaptions(current, history));
      })
      .catch((historyError: unknown) => {
        console.warn("[live-stream] Could not load caption history:", historyError);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSessionId, enabled, loadHistory]);

  const activeCaption = useMemo(
    () => findActiveCaption(captions, status?.output_clock_ms ?? 0),
    [captions, status?.output_clock_ms],
  );

  return {
    status,
    captions,
    activeCaption,
    statusConnected,
    captionsConnected,
  };
}

export type StreamMonitorController = ReturnType<typeof useStreamMonitor>;
