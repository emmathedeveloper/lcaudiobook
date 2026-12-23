import {
  AlertCircle,
  AlertTriangle,
  AudioLines,
  Loader2,
  MonitorPlay,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_BUFFER_SECONDS,
  type StreamInputMode,
  type StreamOutputMode,
} from "@shared/live-stream";
import { CaptionsPanel } from "@src/components/live-stream/captions-panel";
import { CapturePanel } from "@src/components/live-stream/capture-panel";
import { EnginePanel } from "@src/components/live-stream/engine-panel";
import { ExportPanel } from "@src/components/live-stream/export-panel";
import { LanguagePanel } from "@src/components/live-stream/language-panel";
import { StatusPill, type StatusTone } from "@src/components/live-stream/primitives";
import { SessionBar } from "@src/components/live-stream/session-bar";
import { TelemetryPanel } from "@src/components/live-stream/telemetry-panel";
import { Button } from "@src/components/ui/button";
import { useLiveStream, type StartStreamOptions } from "@src/hooks/use-live-stream";
import { useStreamEngine } from "@src/hooks/use-stream-engine";
import { useTtsSettings } from "@src/hooks/use-tts-settings";

function getHeaderBadge(
  engine: ReturnType<typeof useStreamEngine>["engine"],
  isRequesting: boolean,
): { tone: StatusTone; label: string; dot: boolean; pulse?: boolean } {
  if (engine?.phase === "ready") {
    return engine.readyToStream
      ? { tone: "success", label: "Engines ready", dot: true }
      : { tone: "warning", label: "Engines warming up", dot: true, pulse: true };
  }
  if (engine?.phase === "error") {
    return { tone: "danger", label: "Engine error", dot: true };
  }
  if (engine?.phase === "stopped") {
    return { tone: "neutral", label: "Engines stopped", dot: true };
  }
  if (!engine || engine.phase === "starting" || isRequesting) {
    return { tone: "info", label: "Starting engines", dot: true, pulse: true };
  }
  return { tone: "neutral", label: "Engines idle", dot: true };
}

