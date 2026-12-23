import type {
  StreamCaption,
  StreamStatus,
  TtsBackend,
} from "@shared/live-stream";

const CAPTION_START_GRACE_MS = 500;
const CAPTION_END_GRACE_MS = 700;

function formatClockSeconds(totalSeconds: number, round: "ceil" | "floor"): string {
  const safeSeconds = Math.max(0, round === "ceil" ? Math.ceil(totalSeconds) : Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  const pad = (value: number) => value.toString().padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) {
    return "--:--";
  }
  return formatClockSeconds(totalSeconds, "ceil");
}

export function formatMilliseconds(totalMs: number | null | undefined): string {
  if (totalMs === null || totalMs === undefined || !Number.isFinite(totalMs)) {
    return "--:--";
  }
  return formatClockSeconds(totalMs / 1000, "floor");
}

export function formatRate(rate: number): string {
  return `${Number(rate.toFixed(2))}×`;
}

export function getBackendLabel(backend: TtsBackend | string): string {
  if (backend === "mms_tts") {
    return "Meta MMS-TTS";
  }
  if (backend === "africa_tts") {
    return "Africa TTS";
  }
  if (backend === "piper_tts") {
    return "Piper TTS";
  }
  return backend;
}

function captionKey(caption: StreamCaption): string {
  if (caption.source_id) {
    return caption.source_id;
  }
  return `${caption.index}:${caption.start_ms}:${caption.end_ms}:${caption.translated_text}`;
}

export function mergeCaptions(
  current: StreamCaption[],
  incoming: StreamCaption[],
): StreamCaption[] {
  const byKey = new Map<string, StreamCaption>();
  for (const caption of current) {
    byKey.set(captionKey(caption), caption);
  }
  for (const caption of incoming) {
    byKey.set(captionKey(caption), caption);
  }
  return [...byKey.values()].sort(
    (left, right) => left.start_ms - right.start_ms || left.index - right.index,
  );
}

export function findActiveCaption(
  captions: StreamCaption[],
  outputClockMs: number,
): StreamCaption | null {
  for (let index = captions.length - 1; index >= 0; index -= 1) {
    const caption = captions[index];
    if (caption.start_ms > outputClockMs + CAPTION_START_GRACE_MS) {
      continue;
    }
    if (outputClockMs <= caption.end_ms + CAPTION_END_GRACE_MS) {
      return caption;
    }
    return null;
  }
  return null;
}

export function isInputStreamStillDraining(status: StreamStatus | null): boolean {
  if (!status || status.active === false) {
    return false;
  }
  if (!(status.input_eof || status.ending)) {
    return false;
  }
  if (!status.playback_ready) {
    return true;
  }
  return status.output_clock_ms < status.total_duration_ms;
}

export function describeStreamPhase(status: StreamStatus | null): string {
  if (!status) {
    return "Waiting for engine telemetry";
  }
  if (status.paused) {
    return "Paused";
  }
  if (status.ending || status.input_eof) {
    if (
      status.active === false ||
      (status.output_clock_ms >= status.total_duration_ms && status.hls_finished)
    ) {
      return "Finished";
    }
    return "Finishing buffered output";
  }
  if (status.active === false) {
    return status.hls_finished ? "Finished" : "Waiting for a session";
  }
  if (!status.playback_ready) {
    return "Buffering";
  }
  return "Live";
}
