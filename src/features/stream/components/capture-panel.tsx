import {
  AlertCircle,
  AudioLines,
  Loader2,
  Mic,
  RefreshCw,
  Video,
  VideoOff,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  MAX_BUFFER_SECONDS,
  MIN_BUFFER_SECONDS,
  type StreamInputMode,
  type StreamOutputMode,
  type StreamStatus,
} from "@shared/live-stream";
import { useMediaCaptureStore } from "@src/features/stream/stores/media-capture-store";
import {
  formatDuration,
  formatMilliseconds,
} from "@src/features/stream/lib/format";
import { cn } from "@src/lib/utils";
import {
  EqualizerBars,
  SectionCard,
  StatusPill,
} from "./primitives";

const BUFFER_PRESETS = [30, 60, 300, 900] as const;

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60";

const INPUT_MODE_OPTIONS: ReadonlyArray<{
  value: StreamInputMode;
  label: string;
}> = [
  { value: "audio_video", label: "Camera + mic" },
  { value: "audio", label: "Audio only" },
];

const OUTPUT_MODE_OPTIONS: ReadonlyArray<{
  value: StreamOutputMode;
  label: string;
}> = [
  { value: "audio_video", label: "Translated video" },
  { value: "audio", label: "Translated audio" },
];

function bufferPresetLabel(seconds: number): string {
  return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
}

function deviceLabel(device: MediaDeviceInfo, index: number, fallback: string): string {
  const label = device.label.trim();
  return label || `${fallback} ${index + 1}`;
}

type LocalPreviewProps = {
  stream: MediaStream | null;
  includeVideo: boolean;
  isAcquiring: boolean;
  isLocked: boolean;
  microphoneLabel: string;
  cameraLabel: string;
  status: StreamStatus | null;
  onStartPreview: () => void;
};

