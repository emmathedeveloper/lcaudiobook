import { spawn, type ChildProcess } from "node:child_process";
import log from "electron-log";
import { z } from "zod";
import {
  STREAM_API_ORIGIN,
  sttSourceSchema,
  type LiveStreamError,
  type LiveStreamErrorCode,
  type LiveStreamResult,
  type StreamEngineState,
  type SttSource,
} from "@shared/live-stream";
import { resolveEnginePaths } from "./paths";

const STREAM_HOST = "127.0.0.1";
const STREAM_PORT = 5026;
const ENGINE_READY_TIMEOUT_MS = 300_000;
const ACTIVATION_TIMEOUT_MS = 65_000;
const HEALTH_POLL_INTERVAL_MS = 4_000;
const RECENT_OUTPUT_LIMIT = 25;

const healthSchema = z
  .object({
    service: z.string().optional(),
    status: z.string(),
    ffmpeg_available: z.boolean().optional(),
    engines: z
      .object({
        stt_source: sttSourceSchema.optional(),
        stt_required: z.boolean().optional(),
        stt_online: z.boolean().optional(),
        stt_stream_mode: z.boolean().optional(),
        tts_online: z.boolean().optional(),
        tts_stream_mode: z.boolean().optional(),
        ready_to_stream: z.boolean().optional(),
      })
      .partial()
      .optional(),
  })
  .passthrough();

const activationSchema = z
  .object({
    status: z.string(),
    stt_source: sttSourceSchema.optional(),
    stt_required: z.boolean().optional(),
    ready_to_stream: z.boolean().optional(),
    stt_online: z.boolean().optional(),
    stt_stream_mode: z.boolean().optional(),
    tts_online: z.boolean().optional(),
    tts_stream_mode: z.boolean().optional(),
  })
  .passthrough();

type StreamHealth = z.infer<typeof healthSchema>;

class EngineStartupError extends Error {
  readonly code: LiveStreamErrorCode;

  constructor(code: LiveStreamErrorCode, message: string) {
    super(message);
    this.name = "EngineStartupError";
    this.code = code;
  }
}

class StartupCancelled extends Error {
  constructor() {
    super("Engine startup was cancelled.");
    this.name = "StartupCancelled";
  }
}

function createStoppedState(
  engineRoot: string,
  sttSource: SttSource = "local",
): StreamEngineState {
  return {
    phase: "stopped",
    engineRoot,
    ownedByApp: false,
    readyToStream: false,
    sttSource,
    sttRequired: sttSource === "local",
    ffmpegAvailable: null,
    sttOnline: false,
    sttStreamMode: false,
    ttsOnline: false,
    ttsStreamMode: false,
    error: null,
    startedAt: null,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown engine error.";
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) || (error instanceof DOMException && error.name === "AbortError");
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", handleAbort);
      resolve();
    }, ms);
    const handleAbort = () => {
      clearTimeout(timer);
      reject(new StartupCancelled());
    };
    if (signal?.aborted) {
      clearTimeout(timer);
      reject(new StartupCancelled());
      return;
    }
    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}

function combineSignals(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

async function postJson(
  path: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${STREAM_API_ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: combineSignals(timeoutMs, signal),
  });
}

function failure(code: LiveStreamErrorCode, message: string): LiveStreamResult<never> {
  return { ok: false, error: { code, message } satisfies LiveStreamError };
}

function stripAnsi(line: string): string {
  const escape = String.fromCharCode(27);
  return line.replace(new RegExp(`${escape}\\[[0-9;]*m`, "g"), "");
}

export class StreamEngineManager {
  private state: StreamEngineState = createStoppedState("");
  private readonly listeners = new Set<(state: StreamEngineState) => void>();
  private child: ChildProcess | null = null;
  private startPromise: Promise<LiveStreamResult<StreamEngineState>> | null = null;
  private startAbort: AbortController | null = null;
  private operationToken = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollFailures = 0;
  private healthInFlight = false;
  private stopping = false;
  private processFailure: string | null = null;
  private recentOutput: string[] = [];

  getState(): StreamEngineState {
    if (!this.state.engineRoot) {
      this.state = { ...this.state, engineRoot: resolveEnginePaths().root };
    }
    return { ...this.state };
  }

  hasActiveResources(): boolean {
    return (
      this.child !== null ||
      this.state.phase === "starting" ||
      this.state.phase === "ready" ||
      this.startPromise !== null
    );
  }

