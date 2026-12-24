import { STREAM_WS_ORIGIN } from "@shared/live-stream";

const ASSEMBLY_AI_SAMPLE_RATE = 16_000;
const PROCESSOR_BUFFER_SIZE = 4_096;
const FINAL_FLUSH_WAIT_MS = 800;

type ErrorHandler = (message: string) => void;

function waitForOpen(socket: WebSocket, label: string): Promise<void> {
  if (socket.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const handleOpen = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(new Error(`Could not connect to ${label}.`));
    };
    const handleClose = () => {
      cleanup();
      reject(new Error(`${label} closed before connecting.`));
    };
    const cleanup = () => {
      socket.removeEventListener("open", handleOpen);
      socket.removeEventListener("error", handleError);
      socket.removeEventListener("close", handleClose);
    };
    socket.addEventListener("open", handleOpen);
    socket.addEventListener("error", handleError);
    socket.addEventListener("close", handleClose);
  });
}

function isFinalTranscriptMessage(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const msg = payload as Record<string, unknown>;
  const isV3Final =
    msg.type === "Turn" &&
    msg.end_of_turn === true &&
    typeof msg.transcript === "string" &&
    msg.transcript.trim().length > 0;
  const isV2Final =
    msg.message_type === "FinalTranscript" &&
    typeof msg.text === "string" &&
    msg.text.trim().length > 0;
  return isV3Final || isV2Final;
}

export class AssemblyAiSession {
  private extSttWs: WebSocket | null = null;
  private assemblyWs: WebSocket | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private isPaused = false;
  private closed = false;

  constructor(
    private readonly mediaStream: MediaStream,
    private readonly token: string,
    private readonly onError: ErrorHandler,
  ) {}

  async start(): Promise<void> {
    const trimmedToken = this.token.trim();
    if (!trimmedToken) {
      throw new Error("Enter an AssemblyAI API key or token before starting.");
    }
    const audioTracks = this.mediaStream.getAudioTracks();
    if (audioTracks.length === 0) {
      throw new Error("No microphone audio track is available for External STT.");
    }

    const extSttWs = new WebSocket(`${STREAM_WS_ORIGIN}/ws/external-stt`);
    const assemblyWs = new WebSocket(
      `wss://streaming.assemblyai.com/v3/ws?sample_rate=${ASSEMBLY_AI_SAMPLE_RATE}&format_turns=true&token=${encodeURIComponent(trimmedToken)}`,
    );
    assemblyWs.binaryType = "arraybuffer";

    this.extSttWs = extSttWs;
    this.assemblyWs = assemblyWs;

    assemblyWs.onmessage = (event: MessageEvent) => {
      if (this.closed || typeof event.data !== "string") {
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (isFinalTranscriptMessage(payload) && extSttWs.readyState === WebSocket.OPEN) {
        extSttWs.send(event.data);
      }
    };

    assemblyWs.onclose = () => {
      if (!this.closed) {
        this.onError("The AssemblyAI connection closed unexpectedly.");
      }
    };

    extSttWs.onclose = () => {
      if (!this.closed) {
        this.onError("The external STT socket on LCABStream closed unexpectedly.");
      }
    };

    await Promise.all([
      waitForOpen(extSttWs, "LCABStream external STT socket"),
      waitForOpen(assemblyWs, "AssemblyAI streaming"),
    ]);

    if (this.closed) {
      return;
    }

    const audioCtx = new AudioContext({ sampleRate: ASSEMBLY_AI_SAMPLE_RATE });
    const sourceNode = audioCtx.createMediaStreamSource(new MediaStream(audioTracks));
    const processorNode = audioCtx.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);

    processorNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (
        this.closed ||
        this.isPaused ||
        !this.assemblyWs ||
        this.assemblyWs.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      const float32 = event.inputBuffer.getChannelData(0);
      const int16 = new Int16Array(float32.length);
      for (let i = 0; i < float32.length; i += 1) {
        const sample = Math.max(-1, Math.min(1, float32[i]));
        int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
      this.assemblyWs.send(int16.buffer);
    };

    sourceNode.connect(processorNode);
    processorNode.connect(audioCtx.destination);

    this.audioCtx = audioCtx;
    this.sourceNode = sourceNode;
    this.processorNode = processorNode;
  }

  pause(): void {
    this.isPaused = true;
    if (this.assemblyWs && this.assemblyWs.readyState === WebSocket.OPEN) {
      this.assemblyWs.send(JSON.stringify({ type: "ForceEndpoint" }));
    }
  }

  resume(): void {
    this.isPaused = false;
  }

  async finish(): Promise<void> {
    this.isPaused = true;
    if (this.assemblyWs && this.assemblyWs.readyState === WebSocket.OPEN) {
      try {
        this.assemblyWs.send(JSON.stringify({ type: "Terminate" }));
      } catch {
        // Socket may already be closing.
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, FINAL_FLUSH_WAIT_MS);
      });
    }
    this.teardown();
  }

  abort(): void {
    this.isPaused = true;
    this.teardown();
  }

  private teardown(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;

    const processor = this.processorNode;
    this.processorNode = null;
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        // Ignore already-disconnected audio nodes.
      }
    }

    const source = this.sourceNode;
    this.sourceNode = null;
    if (source) {
      try {
        source.disconnect();
      } catch {
        // Ignore already-disconnected audio nodes.
      }
    }

    const ctx = this.audioCtx;
    this.audioCtx = null;
    if (ctx) {
      void ctx.close().catch(() => {
        // Context may already be closed.
      });
    }

    const assemblyWs = this.assemblyWs;
    this.assemblyWs = null;
    if (assemblyWs && assemblyWs.readyState <= WebSocket.OPEN) {
      assemblyWs.close();
    }

    const extSttWs = this.extSttWs;
    this.extSttWs = null;
    if (extSttWs && extSttWs.readyState <= WebSocket.OPEN) {
      extSttWs.close();
    }
  }
}
