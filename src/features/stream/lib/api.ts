import { z } from "zod";
import {
  STREAM_API_ORIGIN,
  STT_API_ORIGIN,
  TTS_API_ORIGIN,
  captionModeResponseSchema,
  captionsResponseSchema,
  musicModeResponseSchema,
  statusResponseSchema,
  streamCaptionSchema,
  streamConfigResponseSchema,
  streamConfigSchema,
  streamStartResponseSchema,
  streamStatusSchema,
  sttModelSwitchResponseSchema,
  sttModelsResponseSchema,
  ttsBackendSwitchResponseSchema,
  ttsConfigResponseSchema,
  ttsHealthSchema,
  ttsLanguagesResponseSchema,
  voiceCloneResponseSchema,
  type StreamCaption,
  type StreamConfig,
  type StreamConfigPatch,
  type StreamStartPayload,
  type StreamStatus,
  type SttModelSwitchResponse,
  type SttModelsResponse,
  type TtsBackend,
  type TtsHealth,
  type TtsLanguagesResponse,
  type VoiceCloneResponse,
} from "@shared/live-stream";

export class LiveStreamApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveStreamApiError";
  }
}

type RequestOptions = {
  method?: "GET" | "POST";
  body?: unknown;
  timeoutMs?: number;
};

function extractErrorText(payload: unknown, status: number): string {
  if (typeof payload === "object" && payload !== null) {
    if ("error" in payload && typeof payload.error === "string" && payload.error.trim()) {
      return payload.error.trim();
    }
    if ("message" in payload && typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
    if ("detail" in payload && typeof payload.detail === "string" && payload.detail.trim()) {
      return payload.detail.trim();
    }
  }
  return `The engine rejected the request (HTTP ${status}).`;
}

async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const { method = "GET", body, timeoutMs = 15_000 } = options;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new LiveStreamApiError("The engine took too long to respond.");
    }
    throw new LiveStreamApiError(
      "Could not reach the streaming engines. Make sure they are running and try again.",
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new LiveStreamApiError("The connection closed before the engine finished responding.");
  }

  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (!response.ok) {
        throw new LiveStreamApiError(`The engine returned an error (HTTP ${response.status}).`);
      }
      throw new LiveStreamApiError("The engine returned an unreadable response.");
    }
  }

  if (!response.ok) {
    throw new LiveStreamApiError(extractErrorText(payload, response.status));
  }
  if (payload === null) {
    throw new LiveStreamApiError("The engine returned an empty response.");
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    console.error("[live-stream] Unexpected engine response", url, parsed.error.issues);
    throw new LiveStreamApiError("The engine returned an unexpected response.");
  }
  return parsed.data;
}

export function getStreamConfig(): Promise<StreamConfig> {
  return requestJson(`${STREAM_API_ORIGIN}/config`, streamConfigSchema);
}

export async function updateStreamConfig(patch: StreamConfigPatch): Promise<void> {
  await requestJson(`${STREAM_API_ORIGIN}/config`, streamConfigResponseSchema, {
    method: "POST",
    body: patch,
  });
}

export function getStreamStatus(): Promise<StreamStatus> {
  return requestJson(`${STREAM_API_ORIGIN}/stream/status`, streamStatusSchema);
}

export async function startStream(payload: StreamStartPayload): Promise<StreamStatus> {
  const response = await requestJson(
    `${STREAM_API_ORIGIN}/stream/start`,
    streamStartResponseSchema,
    { method: "POST", body: payload },
  );
  return response.stream;
}

export async function setStreamPaused(paused: boolean): Promise<void> {
  await requestJson(`${STREAM_API_ORIGIN}/stream/pause`, statusResponseSchema, {
    method: "POST",
    body: { paused },
  });
}

export async function endStream(): Promise<void> {
  await requestJson(`${STREAM_API_ORIGIN}/stream/end`, statusResponseSchema, {
    method: "POST",
    body: {},
    timeoutMs: 30_000,
  });
}

export async function stopStream(): Promise<void> {
  await requestJson(`${STREAM_API_ORIGIN}/stream/stop`, statusResponseSchema, {
    method: "POST",
    body: {},
    timeoutMs: 20_000,
  });
}

