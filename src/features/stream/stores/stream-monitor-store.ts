import { create } from "zustand";
import {
  STREAM_WS_ORIGIN,
  streamCaptionSchema,
  streamStatusSchema,
  type StreamCaption,
  type StreamStatus,
} from "@shared/live-stream";
import { fetchCaptions, getStreamStatus } from "@src/features/stream/lib/api";
import { findActiveCaption, mergeCaptions } from "@src/features/stream/lib/format";

function reconnectDelay(attempt: number): number {
  return Math.min(1_000 * 2 ** attempt, 5_000);
}

type StreamMonitorStoreState = {
  enabled: boolean;
  status: StreamStatus | null;
  captions: StreamCaption[];
  statusConnected: boolean;
  captionsConnected: boolean;
  setEnabled: (enabled: boolean, options?: { loadHistory?: boolean }) => void;
};

export const selectActiveCaption = (state: StreamMonitorStoreState): StreamCaption | null =>
  findActiveCaption(state.captions, state.status?.output_clock_ms ?? 0);

export const useStreamMonitorStore = create<StreamMonitorStoreState>()((set, get) => {
  let stopStatus: (() => void) | null = null;
  let stopCaptions: (() => void) | null = null;
  let activeSessionId: string | null = null;
  let historyToken = 0;
  let loadHistory = true;

  const resetHistory = (): void => {
    historyToken += 1;
    activeSessionId = null;
  };

  const reconcileActiveSession = (): void => {
    const current = get();
    if (!current.enabled) {
      return;
    }
    const nextSessionId =
      current.status?.active === true ? (current.status.session_id ?? null) : null;
    if (nextSessionId === null || activeSessionId === nextSessionId) {
      return;
    }
    activeSessionId = nextSessionId;
    set({ captions: [] });
    if (!loadHistory) {
      return;
    }
    historyToken += 1;
    const token = historyToken;
    void fetchCaptions()
      .then((history) => {
        if (token !== historyToken || activeSessionId !== nextSessionId) {
          return;
        }
        set((state) => ({ captions: mergeCaptions(state.captions, history) }));
      })
      .catch((historyError: unknown) => {
        console.warn("[live-stream] Could not load caption history:", historyError);
      });
  };

  const applyStatus = (status: StreamStatus | null): void => {
    set({ status });
    reconcileActiveSession();
  };

  const startStatusFeed = (): void => {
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
          if (!disposed && messagesBeforeRequest === socketMessages) {
            applyStatus(snapshot);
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
        set({ statusConnected: true });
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
        applyStatus(parsed.data);
      };

      socket.onerror = () => {
        // The close event that follows drives reconnection.
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        set({ statusConnected: false });
        const delay = reconnectDelay(attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    refreshSnapshot();
    pollTimer = window.setInterval(refreshSnapshot, 1_000);

    stopStatus = () => {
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
  };

  const startCaptionsFeed = (): void => {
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
        set({ captionsConnected: true });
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
        set((state) => ({ captions: mergeCaptions(state.captions, [parsed.data]) }));
      };

      socket.onerror = () => {
        // The close event that follows drives reconnection.
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        set({ captionsConnected: false });
        const delay = reconnectDelay(attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    stopCaptions = () => {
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
  };

  const stopFeeds = (): void => {
    stopStatus?.();
    stopCaptions?.();
    stopStatus = null;
    stopCaptions = null;
  };

  return {
    enabled: false,
    status: null,
    captions: [],
    statusConnected: false,
    captionsConnected: false,

    setEnabled: (enabled, options) => {
      const nextLoadHistory = options?.loadHistory ?? loadHistory;
      const current = get();
      if (enabled) {
        if (current.enabled && nextLoadHistory === loadHistory) {
          return;
        }
        if (current.enabled) {
          stopFeeds();
          resetHistory();
        }
        loadHistory = nextLoadHistory;
        set({
          enabled: true,
          status: null,
          captions: [],
          statusConnected: false,
          captionsConnected: false,
        });
        startStatusFeed();
        startCaptionsFeed();
        reconcileActiveSession();
        return;
      }
      loadHistory = nextLoadHistory;
      stopFeeds();
      resetHistory();
      set({
        enabled: false,
        status: null,
        captions: [],
        statusConnected: false,
        captionsConnected: false,
      });
    },
  };
});
