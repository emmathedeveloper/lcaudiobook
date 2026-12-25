import { z } from "zod";

export const STREAM_API_ORIGIN = "http://127.0.0.1:5026";
export const STREAM_WS_ORIGIN = "ws://127.0.0.1:5026";
export const STT_API_ORIGIN = "http://127.0.0.1:5023";
export const TTS_API_ORIGIN = "http://127.0.0.1:5024";

export const DEFAULT_BUFFER_SECONDS = 300;
export const MIN_BUFFER_SECONDS = 5;
export const MAX_BUFFER_SECONDS = 3600;

export const sttSourceSchema = z.enum(["local", "external"]);
export type SttSource = z.infer<typeof sttSourceSchema>;

export const streamInputModeSchema = z.enum(["audio_video", "audio"]);
export type StreamInputMode = z.infer<typeof streamInputModeSchema>;

export const streamOutputModeSchema = z.enum(["audio_video", "audio"]);
export type StreamOutputMode = z.infer<typeof streamOutputModeSchema>;

export const ttsBackendSchema = z.enum(["mms_tts", "piper_tts"]);
export type TtsBackend = z.infer<typeof ttsBackendSchema>;

export const streamStatusSchema = z
  .object({
    type: z.literal("stream_status").optional(),
    active: z.boolean().default(false),
    paused: z.boolean().default(false),
    ending: z.boolean().default(false),
    source_type: z.string().optional(),
    session_id: z.string().nullable().optional(),
    uploaded_file: z.string().nullable().optional(),
    elapsed_sec: z.number().default(0),
    buffer_seconds: z.number().default(0),
    buffer_remaining_sec: z.number().default(0),
    playback_ready: z.boolean().default(false),
    input_eof: z.boolean().default(false),
    hls_url: z.string().nullable().default(null),
    hls_segments: z.number().default(0),
    hls_finished: z.boolean().default(false),
    input_clock_ms: z.number().default(0),
    output_clock_ms: z.number().default(0),
    total_duration_ms: z.number().default(0),
    utterances_detected: z.number().default(0),
    captions_count: z.number().default(0),
    music_mode: z.boolean().optional(),
    caption_mode: z.boolean().optional(),
    input_mode: streamInputModeSchema.optional(),
    output_mode: streamOutputModeSchema.optional(),
    export_ready: z.boolean().default(false),
    export_ext: z.string().optional(),
  })
  .passthrough();

export type StreamStatus = z.infer<typeof streamStatusSchema>;

export const streamCaptionSchema = z.object({
  type: z.literal("caption").optional(),
  index: z.number().default(0),
  source_id: z.string().default(""),
  start_ms: z.number(),
  end_ms: z.number(),
  start_srt: z.string().optional(),
  end_srt: z.string().optional(),
  source_text: z.string(),
  translated_text: z.string(),
  target_lang: z.string().optional(),
  tts_backend: z.string().optional(),
  remap_rate: z.number().nullable().optional(),
});

export type StreamCaption = z.infer<typeof streamCaptionSchema>;

export const captionsResponseSchema = z.object({
  captions: z.array(streamCaptionSchema),
});

export const streamConfigSchema = z
  .object({
    stt_source: sttSourceSchema.optional(),
    buffer_seconds: z.number().int().default(300),
    input_mode: streamInputModeSchema.default("audio_video"),
    output_mode: streamOutputModeSchema.default("audio_video"),
    music_mode: z.boolean().default(false),
    caption_mode: z.boolean().default(true),
    max_remap_rate: z.number().default(1.42),
  })
  .passthrough();

export type StreamConfig = z.infer<typeof streamConfigSchema>;
export type StreamConfigPatch = Partial<
  Pick<
    StreamConfig,
    | "stt_source"
    | "buffer_seconds"
    | "input_mode"
    | "output_mode"
    | "music_mode"
    | "caption_mode"
    | "max_remap_rate"
  >
>;

export const statusResponseSchema = z.object({ status: z.string() }).passthrough();

export const streamStartResponseSchema = z.object({
  status: z.string(),
  stream: streamStatusSchema,
});

export const musicModeResponseSchema = z.object({
  status: z.string(),
  music_mode: z.boolean(),
});

export const captionModeResponseSchema = z.object({
  status: z.string(),
  caption_mode: z.boolean(),
});

export const streamConfigResponseSchema = z.object({
  status: z.string(),
  config: streamConfigSchema.optional(),
});

export type StreamStartPayload = {
  stt_source?: SttSource;
  source_type: "live";
  input_mode: StreamInputMode;
  output_mode: StreamOutputMode;
  buffer_seconds: number;
};

export const sttModelSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    backend: z.string().optional(),
    active: z.boolean().optional(),
    installed: z.boolean().optional(),
    streaming: z.boolean().optional(),
    multilingual: z.boolean().optional(),
  })
  .passthrough();

export type SttModel = z.infer<typeof sttModelSchema>;

export const sttModelsResponseSchema = z
  .object({
    backend: z.string().default("sherpa_onnx"),
    current: z.string().default(""),
    decoding: z.string().optional(),
    vad_engine: z.string().optional(),
    sherpa_onnx_models: z.array(sttModelSchema).default([]),
    models: z.array(sttModelSchema).optional(),
  })
  .passthrough();

export type SttModelsResponse = z.infer<typeof sttModelsResponseSchema>;

export const sttModelSwitchResponseSchema = z
  .object({
    status: z.string().optional(),
    backend: z.string().optional(),
    model: z.string().optional(),
    current: z.string().optional(),
    decoding: z.string().optional(),
  })
  .passthrough();