function LocalPreview({
  stream,
  includeVideo,
  isAcquiring,
  isLocked,
  microphoneLabel,
  cameraLabel,
  status,
  onStartPreview,
}: LocalPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasLiveVideo =
    stream !== null &&
    includeVideo &&
    stream.getVideoTracks().some((track) => track.readyState === "live");
  const hasLiveAudio =
    stream !== null && stream.getAudioTracks().some((track) => track.readyState === "live");

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (hasLiveVideo && stream) {
      video.srcObject = stream;
      const playAttempt = video.play();
      if (playAttempt) {
        void playAttempt.catch((error: unknown) => {
          if (!(error instanceof DOMException) || error.name !== "AbortError") {
            console.warn("[live-stream] Local preview could not autoplay:", error);
          }
        });
      }
      return () => {
        video.pause();
        video.srcObject = null;
      };
    }
    video.srcObject = null;
    return undefined;
  }, [hasLiveVideo, stream]);

  const showStream = hasLiveVideo || (hasLiveAudio && !includeVideo);
  const inputClock =
    status?.active === true && typeof status.input_clock_ms === "number"
      ? formatMilliseconds(status.input_clock_ms)
      : null;

  return (
    <div className="relative h-[min(44vh,400px)] min-h-[240px] w-full overflow-hidden rounded-xl bg-neutral-950 text-white">
      {includeVideo && hasLiveVideo ? (
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-label="Muted local camera preview"
          className="size-full object-cover"
        />
      ) : null}

      {!includeVideo && showStream ? (
        <div className="flex size-full flex-col items-center justify-center gap-5 bg-[radial-gradient(circle_at_50%_35%,rgba(255,255,255,0.12),transparent_62%)] px-6 text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10">
            <Mic size={24} aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">Audio-only capture</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-white/60">
              Camera is released. Local audio is muted while the translated output plays in its
              own window.
            </p>
          </div>
          <EqualizerBars active={!isLocked} count={18} className="h-16 gap-1.5 text-white/80" barClassName="w-1.5" />
        </div>
      ) : null}

      {!showStream && !isAcquiring ? (
        <div className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-white/70">
            {includeVideo ? (
              <VideoOff size={24} aria-hidden="true" />
            ) : (
              <AudioLines size={24} aria-hidden="true" />
            )}
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              {includeVideo ? "Camera preview is off" : "Microphone preview is off"}
            </p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-white/55">
              {isLocked
                ? "Reset the completed session before starting a new preview."
                : "Turn on a muted local preview to check framing and sound before going live."}
            </p>
          </div>
          <button
            type="button"
            disabled={isLocked}
            onClick={onStartPreview}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-neutral-950 transition-colors hover:bg-white/85 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Video size={14} aria-hidden="true" />
            Start preview
          </button>
        </div>
      ) : null}

      {isAcquiring && !showStream ? (
        <div className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
          <Loader2 size={24} className="animate-spin text-white/80" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-white">Opening capture devices</p>
            <p className="mt-1 text-xs text-white/55">
              Allow camera and microphone access if your system asks.
            </p>
          </div>
        </div>
      ) : null}

      {showStream ? (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 bg-gradient-to-b from-black/55 to-transparent p-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-sm">
              <span className="size-1.5 rounded-full bg-white/80" aria-hidden="true" />
              Local preview · muted
            </span>
            {inputClock ? (
              <span className="rounded-full border border-white/15 bg-black/40 px-2.5 py-1 font-mono text-[11px] tabular-nums text-white/90 backdrop-blur-sm">
                Input {inputClock}
              </span>
            ) : null}
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/60 to-transparent p-3">
            <span className="truncate rounded-md bg-black/35 px-2 py-1 text-[11px] text-white/75">
              {includeVideo ? `${cameraLabel} · ${microphoneLabel}` : microphoneLabel}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}

type CapturePanelProps = {
  inputMode: StreamInputMode;
  outputMode: StreamOutputMode;
  bufferSeconds: number;
  onInputModeChange: (mode: StreamInputMode) => void;
  onOutputModeChange: (mode: StreamOutputMode) => void;
  onBufferSecondsChange: (seconds: number) => void;
  locked: boolean;
  status: StreamStatus | null;
};

export function CapturePanel({
  inputMode,
  outputMode,
  bufferSeconds,
  onInputModeChange,
  onOutputModeChange,
  onBufferSecondsChange,
  locked,
  status,
}: CapturePanelProps) {
  const [bufferDraft, setBufferDraft] = useState(String(bufferSeconds));
  const cameras = useMediaCaptureStore((state) => state.cameras);
  const microphones = useMediaCaptureStore((state) => state.microphones);
  const selectedCameraId = useMediaCaptureStore((state) => state.selectedCameraId);
  const selectedMicrophoneId = useMediaCaptureStore((state) => state.selectedMicrophoneId);
  const audioProcessing = useMediaCaptureStore((state) => state.audioProcessing);
  const stream = useMediaCaptureStore((state) => state.stream);
  const isAcquiring = useMediaCaptureStore((state) => state.isAcquiring);
  const isPreviewing = useMediaCaptureStore((state) => state.stream !== null);
  const error = useMediaCaptureStore((state) => state.error);
  const refreshDevices = useMediaCaptureStore((state) => state.refreshDevices);
  const startPreview = useMediaCaptureStore((state) => state.startPreview);
  const setSelectedCameraId = useMediaCaptureStore((state) => state.setSelectedCameraId);
  const setSelectedMicrophoneId = useMediaCaptureStore((state) => state.setSelectedMicrophoneId);
  const setAudioProcessing = useMediaCaptureStore((state) => state.setAudioProcessing);
  const clearError = useMediaCaptureStore((state) => state.clearError);

  useEffect(() => {
    setBufferDraft(String(bufferSeconds));
  }, [bufferSeconds]);

  const effectiveOutputMode: StreamOutputMode =
    inputMode === "audio" ? "audio" : outputMode;

  const selectedCamera =
    cameras.find((device) => device.deviceId === selectedCameraId) ?? cameras[0] ?? null;
  const selectedMicrophone =
    microphones.find((device) => device.deviceId === selectedMicrophoneId) ??
    microphones[0] ??
    null;

  const cameraLabel = selectedCamera
    ? deviceLabel(selectedCamera, cameras.indexOf(selectedCamera), "Camera")
    : "Default camera";
  const microphoneLabel = selectedMicrophone
    ? deviceLabel(selectedMicrophone, microphones.indexOf(selectedMicrophone), "Microphone")
    : "Default microphone";

  const parsedDraft = Number(bufferDraft);
  const isBufferDraftValid =
    bufferDraft.trim() !== "" &&
    Number.isInteger(parsedDraft) &&
    parsedDraft >= MIN_BUFFER_SECONDS &&
    parsedDraft <= MAX_BUFFER_SECONDS;

  const handleCameraChange = (deviceId: string) => {
    setSelectedCameraId(deviceId);
    if (isPreviewing && inputMode === "audio_video") {
      void startPreview(true);
    }
  };

  const handleMicrophoneChange = (deviceId: string) => {
    setSelectedMicrophoneId(deviceId);
    if (isPreviewing) {
      void startPreview(inputMode === "audio_video");
    }
  };

  const handleAudioProcessingToggle = () => {
    const nextValue = !audioProcessing;
    setAudioProcessing(nextValue);
    if (isPreviewing) {
      void startPreview(inputMode === "audio_video");
    }
  };

  const handleBufferDraftChange = (rawValue: string) => {
    setBufferDraft(rawValue);
    const nextValue = Number(rawValue);
    if (
      rawValue.trim() !== "" &&
      Number.isInteger(nextValue) &&
      nextValue >= MIN_BUFFER_SECONDS &&
      nextValue <= MAX_BUFFER_SECONDS
    ) {
      onBufferSecondsChange(nextValue);
    }
  };

  const handleBufferBlur = () => {
    if (!isBufferDraftValid) {
      setBufferDraft(String(bufferSeconds));
    }
  };

  const selectBufferPreset = (seconds: number) => {
    setBufferDraft(String(seconds));
    onBufferSecondsChange(seconds);
  };

  return (
    <SectionCard
      title="Source & local preview"
      description="Choose what the engine hears, how the dubbed output is shaped, and how long to buffer before playback."
      icon={Video}
      action={
        <>
          {isAcquiring ? (
            <StatusPill tone="info" dot pulse>
              Connecting
            </StatusPill>
          ) : isPreviewing ? (
            <StatusPill tone="success" dot>
              Preview live
            </StatusPill>
          ) : (
            <StatusPill tone="neutral" dot>
              Preview off
            </StatusPill>
          )}
          <button
            type="button"
            onClick={() => void refreshDevices()}
            aria-label="Refresh camera and microphone list"
            title="Refresh devices"
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </>
      }
      bodyClassName="space-y-4"
    >
      <LocalPreview
        stream={stream}
        includeVideo={inputMode === "audio_video"}
        isAcquiring={isAcquiring}
        isLocked={locked}
        microphoneLabel={microphoneLabel}
        cameraLabel={cameraLabel}
        status={status}
        onStartPreview={() => void startPreview(inputMode === "audio_video")}
      />

      {error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-destructive"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-xs leading-relaxed text-destructive">{error}</p>
          </div>
          <button
            type="button"
            onClick={clearError}
            className="shrink-0 text-[11px] font-semibold text-destructive/80 underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {inputMode === "audio_video" ? (
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Camera
            </span>
            <select
              value={selectedCamera?.deviceId ?? ""}
              disabled={locked || cameras.length === 0}
              onChange={(event) => handleCameraChange(event.target.value)}
              className={SELECT_CLASS}
            >
              {cameras.length === 0 ? <option value="">No camera found</option> : null}
              {cameras.map((device, index) => (
                <option key={device.deviceId || `camera-${index}`} value={device.deviceId}>
                  {deviceLabel(device, index, "Camera")}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Camera
            </span>
            <div className="flex h-9 items-center gap-2 rounded-lg border border-dashed border-border bg-muted/40 px-2.5 text-xs text-muted-foreground">
              <VideoOff size={14} aria-hidden="true" />
              Camera released
            </div>
          </div>
        )}

        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Microphone
          </span>
          <select
            value={selectedMicrophone?.deviceId ?? ""}
            disabled={locked || microphones.length === 0}
            onChange={(event) => handleMicrophoneChange(event.target.value)}
            className={SELECT_CLASS}
          >
            {microphones.length === 0 ? <option value="">No microphone found</option> : null}
            {microphones.map((device, index) => (
              <option key={device.deviceId || `microphone-${index}`} value={device.deviceId}>
                {deviceLabel(device, index, "Microphone")}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={audioProcessing}
          disabled={locked}
          onClick={handleAudioProcessingToggle}
          className="inline-flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-55"
        >
          <span
            aria-hidden="true"
            className={cn(
              "relative h-4.5 w-8 rounded-full border transition-colors",
              audioProcessing ? "border-primary bg-primary" : "border-input bg-muted",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 left-0.5 size-3 rounded-full bg-background shadow-sm transition-transform",
                audioProcessing && "translate-x-3.5",
              )}
            />
          </span>
          <span className="font-medium text-foreground">Clean audio</span>
          <span className="hidden sm:inline">Echo cancellation, noise suppression & auto gain</span>
        </button>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Mic size={12} aria-hidden="true" />
          Preview stays muted on this window
        </span>
      </div>

      <div className="space-y-4 border-t border-border pt-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Incoming source
            </p>
            <div
              role="group"
              aria-label="Incoming source"
              className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/40 p-1"
            >
              {INPUT_MODE_OPTIONS.map((option) => {
                const isSelected = inputMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={locked}
                    onClick={() => onInputModeChange(option.value)}
                    className={cn(
                      "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60",
                      isSelected
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.value === "audio_video" ? (
                      <Video size={13} aria-hidden="true" />
                    ) : (
                      <AudioLines size={13} aria-hidden="true" />
                    )}
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
              {inputMode === "audio_video"
                ? "Camera plus microphone is recorded as WebM and sent to the engine."
                : "Microphone only. The camera is not opened and output locks to audio."}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Translated output
            </p>
            <div
              role="group"
              aria-label="Translated output mode"
              className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/40 p-1"
            >
              {OUTPUT_MODE_OPTIONS.map((option) => {
                const isSelected = effectiveOutputMode === option.value;
                const isOptionDisabled =
                  locked || (inputMode === "audio" && option.value === "audio_video");
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={isOptionDisabled}
                    onClick={() => onOutputModeChange(option.value)}
                    className={cn(
                      "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-45",
                      isSelected
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <label
                htmlFor="stream-buffer-seconds"
                className="text-xs font-semibold text-foreground"
              >
                Delay buffer
              </label>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                Playback starts once this much translated content is queued ({MIN_BUFFER_SECONDS}–
                {MAX_BUFFER_SECONDS} seconds).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {BUFFER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={locked}
                    aria-pressed={bufferSeconds === preset}
                    onClick={() => selectBufferPreset(preset)}
                    className={cn(
                      "h-8 rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-55",
                      bufferSeconds === preset
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {bufferPresetLabel(preset)}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5" htmlFor="stream-buffer-seconds">
                <input
                  id="stream-buffer-seconds"
                  type="number"
                  inputMode="numeric"
                  min={MIN_BUFFER_SECONDS}
                  max={MAX_BUFFER_SECONDS}
                  step={1}
                  value={bufferDraft}
                  disabled={locked}
                  onChange={(event) => handleBufferDraftChange(event.target.value)}
                  onBlur={handleBufferBlur}
                  aria-invalid={!isBufferDraftValid}
                  className={cn(
                    "h-8 w-20 rounded-lg border bg-background px-2.5 text-right text-xs font-medium tabular-nums text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60",
                    isBufferDraftValid ? "border-input" : "border-destructive",
                  )}
                />
                <span className="text-[11px] text-muted-foreground">sec</span>
              </label>
            </div>
          </div>
          {isBufferDraftValid ? (
            <p className="mt-2 text-[11px] text-muted-foreground">
              Current delay: <span className="font-medium text-foreground">{formatDuration(bufferSeconds)}</span>
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-destructive">
              Enter a whole number between {MIN_BUFFER_SECONDS} and {MAX_BUFFER_SECONDS} seconds.
            </p>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
