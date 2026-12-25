import { app, BrowserWindow, ipcMain, safeStorage } from "electron";
import log from "electron-log";
import { z } from "zod";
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
import { MainAssemblyAiSession } from "./assembly-ai-session";
import { StreamEngineManager } from "./engine-manager";
import { saveStreamExport } from "./exports";
import { fetchLocalSttModels, switchLocalSttModel } from "./stt-client";

const sttModelSwitchPayloadSchema = z.object({
  backend: z.string().min(1),
  model: z.string().min(1),
  decoding: z.string().optional(),
});

function failure(
  code: "INVALID_REQUEST" | "WINDOW_OPEN_FAILED" | "UNKNOWN",
  message: string,
): LiveStreamResult<never> {
  return { ok: false, error: { code, message } };
}

export class LiveStreamService {
  private readonly engine = new StreamEngineManager();
  private readonly externalStt = new MainAssemblyAiSession();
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
        const encrypted = storage.get("assemblyAiApiKeyEncrypted");
        if (typeof encrypted === "string" && encrypted.length > 0) {
          if (!safeStorage.isEncryptionAvailable()) {
            log.warn("[live-stream] OS safeStorage encryption is unavailable.");
            return failure("UNKNOWN", "Secure OS storage is unavailable on this system.");
          }
          try {
            const decrypted = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
            return { ok: true as const, data: decrypted };
          } catch (decryptError) {
            const message =
              decryptError instanceof Error ? decryptError.message : "Unknown decryption error.";
            log.warn("[live-stream] Could not decrypt saved AssemblyAI API key:", message);
            return { ok: true as const, data: "" };
          }
        }

        const legacyKey = storage.get("assemblyAiApiKey");
        if (typeof legacyKey === "string" && legacyKey.trim().length > 0) {
          const trimmed = legacyKey.trim();
          if (safeStorage.isEncryptionAvailable()) {
            const encoded = safeStorage.encryptString(trimmed).toString("base64");
            storage.set("assemblyAiApiKeyEncrypted", encoded);
            storage.set("assemblyAiApiKey", "");
          }
          return { ok: true as const, data: trimmed };
        }

        return { ok: true as const, data: "" };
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
      const trimmed = rawKey.trim();
      try {
        if (!trimmed) {
          storage.set("assemblyAiApiKeyEncrypted", "");
          storage.set("assemblyAiApiKey", "");
          return { ok: true as const, data: null };
        }
        if (!safeStorage.isEncryptionAvailable()) {
          return failure("UNKNOWN", "Secure OS storage is unavailable on this system.");
        }
        const encoded = safeStorage.encryptString(trimmed).toString("base64");
        storage.set("assemblyAiApiKeyEncrypted", encoded);
        storage.set("assemblyAiApiKey", "");
        return { ok: true as const, data: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown storage error.";
        log.error("[live-stream] Could not save AssemblyAI API key:", message);
        return failure("UNKNOWN", "Could not save the AssemblyAI API key.");
      }
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.sttGetModels, () => fetchLocalSttModels());

    ipcMain.handle(LIVE_STREAM_CHANNELS.sttSetModel, (event, rawPayload: unknown) => {
      void event;
      const parsed = sttModelSwitchPayloadSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return failure("INVALID_REQUEST", "Invalid STT model switch payload.");
      }
      return switchLocalSttModel(parsed.data);
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.externalSttStart, async (event, rawKey: unknown) => {
      void event;
      if (rawKey !== undefined && typeof rawKey !== "string") {
        return failure("INVALID_REQUEST", "Invalid API key value.");
      }
      let apiKey = typeof rawKey === "string" ? rawKey.trim() : "";
      if (!apiKey) {
        const stored = this.readSavedAssemblyAiKey();
        if (!stored.ok) {
          return stored;
        }
        apiKey = stored.data;
      }
      if (!apiKey) {
        return failure("INVALID_REQUEST", "Enter an AssemblyAI API key before starting.");
      }
      try {
        await this.externalStt.start(apiKey);
        return { ok: true as const, data: null };
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not start AssemblyAI streaming.";
        log.error("[live-stream] External STT start failed:", message);
        return failure("UNKNOWN", message);
      }
    });

    ipcMain.on(LIVE_STREAM_CHANNELS.externalSttAudio, (event, rawBuffer: unknown) => {
      void event;
      if (rawBuffer instanceof ArrayBuffer || rawBuffer instanceof Uint8Array) {
        this.externalStt.sendAudio(rawBuffer);
      }
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.externalSttPause, () => {
      this.externalStt.pause();
      return { ok: true as const, data: null };
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.externalSttResume, () => {
      this.externalStt.resume();
      return { ok: true as const, data: null };
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.externalSttFinish, async () => {
      await this.externalStt.finish();
      return { ok: true as const, data: null };
    });

    ipcMain.handle(LIVE_STREAM_CHANNELS.externalSttAbort, async () => {
      await this.externalStt.abort();
      return { ok: true as const, data: null };
    });

    this.externalStt.onError((message) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.webContents.send(LIVE_STREAM_CHANNELS.externalSttError, message);
        }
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
        void this.externalStt.abort();
        return;
      }
      event.preventDefault();
      if (stoppingForQuit) {
        return;
      }
      stoppingForQuit = true;
      void this.externalStt
        .abort()
        .then(() => this.engine.stop())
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

  private readSavedAssemblyAiKey(): LiveStreamResult<string> {
    try {
      const encrypted = storage.get("assemblyAiApiKeyEncrypted");
      if (typeof encrypted === "string" && encrypted.length > 0) {
        if (!safeStorage.isEncryptionAvailable()) {
          log.warn("[live-stream] OS safeStorage encryption is unavailable.");
          return failure("UNKNOWN", "Secure OS storage is unavailable on this system.");
        }
        try {
          const decrypted = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
          return { ok: true as const, data: decrypted };
        } catch (decryptError) {
          const message =
            decryptError instanceof Error ? decryptError.message : "Unknown decryption error.";
          log.warn("[live-stream] Could not decrypt saved AssemblyAI API key:", message);
          return { ok: true as const, data: "" };
        }
      }
      const legacyKey = storage.get("assemblyAiApiKey");
      if (typeof legacyKey === "string" && legacyKey.trim().length > 0) {
        return { ok: true as const, data: legacyKey.trim() };
      }
      return { ok: true as const, data: "" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown storage error.";
      log.error("[live-stream] Could not read AssemblyAI API key:", message);
      return failure("UNKNOWN", "Could not read the saved AssemblyAI API key.");
    }
  }

  getEngineState(): StreamEngineState {
    return this.engine.getState();
  }
}

const liveStreamService = new LiveStreamService();

export default liveStreamService;
