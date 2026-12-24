import { app, BrowserWindow, ipcMain } from "electron";
import log from "electron-log";
import {
  STREAM_EXPORT_KINDS,
  sttSourceSchema,
  type LiveStreamResult,
  type StreamEngineState,
  type StreamExportKind,
} from "@shared/live-stream";
import { LIVE_STREAM_CHANNELS } from "@shared/live-stream-ipc";
import storage from "../storage";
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

    ipcMain.handle(LIVE_STREAM_CHANNELS.engineStart, (event, rawSttSource: unknown) => {
      void event;
      if (rawSttSource === undefined) {
        return this.engine.start();
      }
      const parsed = sttSourceSchema.safeParse(rawSttSource);
      if (!parsed.success) {
        return failure("INVALID_REQUEST", "Invalid STT source.");
      }
      return this.engine.start(parsed.data);
    });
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

    ipcMain.handle(LIVE_STREAM_CHANNELS.getAssemblyAiKey, () => {
      try {
        const stored = storage.get("assemblyAiApiKey");
        return { ok: true as const, data: typeof stored === "string" ? stored : "" };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown storage error.";
        log.error("[live-stream] Could not read AssemblyAI API key:", message);
        return failure("UNKNOWN", "Could not read the saved AssemblyAI API key.");
      }
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.setAssemblyAiKey, (event, rawKey: unknown) => {
      void event;
      if (typeof rawKey !== "string") {
        return failure("INVALID_REQUEST", "Invalid API key value.");
      }
      try {
        storage.set("assemblyAiApiKey", rawKey.trim());
        return { ok: true as const, data: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown storage error.";
        log.error("[live-stream] Could not save AssemblyAI API key:", message);
        return failure("UNKNOWN", "Could not save the AssemblyAI API key.");
      }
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
