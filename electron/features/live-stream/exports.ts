import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { app, dialog, type BrowserWindow } from "electron";
import log from "electron-log";
import {
  STREAM_API_ORIGIN,
  type LiveStreamResult,
  type SavedExport,
  type StreamExportKind,
} from "@shared/live-stream";

const EXPORT_TIMEOUT_MS = 10 * 60_000;

const EXPORT_ENDPOINTS: Record<
  StreamExportKind,
  { path: string; fallbackName: string; title: string }
> = {
  media: {
    path: "/stream/export",
    fallbackName: "live_capture_stream_translated.mp4",
    title: "Save translated recording",
  },
  "english-srt": {
    path: "/captions/srt/english",
    fallbackName: "live_capture_stream_english.srt",
    title: "Save English captions",
  },
  "translated-srt": {
    path: "/captions/srt/translated",
    fallbackName: "live_capture_stream_translated.srt",
    title: "Save translated captions",
  },
};

function failure(message: string, code: "EXPORT_NOT_READY" | "EXPORT_FAILED" | "INVALID_REQUEST" = "EXPORT_FAILED"): LiveStreamResult<never> {
  return { ok: false, error: { code, message } };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown export error.";
}

function stripControlCharacters(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 32 && code !== 127) {
      result += value[index];
    }
  }
  return result;
}

function sanitizeFilename(candidate: string | null, fallback: string): string {
  if (!candidate) {
    return fallback;
  }
  const base = path.basename(stripControlCharacters(candidate).replace(/\\/g, "/")).trim();
  const cleaned = base
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }
  return cleaned.slice(0, 180);
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const extended = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (extended?.[1]) {
    const raw = extended[1].trim().replace(/^"|"$/g, "");
    const encoded = raw.replace(/^[^']*''/, "");
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  const value = plain?.[1] ?? plain?.[2];
  return value ? value.trim().replace(/^"|"$/g, "") : null;
}

function filtersForFilename(filename: string): Electron.FileFilter[] {
  const extension = path.extname(filename).toLowerCase();
  if (extension === ".wav") {
    return [{ name: "WAV audio", extensions: ["wav"] }];
  }
  if (extension === ".srt") {
    return [{ name: "SubRip subtitles", extensions: ["srt"] }];
  }
  return [{ name: "MP4 video", extensions: ["mp4"] }];
}

function serverErrorMessage(body: string, status: number): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === "object" && parsed !== null) {
      if ("error" in parsed && typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if ("message" in parsed && typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    }
  } catch {
    // Not JSON; use the HTTP status below.
  }
  return `The engine returned HTTP ${status}.`;
}

export async function saveStreamExport(
  kind: StreamExportKind,
  parent: BrowserWindow | null,
): Promise<LiveStreamResult<SavedExport | null>> {
  const endpoint = EXPORT_ENDPOINTS[kind];
  if (!endpoint) {
    return failure("Unknown export type.", "INVALID_REQUEST");
  }

  let response: Response;
  try {
    response = await fetch(`${STREAM_API_ORIGIN}${endpoint.path}`, {
      signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
    });
  } catch (error) {
    log.error(`[live-stream] Export request failed (${kind}):`, errorMessage(error));
    return failure(
      "Could not reach the streaming engine to download the export. Make sure the engine is still running and try again.",
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const message = serverErrorMessage(body, response.status);
    log.warn(`[live-stream] Export ${kind} unavailable (HTTP ${response.status}): ${message}`);
    if (response.status === 404 || response.status === 409) {
      return failure(
        `The export is not ready yet: ${message}`,
        "EXPORT_NOT_READY",
      );
    }
    return failure(`Could not prepare the export: ${message}`);
  }

  if (!response.body) {
    return failure("The engine returned an empty export response.");
  }

  const suggested = sanitizeFilename(
    filenameFromDisposition(response.headers.get("content-disposition")),
    endpoint.fallbackName,
  );
  const defaultPath = path.join(app.getPath("downloads"), suggested);
  const dialogOptions: Electron.SaveDialogOptions = {
    title: endpoint.title,
    defaultPath,
    filters: filtersForFilename(suggested),
  };

  let saveResult: Electron.SaveDialogReturnValue;
  try {
    saveResult =
      parent && !parent.isDestroyed()
        ? await dialog.showSaveDialog(parent, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions);
  } catch (error) {
    await response.body.cancel().catch(() => undefined);
    log.error("[live-stream] Save dialog failed:", errorMessage(error));
    return failure("Could not open the save dialog. Please try again.");
  }

  if (saveResult.canceled || !saveResult.filePath) {
    await response.body.cancel().catch(() => undefined);
    return { ok: true, data: null };
  }

  const destination = saveResult.filePath;
  const temporary = `${destination}.${process.pid}.${Date.now()}.part`;
  try {
    const source = Readable.fromWeb(
      response.body as unknown as NodeWebReadableStream<Uint8Array>,
    );
    await pipeline(source, createWriteStream(temporary, { flags: "wx" }));
    await rm(destination, { force: true });
    await rename(temporary, destination);
    log.info(`[live-stream] Saved export (${kind}) to ${destination}`);
    return { ok: true, data: { savedPath: destination } };
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    log.error(`[live-stream] Failed to save export (${kind}):`, errorMessage(error));
    return failure(
      "The export could not be saved. Check that the destination is writable and has enough free space, then try again.",
    );
  }
}