export default function MainScreen() {
  const streamEngine = useStreamEngine();
  const engine = streamEngine.engine;
  const engineReady = engine?.phase === "ready";
  const live = useLiveStream(engine);
  const tts = useTtsSettings(engineReady === true);
  const { startPreview, isPreviewing, isAcquiring } = live.capture;

  const [inputMode, setInputMode] = useState<StreamInputMode>("audio_video");
  const [outputMode, setOutputMode] = useState<StreamOutputMode>("audio_video");
  const [bufferSeconds, setBufferSeconds] = useState(DEFAULT_BUFFER_SECONDS);

  const didAutoPreviewRef = useRef(false);
  useEffect(() => {
    if (didAutoPreviewRef.current) {
      return;
    }
    didAutoPreviewRef.current = true;
    void startPreview(true);
  }, [startPreview]);

  const headerBadge = getHeaderBadge(engine, streamEngine.isRequesting);
  const isEngineStarting =
    (engine === null && !streamEngine.actionError) || engine?.phase === "starting";
  const engineIssue =
    streamEngine.actionError ??
    (engine?.phase === "error" ? (engine.error ?? "The engine pipeline stopped unexpectedly.") : null);
  const sessionLocked = live.phase !== "idle" || live.isResetting;
  const engineSessionBusy = live.phase !== "idle" || live.isResetting || live.isDrainingOutput;

  const effectiveOutputMode: StreamOutputMode =
    inputMode === "audio" ? "audio" : outputMode;

  const startOptions = useMemo<StartStreamOptions>(
    () => ({
      inputMode,
      outputMode: effectiveOutputMode,
      bufferSeconds,
    }),
    [bufferSeconds, effectiveOutputMode, inputMode],
  );

  const handleInputModeChange = (nextMode: StreamInputMode) => {
    if (sessionLocked || nextMode === inputMode) {
      return;
    }
    setInputMode(nextMode);
    if (isPreviewing || isAcquiring) {
      void startPreview(nextMode === "audio_video");
    }
  };

  const handleOutputModeChange = (nextMode: StreamOutputMode) => {
    if (sessionLocked) {
      return;
    }
    setOutputMode(nextMode === "audio" ? "audio" : nextMode);
  };

  const handleBufferSecondsChange = (nextSeconds: number) => {
    if (sessionLocked) {
      return;
    }
    setBufferSeconds(nextSeconds);
  };

  const handleOpenOutputWindow = () => {
    void live.actions.openOutputWindow();
  };

  return (
    <div className="flex h-svh min-h-0 flex-col overflow-hidden bg-muted/25">
      <header className="shrink-0 border-b border-border bg-background">
        <div className="mx-auto flex h-16 w-full max-w-[1720px] items-center justify-between gap-3 px-4 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background shadow-sm">
              <AudioLines size={18} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold leading-5 tracking-tight">
                Live Dubbing Studio
              </h1>
              <p className="hidden truncate text-[11px] leading-4 text-muted-foreground sm:block">
                LCAudioBook <span className="mx-1 text-border">/</span> Real-time translation
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <StatusPill
              tone={headerBadge.tone}
              dot={headerBadge.dot}
              pulse={headerBadge.pulse}
              className="hidden px-2.5 py-1 sm:inline-flex"
            >
              {headerBadge.label}
            </StatusPill>
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenOutputWindow}
              className="h-9 gap-2 px-3.5 text-xs font-semibold"
            >
              <MonitorPlay size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Open output window</span>
              <span className="sm:hidden">Output</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1720px] flex-col gap-5 px-4 py-5 sm:px-5 lg:px-6">
          {isEngineStarting ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border border-info/20 bg-info/[0.06] px-4 py-3"
            >
              <Loader2
                size={16}
                className="mt-0.5 shrink-0 animate-spin text-info"
                aria-hidden="true"
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold text-foreground">Starting streaming engines…</span>{" "}
                Launching the speech, translation, voice, and streaming processes on localhost. The
                first activation can take 10–20 seconds while models load.
              </p>
            </div>
          ) : null}

          {engineIssue || live.localError ? (
            <div className="flex flex-col gap-2.5">
              {engineIssue ? (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-2xl border border-destructive/25 bg-destructive/[0.06] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertTriangle
                      size={16}
                      className="mt-0.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-destructive">Engine pipeline notice</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                        {engineIssue}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={streamEngine.isRequesting || engine?.phase === "starting"}
                      onClick={() => void streamEngine.startEngine()}
                      className="h-8 gap-1.5 px-3 text-xs font-semibold"
                    >
                      {streamEngine.isRequesting ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw size={14} aria-hidden="true" />
                      )}
                      Retry engines
                    </Button>
                    {streamEngine.actionError && engine?.phase !== "error" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={streamEngine.clearActionError}
                        className="h-8 px-3 text-xs font-semibold"
                      >
                        Dismiss
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {live.localError ? (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/[0.06] px-4 py-3.5"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertCircle
                      size={16}
                      className="mt-0.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-destructive">Stream notice</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                        {live.localError}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={live.actions.clearError}
                    className="shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold text-destructive underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="flex min-w-0 flex-col gap-5">
              <CapturePanel
                capture={live.capture}
                inputMode={inputMode}
                outputMode={outputMode}
                bufferSeconds={bufferSeconds}
                onInputModeChange={handleInputModeChange}
                onOutputModeChange={handleOutputModeChange}
                onBufferSecondsChange={handleBufferSecondsChange}
                locked={sessionLocked}
                status={live.status}
              />

              <SessionBar live={live} engine={engine} startOptions={startOptions} />

              <CaptionsPanel
                captions={live.captions}
                activeCaption={live.activeCaption}
                captionMode={live.captionMode}
                captionsConnected={live.captionsConnected}
                sessionPhase={live.phase}
              />
            </div>

            <aside className="flex min-w-0 flex-col gap-5">
              <TelemetryPanel
                status={live.status}
                phase={live.phase}
                statusConnected={live.statusConnected}
              />
              <LanguagePanel tts={tts} engineReady={engineReady === true} />
              <ExportPanel
                phase={live.phase}
                canExport={live.canExport}
                status={live.status}
                fallbackOutputMode={effectiveOutputMode}
              />
              <EnginePanel
                engine={engine}
                isRequesting={streamEngine.isRequesting}
                isSessionBusy={engineSessionBusy}
                onStart={() => void streamEngine.startEngine()}
                onStop={() => void streamEngine.stopEngine()}
              />
            </aside>
          </div>

          <footer className="flex flex-col gap-1 pb-1 text-[11px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span>LumenCoreLabs · LCAudioBook Live Dubbing Studio</span>
            <span>
              Engines run privately on 127.0.0.1 · Translated playback opens in its own output
              window
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}
