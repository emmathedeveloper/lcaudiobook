import { AssemblyAI } from "assemblyai";
import type { StreamingTranscriber } from "assemblyai/streaming";
import log from "electron-log";
import { STREAM_API_ORIGIN } from "@shared/live-stream";

const ASSEMBLY_AI_SAMPLE_RATE = 16_000;
const TERMINATION_TIMEOUT_MS = 1_500;
const TRANSCRIPT_TIMEOUT_MS = 10_000;

export class MainAssemblyAiSession {
  private transcriber: StreamingTranscriber | null = null;
  private isPaused = false;
  private closed = true;
  private errorListener: ((message: string) => void) | null = null;

  onError(listener: (message: string) => void): () => void {
    this.errorListener = listener;
    return () => {
      if (this.errorListener === listener) {
        this.errorListener = null;
      }
    };
  }

  private emitError(message: string): void {
    log.warn("[live-stream] External STT error:", message);
    this.errorListener?.(message);
  }

  private async forwardTranscript(turn: unknown): Promise<void> {
    try {
      const response = await fetch(`${STREAM_API_ORIGIN}/stream/transcript`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(turn),
        signal: AbortSignal.timeout(TRANSCRIPT_TIMEOUT_MS),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        log.warn(
          `[live-stream] /stream/transcript returned HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn("[live-stream] Could not forward external STT transcript:", message);
    }
  }

  async start(apiKey: string): Promise<void> {
    await this.abort();

    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      throw new Error("Enter an AssemblyAI API key before starting.");
    }

    const client = new AssemblyAI({ apiKey: trimmedKey });
    const transcriber = client.streaming.transcriber({
      sampleRate: ASSEMBLY_AI_SAMPLE_RATE,
      formatTurns: true,
      connectTimeout: 10_000,
    });

    this.transcriber = transcriber;
    this.isPaused = false;
    this.closed = false;

    transcriber.on("turn", (turn) => {
      if (this.closed) {
        return;
      }
      if (
        turn.end_of_turn === true &&
        typeof turn.transcript === "string" &&
        turn.transcript.trim().length > 0
      ) {
        void this.forwardTranscript(turn);
      }
    });

    transcriber.on("error", (error) => {
      if (!this.closed) {
        this.emitError(error.message || "The AssemblyAI stream encountered an error.");
      }
    });

    transcriber.on("close", () => {
      if (!this.closed) {
        this.emitError("The AssemblyAI connection closed unexpectedly.");
      }
    });

    try {
      await transcriber.connect();
    } catch (error) {
      this.closed = true;
      this.transcriber = null;
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Could not connect to AssemblyAI streaming.";
      throw new Error(message);
    }
  }

  sendAudio(pcmBuffer: ArrayBuffer | Uint8Array): void {
    if (this.closed || this.isPaused || !this.transcriber) {
      return;
    }
    try {
      const buffer =
        pcmBuffer instanceof Uint8Array
          ? pcmBuffer.buffer.slice(
              pcmBuffer.byteOffset,
              pcmBuffer.byteOffset + pcmBuffer.byteLength,
            )
          : pcmBuffer;
      this.transcriber.sendAudio(buffer);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn("[live-stream] Failed sending PCM chunk to AssemblyAI:", message);
    }
  }

  pause(): void {
    this.isPaused = true;
    try {
      this.transcriber?.forceEndpoint();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn("[live-stream] Failed calling forceEndpoint on AssemblyAI:", message);
    }
  }

  resume(): void {
    this.isPaused = false;
  }

  async finish(): Promise<void> {
    this.isPaused = true;
    this.closed = true;
    const transcriber = this.transcriber;
    this.transcriber = null;
    if (!transcriber) {
      return;
    }
    try {
      await transcriber.close(true, TERMINATION_TIMEOUT_MS);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn("[live-stream] Failed closing AssemblyAI session cleanly:", message);
    }
  }

  async abort(): Promise<void> {
    this.isPaused = true;
    this.closed = true;
    const transcriber = this.transcriber;
    this.transcriber = null;
    if (!transcriber) {
      return;
    }
    try {
      await transcriber.close(false);
    } catch {
      // Ignore close errors during abort.
    }
  }
}
