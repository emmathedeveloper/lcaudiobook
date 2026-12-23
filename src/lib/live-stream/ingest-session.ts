import {
  STREAM_WS_ORIGIN,
  type StreamInputMode,
} from "@shared/live-stream";

const SOCKET_OPEN_TIMEOUT_MS = 8_000;
const RECORDER_STOP_TIMEOUT_MS = 5_000;

export function selectRecorderMimeType(inputMode: StreamInputMode): string | null {
  if (typeof MediaRecorder === "undefined") {
    return null;
  }
  const candidates =
    inputMode === "audio"
      ? ["audio/webm;codecs=opus", "audio/webm"]
      : [
          "video/webm;codecs=vp8,opus",
          "video/webm;codecs=vp9,opus",
          "video/webm;codecs=h264,opus",
          "video/webm",
        ];
  for (const mimeType of candidates) {
    if (MediaRecorder.isTypeSupported(mimeType)) {
      return mimeType;
    }
  }
  return null;
}

type IngestState = "idle" | "starting" | "running" | "finishing" | "finished" | "aborted";

/**
 * Owns the MediaRecorder -> /ws/ingest pipeline for one live session.
 * Chunks are converted and sent strictly in order; finish() waits for the
 * recorder's final chunk to be delivered before closing the socket.
 */
export class IngestSession {
  private socket: WebSocket | null = null;
  private recorder: MediaRecorder | null = null;
  private sendQueue: Promise<void> = Promise.resolve();
  private state: IngestState = "idle";
  private failureNotified = false;
  private intentionalSocketClose = false;

  constructor(
    private readonly stream: MediaStream,
    private readonly mimeType: string,
    private readonly onFailure: (message: string) => void,
  ) {}

  async start(): Promise<void> {
    if (this.state !== "idle") {
      throw new Error("This ingest session has already been started.");
    }
    this.state = "starting";

    let socket: WebSocket;
    try {
      socket = await this.openSocket();
    } catch (error) {
      this.state = "aborted";
      throw error;
    }

    if (this.isStopped()) {
      this.closeSocketQuietly(socket);
      throw new Error("Stream start was cancelled.");
    }

    this.socket = socket;
    socket.onclose = () => {
      if (!this.intentionalSocketClose && this.state === "running") {
        this.fail("The connection to the streaming engine was lost.");
      }
    };
    socket.onerror = () => {
      // The close event that follows reports the failure.
    };

    try {
      const recorder = new MediaRecorder(this.stream, { mimeType: this.mimeType });
      this.recorder = recorder;
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          this.enqueue(event.data);
        }
      };
      recorder.onerror = () => {
        if (this.state === "running") {
          this.fail("The browser could not continue recording the camera stream.");
        }
      };
      recorder.onstop = () => {
        if (this.state === "running") {
          this.fail("Recording stopped unexpectedly.");
        }
      };
      recorder.start(1_000);
      this.state = "running";
    } catch (error) {
      console.error("[live-stream] Could not start MediaRecorder:", error);
      this.state = "aborted";
      this.closeSocketQuietly(socket);
      this.socket = null;
      this.cleanupRecorder();
      throw new Error("The browser could not start WebM recording for the selected devices.");
    }
  }

  pause(): void {
    const recorder = this.recorder;
    if (recorder && recorder.state === "recording") {
      recorder.pause();
    }
  }

  resume(): void {
    const recorder = this.recorder;
    if (recorder && recorder.state === "paused") {
      recorder.resume();
    }
  }

  async finish(): Promise<void> {
    if (this.state === "aborted" || this.state === "finished") {
      return;
    }
    if (this.state === "finishing") {
      await this.sendQueue;
      return;
    }
    this.state = "finishing";

    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        let resolved = false;
        const finishWaiting = () => {
          if (resolved) {
            return;
          }
          resolved = true;
          window.clearTimeout(timeout);
          recorder.removeEventListener("stop", finishWaiting);
          resolve();
        };
        const timeout = window.setTimeout(finishWaiting, RECORDER_STOP_TIMEOUT_MS);
        recorder.addEventListener("stop", finishWaiting, { once: true });
        try {
          recorder.stop();
        } catch (error) {
          console.warn("[live-stream] MediaRecorder.stop() failed; finishing without the final chunk.", error);
          finishWaiting();
        }
      });
    }

    // ondataavailable fires before onstop; waiting on the queue guarantees the
    // final chunk's async blob conversion and socket send have completed.
    await this.sendQueue;

    this.intentionalSocketClose = true;
    this.closeSocketQuietly(this.socket);
    this.socket = null;
    this.cleanupRecorder();
    this.state = "finished";
  }

  abort(): void {
    if (this.state === "aborted" || this.state === "finished") {
      return;
    }
    this.state = "aborted";
    this.intentionalSocketClose = true;
    this.cleanupRecorder();
    this.closeSocketQuietly(this.socket);
    this.socket = null;
  }

  private openSocket(): Promise<WebSocket> {
    return new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      const socket = new WebSocket(`${STREAM_WS_ORIGIN}/ws/ingest`);
      socket.binaryType = "arraybuffer";

      const cleanup = () => {
        window.clearTimeout(timer);
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
      };
      const succeed = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(socket);
      };
      const failWith = (message: string) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(new Error(message));
      };

      const timer = window.setTimeout(() => {
        failWith("Timed out connecting to the streaming engine.");
        this.closeSocketQuietly(socket);
      }, SOCKET_OPEN_TIMEOUT_MS);

      socket.onopen = succeed;
      socket.onerror = () => failWith("Could not connect to the streaming engine.");
      socket.onclose = () => failWith("The streaming engine closed the ingest connection.");
    });
  }

  private enqueue(blob: Blob): void {
    this.sendQueue = this.sendQueue
      .then(async () => {
        if (this.isStopped()) {
          return;
        }
        const data = await blob.arrayBuffer();
        if (this.isStopped()) {
          return;
        }
        const socket = this.socket;
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(data);
        } else if (this.state === "running") {
          this.fail("The connection to the streaming engine was lost.");
        }
      })
      .catch((error: unknown) => {
        console.error("[live-stream] Failed to send a media chunk:", error);
        if (this.state === "running") {
          this.fail("Could not send captured media to the streaming engine.");
        }
      });
  }

  private isStopped(): boolean {
    return this.state === "aborted" || this.state === "finished";
  }

  private fail(message: string): void {
    if (
      this.failureNotified ||
      this.state === "finishing" ||
      this.state === "finished" ||
      this.state === "aborted"
    ) {
      return;
    }
    this.failureNotified = true;
    this.onFailure(message);
  }

  private cleanupRecorder(): void {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder) {
      return;
    }
    recorder.ondataavailable = null;
    recorder.onerror = null;
    recorder.onstop = null;
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // The recorder may already be stopping or inactive.
      }
    }
  }

  private closeSocketQuietly(socket: WebSocket | null): void {
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      return;
    }
    try {
      socket.close(1000);
    } catch {
      // Closing a connecting socket can throw; the socket is discarded anyway.
    }
  }
}
