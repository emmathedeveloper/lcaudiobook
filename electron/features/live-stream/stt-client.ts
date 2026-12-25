import { z } from "zod";
import {
  STT_API_ORIGIN,
  sttModelsResponseSchema,
  sttModelSwitchResponseSchema,
  type LiveStreamResult,
  type SttModelsResponse,
  type SttModelSwitchPayload,
  type SttModelSwitchResponse,
} from "@shared/live-stream";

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
  return `The STT engine rejected the request (HTTP ${status}).`;
}

async function requestSttJson<T>(
  path: string,
  schema: z.ZodType<T>,
  options: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<LiveStreamResult<T>> {
  const { method = "GET", body, timeoutMs = 15_000 } = options;
  let response: Response;
  try {
    response = await fetch(`${STT_API_ORIGIN}${path}`, {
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
      return {
        ok: false,
        error: { code: "UNKNOWN", message: "The STT engine took too long to respond." },
      };
    }
    return {
      ok: false,
      error: {
        code: "UNKNOWN",
        message: "Could not reach the local STT engine. Make sure it is running and try again.",
      },
    };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    return {
      ok: false,
      error: {
        code: "UNKNOWN",
        message: "The connection closed before the STT engine finished responding.",
      },
    };
  }

  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      return {
        ok: false,
        error: {
          code: "UNKNOWN",
          message: response.ok
            ? "The STT engine returned an unreadable response."
            : `The STT engine returned an error (HTTP ${response.status}).`,
        },
      };
    }
  }

  if (!response.ok) {
    return {
      ok: false,
      error: { code: "UNKNOWN", message: extractErrorText(payload, response.status) },
    };
  }
  if (payload === null) {
    return {
      ok: false,
      error: { code: "UNKNOWN", message: "The STT engine returned an empty response." },
    };
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: "UNKNOWN", message: "The STT engine returned an unexpected response." },
    };
  }
  return { ok: true, data: parsed.data };
}

export function fetchLocalSttModels(): Promise<LiveStreamResult<SttModelsResponse>> {
  return requestSttJson("/models", sttModelsResponseSchema);
}

export function switchLocalSttModel(
  payload: SttModelSwitchPayload,
): Promise<LiveStreamResult<SttModelSwitchResponse>> {
  return requestSttJson("/model", sttModelSwitchResponseSchema, {
    method: "POST",
    body: payload,
    timeoutMs: 60_000,
  });
}
