import { app, BrowserWindow, ipcMain } from "electron";
import log from "electron-log";
import {
  STREAM_EXPORT_KINDS,
  type LiveStreamResult,
  type StreamEngineState,
  type StreamExportKind,
} from "@shared/live-stream";
import { LIVE_STREAM_CHANNELS } from "@shared/live-stream-ipc";
import windowManager from "../window-manager";
import { StreamEngineManager } from "./engine-manager";
import { saveStreamExport } from "./exports";

function failure(
  code: "INVALID_REQUEST" | "WINDOW_OPEN_FAILED" | "UNKNOWN",
  message: string,
): LiveStreamResult<never> {
  return { ok: false, error: { code, message } };
}

export class LiveStreamService {
  private readonly engine = new StreamEngineManager();
  private isIpcRegistered = false;
  private isLifecycleRegistered = false;

  registerIPC(): void {
    if (this.isIpcRegistered) {
      return;
    }
    this.isIpcRegistered = true;

    ipcMain.handle(LIVE_STREAM_CHANNELS.engineState, () => ({
      ok: true as const,
      data: this.engine.getState(),
    }));

    ipcMain.handle(LIVE_STREAM_CHANNELS.engineStart, () => this.engine.start());
    ipcMain.handle(LIVE_STREAM_CHANNELS.engineStop, () => this.engine.stop());

    ipcMain.handle(LIVE_STREAM_CHANNELS.openOutput, () => {
      try {
        windowManager.openWindow("output");
        return { ok: true as const, data: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown window error.";
        log.error("[live-stream] Could not open the output window:", message);
        return failure("WINDOW_OPEN_FAILED", "Could not open the output window.");
      }
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.saveExport, async (event, rawKind: unknown) => {
      if (
        typeof rawKind !== "string" ||
        !STREAM_EXPORT_KINDS.includes(rawKind as StreamExportKind)
      ) {
        return failure("INVALID_REQUEST", "Unknown export type.");
      }
      const parent = BrowserWindow.fromWebContents(event.sender);
      return saveStreamExport(rawKind as StreamExportKind, parent);
    });

    this.engine.subscribe((state: StreamEngineState) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.webContents.send(LIVE_STREAM_CHANNELS.engineStateChanged, state);
        }
      }
    });
  }

  registerLifecycle(): void {
    if (this.isLifecycleRegistered) {
      return;
    }
    this.isLifecycleRegistered = true;

    let allowQuit = false;
    let stoppingForQuit = false;

    app.on("before-quit", (event) => {
      if (allowQuit || !this.engine.hasActiveResources()) {
        return;
      }
      event.preventDefault();
      if (stoppingForQuit) {
        return;
      }
      stoppingForQuit = true;
      void this.engine
        .stop()
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          log.error("[live-stream] Engine shutdown failed while quitting:", message);
        })
        .finally(() => {
          allowQuit = true;
          app.quit();
        });
    });
  }

  getEngineState(): StreamEngineState {
    return this.engine.getState();
  }
}

const liveStreamService = new LiveStreamService();

export default liveStreamService;