export type SttModelSwitchResponse = z.infer<typeof sttModelSwitchResponseSchema>;

export const ttsLanguageSchema = z.object({
  name: z.string(),
  nllb: z.string(),
  tts_folder: z.string(),
  active: z.boolean().optional(),
  installed: z.boolean().optional(),
});

export type TtsLanguage = z.infer<typeof ttsLanguageSchema>;

export const ttsLanguagesResponseSchema = z.object({
  languages: z.array(ttsLanguageSchema),
  target_lang: z.string(),
  tts_backend: ttsBackendSchema,
  tts_lang_folder: z.string(),
});

export type TtsLanguagesResponse = z.infer<typeof ttsLanguagesResponseSchema>;

export const ttsBackendSwitchResponseSchema = z
  .object({
    status: z.string(),
    tts_backend: ttsBackendSchema,
    target_lang: z.string(),
    tts_lang_folder: z.string(),
  })
  .passthrough();

export const ttsConfigResponseSchema = statusResponseSchema;

export const ttsHealthSchema = z
  .object({
    status: z.string(),
    tts_backend: ttsBackendSchema,
    target_lang: z.string(),
    tts_lang_folder: z.string(),
    speaking_rate: z.number().default(1),
    stream_mode: z.boolean().optional(),
    piper_tts_available: z.boolean().optional(),
    voice_cloning_available: z.boolean().optional(),
    voice_clone_active: z.boolean().optional(),
    custom_voice: z.string().nullable().optional(),
  })
  .passthrough();

export type TtsHealth = z.infer<typeof ttsHealthSchema>;

export const voiceCloneResponseSchema = z
  .object({
    status: z.string().optional(),
    custom_voice: z.string().nullable().optional(),
    voice: z.string().nullable().optional(),
    filename: z.string().nullable().optional(),
  })
  .passthrough();

export type VoiceCloneResponse = z.infer<typeof voiceCloneResponseSchema>;

export const STT_SOURCE_OPTIONS: ReadonlyArray<{
  id: SttSource;
  label: string;
}> = [
  { id: "local", label: "Local offline (LCABS)" },
  { id: "external", label: "External (AssemblyAI)" },
];

export const TTS_BACKEND_OPTIONS: ReadonlyArray<{
  id: TtsBackend;
  label: string;
}> = [
  { id: "mms_tts", label: "Default TTS (Fast)" },
  { id: "piper_tts", label: "Chinese (Mandarin) Language" },
];

export const SPEAKING_RATE_OPTIONS = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5] as const;

export type StreamEnginePhase = "stopped" | "starting" | "ready" | "error";

export type StreamEngineState = {
  phase: StreamEnginePhase;
  engineRoot: string;
  ownedByApp: boolean;
  readyToStream: boolean;
  sttSource: SttSource;
  sttRequired: boolean;
  ffmpegAvailable: boolean | null;
  sttOnline: boolean;
  sttStreamMode: boolean;
  ttsOnline: boolean;
  ttsStreamMode: boolean;
  error: string | null;
  startedAt: string | null;
};

export type LiveStreamErrorCode =
  | "ENGINE_NOT_FOUND"
  | "ENGINE_START_FAILED"
  | "ENGINE_STOP_FAILED"
  | "EXPORT_NOT_READY"
  | "EXPORT_FAILED"
  | "WINDOW_OPEN_FAILED"
  | "INVALID_REQUEST"
  | "UNKNOWN";

export type LiveStreamError = {
  code: LiveStreamErrorCode;
  message: string;
};

export type LiveStreamResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: LiveStreamError };

export const STREAM_EXPORT_KINDS = ["media", "english-srt", "translated-srt"] as const;
export type StreamExportKind = (typeof STREAM_EXPORT_KINDS)[number];

export type SavedExport = {
  savedPath: string;
};

export type SttModelSwitchPayload = {
  backend: string;
  model: string;
  decoding?: string;
};

export type LiveStreamBridge = {
  getEngineState: () => Promise<LiveStreamResult<StreamEngineState>>;
  startEngine: (sttSource?: SttSource) => Promise<LiveStreamResult<StreamEngineState>>;
  stopEngine: () => Promise<LiveStreamResult<StreamEngineState>>;
  openOutputWindow: () => Promise<LiveStreamResult<null>>;
  saveExport: (kind: StreamExportKind) => Promise<LiveStreamResult<SavedExport | null>>;
  getAssemblyAiKey: () => Promise<LiveStreamResult<string>>;
  setAssemblyAiKey: (apiKey: string) => Promise<LiveStreamResult<null>>;
  getSttModels: () => Promise<LiveStreamResult<SttModelsResponse>>;
  setSttModel: (
    payload: SttModelSwitchPayload,
  ) => Promise<LiveStreamResult<SttModelSwitchResponse>>;
  startExternalStt: (apiKey?: string) => Promise<LiveStreamResult<null>>;
  sendExternalSttAudio: (pcmBuffer: ArrayBuffer) => void;
  pauseExternalStt: () => Promise<LiveStreamResult<null>>;
  resumeExternalStt: () => Promise<LiveStreamResult<null>>;
  finishExternalStt: () => Promise<LiveStreamResult<null>>;
  abortExternalStt: () => Promise<LiveStreamResult<null>>;
  onExternalSttError: (listener: (message: string) => void) => () => void;
  onEngineStateChanged: (listener: (state: StreamEngineState) => void) => () => void;
};