  subscribe(listener: (state: StreamEngineState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(sttSource?: SttSource): Promise<LiveStreamResult<StreamEngineState>> {
    const requestedSource: SttSource = sttSource ?? this.state.sttSource ?? "local";
    if (
      this.state.phase === "ready" &&
      this.state.readyToStream &&
      this.state.sttSource === requestedSource
    ) {
      return Promise.resolve({ ok: true, data: this.getState() });
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    const token = ++this.operationToken;
    const abortController = new AbortController();
    this.startAbort = abortController;
    this.clearHealthPolling();

    this.updateState({
      phase: "starting",
      error: null,
      readyToStream: false,
      sttSource: requestedSource,
      sttRequired: requestedSource === "local",
      ffmpegAvailable: null,
      sttOnline: false,
      sttStreamMode: false,
      ttsOnline: false,
      ttsStreamMode: false,
      startedAt: null,
    });

    const startPromise = this.runStart(token, abortController.signal, requestedSource)
      .catch((error: unknown): LiveStreamResult<StreamEngineState> => {
        if (error instanceof StartupCancelled || token !== this.operationToken) {
          return failure("ENGINE_START_FAILED", "Engine startup was cancelled.");
        }
        const message =
          error instanceof EngineStartupError
            ? error.message
            : `Could not start the streaming engines: ${errorMessage(error)}`;
        const code = error instanceof EngineStartupError ? error.code : "ENGINE_START_FAILED";
        log.error("[live-stream] Engine startup failed:", message);
        if (token === this.operationToken) {
          this.updateState({
            phase: "error",
            error: message,
            readyToStream: false,
            sttOnline: false,
            sttStreamMode: false,
            ttsOnline: false,
            ttsStreamMode: false,
            ownedByApp: this.child !== null,
          });
        }
        return failure(code, message);
      })
      .finally(() => {
        if (this.startPromise === startPromise) {
          this.startPromise = null;
        }
        if (this.startAbort === abortController) {
          this.startAbort = null;
        }
      });

    this.startPromise = startPromise;
    return startPromise;
  }

  async stop(): Promise<LiveStreamResult<StreamEngineState>> {
    const hadResources = this.hasActiveResources() || this.state.phase === "error";
    const token = ++this.operationToken;
    this.startAbort?.abort();
    this.startAbort = null;
    this.clearHealthPolling();

    const pendingStart = this.startPromise;
    if (!hadResources && !pendingStart) {
      this.updateState({ ...createStoppedState(resolveEnginePaths().root) });
      return { ok: true, data: this.getState() };
    }

    this.stopping = true;
    const child = this.child;
    const hadServerState = this.state.phase === "ready" || this.state.ownedByApp || child !== null;

    try {
      if (hadServerState) {
        try {
          const response = await fetch(`${STREAM_API_ORIGIN}/stream/stop`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
            signal: AbortSignal.timeout(2_000),
          });
          if (!response.ok) {
            log.warn(`[live-stream] /stream/stop returned ${response.status} during shutdown.`);
          }
        } catch (error) {
          log.info("[live-stream] Engine HTTP shutdown skipped:", errorMessage(error));
        }
      }

      if (child && child.exitCode === null) {
        await this.killProcessTree(child);
      } else if (!child && this.state.ownedByApp === false) {
        if (hadServerState) {
          try {
            await postJson("/activate-engines", { enabled: false }, 25_000);
          } catch (error) {
            log.info("[live-stream] Could not disable stream mode on the external engines:", errorMessage(error));
          }
        }
      }
    } finally {
      this.child = null;
      this.stopping = false;
      if (pendingStart) {
        try {
          await pendingStart;
        } catch {
          // The pending startup reports its own result; shutdown continues regardless.
        }
      }
      if (token === this.operationToken) {
        this.updateState({ ...createStoppedState(resolveEnginePaths().root) });
      }
    }

    return { ok: true, data: this.getState() };
  }

  private async runStart(
    token: number,
    signal: AbortSignal,
    sttSource: SttSource,
  ): Promise<LiveStreamResult<StreamEngineState>> {
    this.assertCurrent(token);
    const paths = resolveEnginePaths(sttSource);
    if (!this.state.engineRoot) {
      this.updateState({ engineRoot: paths.root });
    }

    if (paths.missing.length > 0) {
      throw new EngineStartupError(
        "ENGINE_NOT_FOUND",
        `Live-stream engines were not found in ${paths.root}. Missing: ${paths.missing.join(", ")}. Extract the engine bundle into resources/bundle.`,
      );
    }

    let health: StreamHealth | null = null;
    const existingChildIsAlive = this.child !== null && this.child.exitCode === null;
    let ownedByApp = false;

    if (existingChildIsAlive) {
      ownedByApp = true;
      health = await this.waitForHealth(token, signal);
    } else {
      let existingHealth: StreamHealth | null = null;
      try {
        existingHealth = await this.probeHealth(5_000, signal);
      } catch (error) {
        if (error instanceof StartupCancelled) {
          throw error;
        }
        existingHealth = null;
      }

      if (existingHealth) {
        log.info("[live-stream] Reusing the LCABStream instance already listening on port 5026.");
        ownedByApp = false;
        health = existingHealth;
      } else {
        this.assertCurrent(token);
        this.spawnEngine(paths.streamDir, paths.streamExe, token);
        ownedByApp = true;
        health = await this.waitForHealth(token, signal);
      }
    }

    this.assertCurrent(token);
    let activationResponse: Response;
    try {
      activationResponse = await postJson(
        "/activate-engines",
        { enabled: true, stt_source: sttSource },
        ACTIVATION_TIMEOUT_MS,
        signal,
      );
    } catch (error) {
      if (signal.aborted || error instanceof StartupCancelled) {
        throw new StartupCancelled();
      }
      throw new EngineStartupError(
        "ENGINE_START_FAILED",
        "The streaming engine did not finish activating the required engines. Check the logs and try again.",
      );
    }

    if (!activationResponse.ok) {
      const body = await activationResponse.text().catch(() => "");
      throw new EngineStartupError(
        "ENGINE_START_FAILED",
        `Engine activation failed (HTTP ${activationResponse.status})${body ? `: ${this.extractServerError(body)}` : "."}`,
      );
    }

    let activation: z.infer<typeof activationSchema>;
    try {
      activation = activationSchema.parse(await activationResponse.json());
    } catch {
      throw new EngineStartupError(
        "ENGINE_START_FAILED",
        "The streaming engine returned an unexpected activation response.",
      );
    }

    const activeSource: SttSource = activation.stt_source ?? sttSource;
    const sttRequired = activation.stt_required ?? activeSource === "local";
    const readyToStream =
      activation.status === "success" && activation.ready_to_stream === true;
    if (!readyToStream) {
      this.updateState({
        phase: "error",
        engineRoot: paths.root,
        ownedByApp,
        sttSource: activeSource,
        sttRequired,
        ffmpegAvailable: health.ffmpeg_available ?? null,
        sttOnline: activation.stt_online === true,
        sttStreamMode: activation.stt_stream_mode === true,
        ttsOnline: activation.tts_online === true,
        ttsStreamMode: activation.tts_stream_mode === true,
        readyToStream: false,
        error:
          activeSource === "external"
            ? "The TTS engine is online but not ready to stream. Check that the translation and TTS models are available and try again."
            : "The engines are online but not ready to stream. Check that the STT and translation models are available and try again.",
      });
      this.assertCurrent(token);
      return failure(
        "ENGINE_START_FAILED",
        "The engines are online but not ready to stream.",
      );
    }

    this.assertCurrent(token);
    this.updateState({
      phase: "ready",
      engineRoot: paths.root,
      ownedByApp,
      sttSource: activeSource,
      sttRequired,
      ffmpegAvailable: health.ffmpeg_available ?? true,
      sttOnline: activation.stt_online === true,
      sttStreamMode: activation.stt_stream_mode === true,
      ttsOnline: activation.tts_online === true,
      ttsStreamMode: activation.tts_stream_mode === true,
      readyToStream: true,
      error: null,
      startedAt: new Date().toISOString(),
    });
    log.info(
      `[live-stream] Engines ready (owned=${ownedByApp}, sttSource=${activeSource}, sttRequired=${sttRequired}, STT stream mode=${activation.stt_stream_mode === true}, TTS stream mode=${activation.tts_stream_mode === true}).`,
    );
    this.pollFailures = 0;
    this.startHealthPolling(token);
    return { ok: true, data: this.getState() };
  }

  private assertCurrent(token: number): void {
    if (token !== this.operationToken) {
      throw new StartupCancelled();
    }
  }

  private spawnEngine(streamDir: string, streamExe: string, token: number): void {
    this.processFailure = null;
    this.recentOutput = [];
    log.info(`[live-stream] Spawning ${streamExe}`);
    const child = spawn(
      streamExe,
      ["--host", STREAM_HOST, "--port", String(STREAM_PORT), "--buffer-seconds", "300"],
      {
        cwd: streamDir,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    this.child = child;
    this.consumeOutput(child, child.stdout, "stdout");
    this.consumeOutput(child, child.stderr, "stderr");

    child.once("error", (error) => {
      const message = `LCABStream could not be launched: ${error.message}`;
      this.processFailure = message;
      log.error("[live-stream]", message);
      if (this.child === child) {
        this.child = null;
      }
      if (token !== this.operationToken || this.stopping) {
        return;
      }
      if (this.state.phase === "ready") {
        this.clearHealthPolling();
        this.updateState({
          phase: "error",
          error: message,
          readyToStream: false,
          ownedByApp: false,
        });
      }
    });

    child.once("exit", (code, exitSignal) => {
      const reason =
        code !== null
          ? `LCABStream exited with code ${code}.`
          : `LCABStream stopped (${exitSignal ?? "unknown reason"}).`;
      log.warn(`[live-stream] ${reason}`);
      if (this.child === child) {
        this.child = null;
        this.processFailure = reason;
      }
      if (this.stopping) {
        return;
      }
      if (this.state.phase === "ready" && token === this.operationToken) {
        this.clearHealthPolling();
        this.updateState({
          phase: "error",
          error: "The streaming engine stopped unexpectedly.",
          readyToStream: false,
          sttOnline: false,
          sttStreamMode: false,
          ttsOnline: false,
          ttsStreamMode: false,
          ownedByApp: false,
        });
      } else if (
        this.state.phase === "error" &&
        token === this.operationToken &&
        this.state.ownedByApp
      ) {
        this.updateState({ ownedByApp: false });
      }
    });
  }

  private consumeOutput(
    owner: ChildProcess,
    stream: NodeJS.ReadableStream | null,
    source: "stdout" | "stderr",
  ): void {
    if (!stream) {
      return;
    }
    let buffered = "";
    const pushLine = (rawLine: string) => {
      const line = stripAnsi(rawLine).trim();
      if (!line) {
        return;
      }
      this.recentOutput.push(line);
      if (this.recentOutput.length > RECENT_OUTPUT_LIMIT) {
        this.recentOutput.shift();
      }
      const message = `[LCABStream:${source}] ${line}`;
      if (source === "stderr") {
        log.info(message);
      } else {
        log.debug(message);
      }
    };

    stream.on("data", (chunk: Buffer | string) => {
      buffered += chunk.toString();
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        pushLine(line);
      }
    });
    stream.on("end", () => {
      if (buffered) {
        pushLine(buffered);
        buffered = "";
      }
      if (this.child === owner) {
        log.debug(`[LCABStream:${source}] stream closed.`);
      }
    });
  }

  private async waitForHealth(token: number, signal: AbortSignal): Promise<StreamHealth> {
    const deadline = Date.now() + ENGINE_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      this.assertCurrent(token);
      if (signal.aborted) {
        throw new StartupCancelled();
      }
      if (this.processFailure) {
        throw new EngineStartupError(
          "ENGINE_START_FAILED",
          `${this.processFailure}${this.startupDetail()}`,
        );
      }
      try {
        const health = await this.probeHealth(5_000, signal);
        if (health.status === "ready") {
          return health;
        }
      } catch (error) {
        if (error instanceof StartupCancelled || signal.aborted) {
          throw new StartupCancelled();
        }
      }
      await delay(500, signal);
    }
    throw new EngineStartupError(
      "ENGINE_START_FAILED",
      `LCABStream did not become ready within ${ENGINE_READY_TIMEOUT_MS / 1000} seconds.${this.startupDetail()}`,
    );
  }

  private startupDetail(): string {
    const relevant = this.recentOutput
      .filter((line) => !line.includes("GET /health") && !line.includes("POST /activate-engines"))
      .slice(-3);
    if (relevant.length === 0) {
      return "";
    }
    return ` Recent engine output: ${relevant.join(" | ")}`;
  }

  private async probeHealth(timeoutMs: number, signal?: AbortSignal): Promise<StreamHealth> {
    let response: Response;
    try {
      response = await fetch(`${STREAM_API_ORIGIN}/health`, {
        signal: combineSignals(timeoutMs, signal),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new StartupCancelled();
      }
      if (isAbortError(error)) {
        throw new Error("Health request timed out.");
      }
      throw error;
    }
    if (!response.ok) {
      throw new Error(`Health request returned HTTP ${response.status}.`);
    }
    const parsed = healthSchema.parse(await response.json());
    if (parsed.service !== "LCABStream") {
      throw new Error("Port 5026 is in use by another service.");
    }
    return parsed;
  }

  private startHealthPolling(token: number): void {
    this.clearHealthPolling();
    this.pollTimer = setInterval(() => {
      void this.pollHealth(token);
    }, HEALTH_POLL_INTERVAL_MS);
    this.pollTimer.unref?.();
  }

  private clearHealthPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async pollHealth(token: number): Promise<void> {
    if (this.healthInFlight || token !== this.operationToken || this.state.phase !== "ready") {
      return;
    }
    this.healthInFlight = true;
    try {
      const health = await this.probeHealth(5_000);
      if (token !== this.operationToken || this.state.phase !== "ready") {
        return;
      }
      this.pollFailures = 0;
      const engines = health.engines;
      const activeSource: SttSource = engines?.stt_source ?? this.state.sttSource;
      const sttRequired = engines?.stt_required ?? activeSource === "local";
      const sttReady = !sttRequired || engines?.stt_stream_mode === true;
      this.updateState({
        sttSource: activeSource,
        sttRequired,
        ffmpegAvailable: health.ffmpeg_available ?? this.state.ffmpegAvailable,
        sttOnline: engines?.stt_online ?? false,
        sttStreamMode: engines?.stt_stream_mode ?? false,
        ttsOnline: engines?.tts_online ?? false,
        ttsStreamMode: engines?.tts_stream_mode ?? false,
        readyToStream:
          health.status === "ready" &&
          engines?.ready_to_stream === true &&
          sttReady &&
          engines.tts_stream_mode === true,
      });
    } catch (error) {
      if (token !== this.operationToken || this.state.phase !== "ready") {
        return;
      }
      this.pollFailures += 1;
      log.warn(`[live-stream] Health check failed (${this.pollFailures}/2): ${errorMessage(error)}`);
      if (this.pollFailures >= 2) {
        this.clearHealthPolling();
        this.updateState({
          phase: "error",
          error: "The streaming engine stopped responding.",
          readyToStream: false,
          sttOnline: false,
          sttStreamMode: false,
          ttsOnline: false,
          ttsStreamMode: false,
          ownedByApp: this.child !== null,
        });
      }
    } finally {
      this.healthInFlight = false;
    }
  }

  private async killProcessTree(child: ChildProcess): Promise<void> {
    const pid = child.pid;
    if (!pid) {
      return;
    }
    log.info(`[live-stream] Stopping LCABStream process tree (pid ${pid}).`);
    if (process.platform === "win32") {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const killer = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], {
          windowsHide: true,
          stdio: "ignore",
        });
        const timer = setTimeout(() => {
          log.warn("[live-stream] taskkill timed out; requesting a direct process kill.");
          try {
            child.kill();
          } catch {
            // The process may have exited between the timeout and this call.
          }
          finish();
        }, 6_000);
        killer.once("exit", finish);
        killer.once("error", (error) => {
          log.warn("[live-stream] taskkill failed:", error.message);
          try {
            child.kill();
          } catch {
            // The process may have already exited.
          }
          finish();
        });
      });
      return;
    }
    try {
      child.kill("SIGKILL");
    } catch {
      // The process may have already exited.
    }
  }

  private extractServerError(body: string): string {
    try {
      const parsed: unknown = JSON.parse(body);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof parsed.error === "string"
      ) {
        return parsed.error;
      }
    } catch {
      // Not JSON; fall back to plain text.
    }
    return body.length > 200 ? `${body.slice(0, 200)}...` : body;
  }

  private updateState(patch: Partial<StreamEngineState>): void {
    const next: StreamEngineState = { ...this.state, ...patch };
    const keys = Object.keys(next) as Array<keyof StreamEngineState>;
    const changed = keys.some((key) => next[key] !== this.state[key]);
    if (!changed) {
      return;
    }
    this.state = next;
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