export async function skipBuffer(): Promise<void> {
  await requestJson(`${STREAM_API_ORIGIN}/stream/skip-buffer`, statusResponseSchema, {
    method: "POST",
    body: {},
  });
}

export async function setMusicMode(enabled: boolean): Promise<boolean> {
  const response = await requestJson(
    `${STREAM_API_ORIGIN}/music-mode`,
    musicModeResponseSchema,
    { method: "POST", body: { enabled } },
  );
  return response.music_mode;
}

export async function setCaptionMode(enabled: boolean): Promise<boolean> {
  const response = await requestJson(
    `${STREAM_API_ORIGIN}/caption-mode`,
    captionModeResponseSchema,
    { method: "POST", body: { enabled } },
  );
  return response.caption_mode;
}

export async function fetchCaptions(): Promise<StreamCaption[]> {
  const response = await requestJson(`${STREAM_API_ORIGIN}/captions`, captionsResponseSchema);
  return response.captions.map((caption) => streamCaptionSchema.parse(caption));
}

export function getSttModels(): Promise<SttModelsResponse> {
  return requestJson(`${STT_API_ORIGIN}/models`, sttModelsResponseSchema);
}

export type SttModelSwitchPayload = {
  backend: string;
  model: string;
  decoding?: string;
};

export function setSttModel(
  payload: SttModelSwitchPayload,
): Promise<SttModelSwitchResponse> {
  return requestJson(`${STT_API_ORIGIN}/model`, sttModelSwitchResponseSchema, {
    method: "POST",
    body: payload,
    timeoutMs: 60_000,
  });
}

export function getTtsLanguages(): Promise<TtsLanguagesResponse> {
  return requestJson(`${TTS_API_ORIGIN}/languages`, ttsLanguagesResponseSchema);
}

export function getTtsHealth(): Promise<TtsHealth> {
  return requestJson(`${TTS_API_ORIGIN}/health`, ttsHealthSchema);
}

export function setTtsBackend(backend: TtsBackend): Promise<z.infer<typeof ttsBackendSwitchResponseSchema>> {
  return requestJson(`${TTS_API_ORIGIN}/tts-backend`, ttsBackendSwitchResponseSchema, {
    method: "POST",
    body: { backend },
  });
}

export type TtsConfigUpdate = {
  target_lang: string;
  tts_lang_folder: string;
  speaking_rate: number;
};

export async function updateTtsConfig(patch: TtsConfigUpdate): Promise<void> {
  await requestJson(`${TTS_API_ORIGIN}/config`, ttsConfigResponseSchema, {
    method: "POST",
    body: patch,
  });
}

async function parseJsonResponse<T>(
  url: string,
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new LiveStreamApiError("The connection closed before the engine finished responding.");
  }

  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (!response.ok) {
        throw new LiveStreamApiError(`The engine returned an error (HTTP ${response.status}).`);
      }
      throw new LiveStreamApiError("The engine returned an unreadable response.");
    }
  }

  if (!response.ok) {
    throw new LiveStreamApiError(extractErrorText(payload, response.status));
  }
  if (payload === null) {
    throw new LiveStreamApiError("The engine returned an empty response.");
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    console.error("[live-stream] Unexpected engine response", url, parsed.error.issues);
    throw new LiveStreamApiError("The engine returned an unexpected response.");
  }
  return parsed.data;
}

export async function uploadVoiceClone(file: File): Promise<VoiceCloneResponse> {
  const url = `${TTS_API_ORIGIN}/voice-clone`;
  const form = new FormData();
  form.append("file", file, file.name);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new LiveStreamApiError("The engine took too long to respond.");
    }
    throw new LiveStreamApiError(
      "Could not reach the TTS engine. Make sure it is running and try again.",
    );
  }
  return parseJsonResponse(url, response, voiceCloneResponseSchema);
}

export function resetVoiceClone(): Promise<VoiceCloneResponse> {
  return requestJson(`${TTS_API_ORIGIN}/voice-clone`, voiceCloneResponseSchema, {
    method: "POST",
    body: { reset: true },
  });
}
