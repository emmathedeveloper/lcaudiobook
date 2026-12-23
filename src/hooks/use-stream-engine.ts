import { useCallback, useEffect, useState } from "react";
import type { StreamEngineState } from "@shared/live-stream";

function getBridge() {
  return window.lcaudio?.stream;
}

export function useStreamEngine() {
  const [engine, setEngine] = useState<StreamEngineState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);

  const startEngine = useCallback(async (): Promise<boolean> => {
    const bridge = getBridge();
    if (!bridge) {
      setActionError("The live-stream bridge is unavailable. Restart the application and try again.");
      return false;
    }
    setIsRequesting(true);
    setActionError(null);
    try {
      const result = await bridge.startEngine();
      if (result.ok) {
        setEngine(result.data);
        return true;
      }
      setActionError(result.error.message);
      return false;
    } catch (error) {
      console.error("[live-stream] Engine start IPC failed:", error);
      setActionError("Could not start the streaming engines. Please try again.");
      return false;
    } finally {
      setIsRequesting(false);
    }
  }, []);

  const stopEngine = useCallback(async (): Promise<boolean> => {
    const bridge = getBridge();
    if (!bridge) {
      setActionError("The live-stream bridge is unavailable. Restart the application and try again.");
      return false;
    }
    setIsRequesting(true);
    setActionError(null);
    try {
      const result = await bridge.stopEngine();
      if (result.ok) {
        setEngine(result.data);
        return true;
      }
      setActionError(result.error.message);
      return false;
    } catch (error) {
      console.error("[live-stream] Engine stop IPC failed:", error);
      setActionError("Could not stop the streaming engines. Please try again.");
      return false;
    } finally {
      setIsRequesting(false);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const bridge = getBridge();
    if (!bridge) {
      setActionError("The live-stream bridge is unavailable. Restart the application and try again.");
      return;
    }

    const unsubscribe = bridge.onEngineStateChanged((state) => {
      if (!disposed) {
        setEngine(state);
      }
    });

    void bridge
      .getEngineState()
      .then((result) => {
        if (disposed) {
          return;
        }
        if (!result.ok) {
          setActionError(result.error.message);
          return;
        }
        setEngine(result.data);
        if (result.data.phase === "stopped") {
          void startEngine();
        }
      })
      .catch((error: unknown) => {
        console.error("[live-stream] Engine state IPC failed:", error);
        if (!disposed) {
          setActionError("Could not read the engine status. Restart the application and try again.");
        }
      });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [startEngine]);

  const clearActionError = useCallback((): void => {
    setActionError(null);
  }, []);

  return {
    engine,
    actionError,
    clearActionError,
    isRequesting,
    startEngine,
    stopEngine,
  };
}

export type StreamEngineController = ReturnType<typeof useStreamEngine>;
