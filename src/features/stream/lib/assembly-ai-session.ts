const ASSEMBLY_AI_SAMPLE_RATE = 16_000;
const WORKLET_PROCESSOR_NAME = "lcaudio-pcm-capture";
const WORKLET_CHUNK_SAMPLES = 4_096;

const WORKLET_SOURCE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._targetRate = ${ASSEMBLY_AI_SAMPLE_RATE};
    this._ratio = sampleRate / this._targetRate;
    this._position = 0;
    this._buffer = new Int16Array(${WORKLET_CHUNK_SAMPLES});
    this._offset = 0;
  }

  _pushSample(floatSample) {
    const sample = Math.max(-1, Math.min(1, floatSample));
    this._buffer[this._offset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    if (this._offset >= this._buffer.length) {
      const chunk = this._buffer.slice(0);
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
      this._offset = 0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) {
      return true;
    }
    const channel = input[0];
    if (this._ratio === 1) {
      for (let i = 0; i < channel.length; i += 1) {
        this._pushSample(channel[i]);
      }
      return true;
    }
    while (this._position < channel.length) {
      const index = Math.floor(this._position);
      const frac = this._position - index;
      const s0 = channel[index];
      const s1 = index + 1 < channel.length ? channel[index + 1] : s0;
      this._pushSample(s0 + (s1 - s0) * frac);
      this._position += this._ratio;
    }
    this._position -= channel.length;
    return true;
  }
}

registerProcessor("${WORKLET_PROCESSOR_NAME}", PcmCaptureProcessor);
`;

type ErrorHandler = (message: string) => void;

export class AssemblyAiSession {
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private unsubscribeError: (() => void) | null = null;
  private isPaused = false;
  private closed = false;

  constructor(
    private readonly mediaStream: MediaStream,
    private readonly apiKey: string,
    private readonly onError: ErrorHandler,
  ) {}

  async start(): Promise<void> {
    const bridge = window.lcaudio?.stream;
    if (!bridge) {
      throw new Error("The live-stream bridge is unavailable. Restart the application.");
    }
    const audioTracks = this.mediaStream.getAudioTracks();
    if (audioTracks.length === 0) {
      throw new Error("No microphone audio track is available for External STT.");
    }

    this.unsubscribeError = bridge.onExternalSttError((message) => {
      if (!this.closed) {
        this.onError(message);
      }
    });

    const startResult = await bridge.startExternalStt(this.apiKey.trim());
    if (!startResult.ok) {
      this.cleanupErrorListener();
      throw new Error(startResult.error.message);
    }

    if (this.closed) {
      void bridge.abortExternalStt();
      return;
    }

    const audioCtx = new AudioContext({ sampleRate: ASSEMBLY_AI_SAMPLE_RATE });
    if (audioCtx.sampleRate !== ASSEMBLY_AI_SAMPLE_RATE) {
      console.info(
        `[live-stream] AudioContext running at ${audioCtx.sampleRate} Hz; resampling to ${ASSEMBLY_AI_SAMPLE_RATE} Hz for External STT.`,
      );
    } else {
      console.info(`[live-stream] AudioContext running at ${audioCtx.sampleRate} Hz.`);
    }
    const moduleUrl = URL.createObjectURL(
      new Blob([WORKLET_SOURCE], { type: "application/javascript" }),
    );
    try {
      await audioCtx.audioWorklet.addModule(moduleUrl);
    } catch (error) {
      void audioCtx.close().catch(() => {
        // Ignore close error on failed init.
      });
      this.cleanupErrorListener();
      void bridge.abortExternalStt();
      throw error;
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }

    if (this.closed) {
      void audioCtx.close().catch(() => {
        // Ignore close error if aborted during addModule.
      });
      void bridge.abortExternalStt();
      return;
    }

    const sourceNode = audioCtx.createMediaStreamSource(new MediaStream(audioTracks));
    const workletNode = new AudioWorkletNode(audioCtx, WORKLET_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 1,
    });

    workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (this.closed || this.isPaused) {
        return;
      }
      bridge.sendExternalSttAudio(event.data);
    };

    sourceNode.connect(workletNode);

    this.audioCtx = audioCtx;
    this.sourceNode = sourceNode;
    this.workletNode = workletNode;
  }

  pause(): void {
    this.isPaused = true;
    void window.lcaudio?.stream?.pauseExternalStt();
  }

  resume(): void {
    this.isPaused = false;
    void window.lcaudio?.stream?.resumeExternalStt();
  }

  async finish(): Promise<void> {
    this.isPaused = true;
    this.teardownAudio();
    this.cleanupErrorListener();
    const bridge = window.lcaudio?.stream;
    if (bridge) {
      await bridge.finishExternalStt().catch(() => {
        // Ignore close errors during finish.
      });
    }
  }

  abort(): void {
    this.isPaused = true;
    this.teardownAudio();
    this.cleanupErrorListener();
    const bridge = window.lcaudio?.stream;
    if (bridge) {
      void bridge.abortExternalStt().catch(() => {
        // Ignore close errors during abort.
      });
    }
  }

  private cleanupErrorListener(): void {
    this.unsubscribeError?.();
    this.unsubscribeError = null;
  }

  private teardownAudio(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;

    const worklet = this.workletNode;
    this.workletNode = null;
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.port.close();
      try {
        worklet.disconnect();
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
  }
}
