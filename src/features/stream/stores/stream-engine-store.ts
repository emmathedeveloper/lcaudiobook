import { create } from "zustand";
import type { StreamEngineState, SttSource } from "@shared/live-stream";

type StreamEngineStoreState = {
  engine: StreamEngineState | null;
  actionError: string | null;
  isRequesting: boolean;
  connect: () => void;
  disconnect: () => void;
  startEngine: (sttSource?: SttSource) => Promise<boolean>;
  stopEngine: () => Promise<boolean>;
  clearActionError: () => void;
};

function getBridge() {
  return window.lcaudio?.stream;
}

export const useStreamEngineStore = create<StreamEngineStoreState>()((set, get) => {
  let connectionId = 0;
  let unsubscribeEngineState: (() => void) | null = null;

  return {
    engine: null,
    actionError: null,
    isRequesting: false,

    connect: () => {
      const bridge = getBridge();
      if (!bridge) {
        set({
          actionError:
            "The live-stream bridge is unavailable. Restart the application and try again.",
        });
        return;
      }

      connectionId += 1;
      const currentConnection = connectionId;
      unsubscribeEngineState?.();
      unsubscribeEngineState = bridge.onEngineStateChanged((state) => {
        if (currentConnection === connectionId) {
          set({ engine: state });
        }
      });

      void bridge
        .getEngineState()
        .then((result) => {
          if (currentConnection !== connectionId) {
            return;
          }
          if (!result.ok) {
            set({ actionError: result.error.message });
            return;
          }
          set({ engine: result.data });
          if (result.data.phase === "stopped") {
            void get().startEngine();
          }
        })
        .catch((error: unknown) => {
          console.error("[live-stream] Engine state IPC failed:", error);
          if (currentConnection === connectionId) {
            set({
              actionError: "Could not read the engine status. Restart the application and try again.",
            });
          }
        });
    },

    disconnect: () => {
      connectionId += 1;
      unsubscribeEngineState?.();
      unsubscribeEngineState = null;
    },

    startEngine: async (sttSource) => {
      const bridge = getBridge();
      if (!bridge) {
        set({
          actionError:
            "The live-stream bridge is unavailable. Restart the application and try again.",
        });
        return false;
      }
      set({ isRequesting: true, actionError: null });
      try {
        const result = await bridge.startEngine(sttSource);
        if (result.ok) {
          set({ engine: result.data });
          return true;
        }
        set({ actionError: result.error.message });
        return false;
      } catch (error) {
        console.error("[live-stream] Engine start IPC failed:", error);
        set({ actionError: "Could not start the streaming engines. Please try again." });
        return false;
      } finally {
        set({ isRequesting: false });
      }
    },

    stopEngine: async () => {
      const bridge = getBridge();
      if (!bridge) {
        set({
          actionError:
            "The live-stream bridge is unavailable. Restart the application and try again.",
        });
        return false;
      }
      set({ isRequesting: true, actionError: null });
      try {
        const result = await bridge.stopEngine();
        if (result.ok) {
          set({ engine: result.data });
          return true;
        }
        set({ actionError: result.error.message });
        return false;
      } catch (error) {
        console.error("[live-stream] Engine stop IPC failed:", error);
        set({ actionError: "Could not stop the streaming engines. Please try again." });
        return false;
      } finally {
        set({ isRequesting: false });
      }
    },

    clearActionError: () => {
      set({ actionError: null });
    },
  };
});
