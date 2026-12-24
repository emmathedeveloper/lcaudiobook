import { Cpu, Loader2, Power, RefreshCw } from "lucide-react";
import type { StreamEngineState } from "@shared/live-stream";
import { Button } from "@src/components/ui/button";
import { cn } from "@src/lib/utils";
import {
  selectIsDrainingOutput,
  selectSessionPhase,
  useLiveStreamStore,
} from "@src/features/stream/stores/live-stream-store";
import { useStreamEngineStore } from "@src/features/stream/stores/stream-engine-store";
import { SectionCard, StatusPill, type StatusTone } from "./primitives";

type HealthTone = "ok" | "warn" | "bad" | "muted";

const HEALTH_DOTS: Record<HealthTone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  muted: "bg-muted-foreground/50",
};

function HealthRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: HealthTone;
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/25 px-2.5 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-foreground">
        <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", HEALTH_DOTS[tone])} />
        <span className="truncate">{value}</span>
      </p>
    </div>
  );
}

function getEngineBadge(engine: StreamEngineState | null): {
  tone: StatusTone;
  label: string;
  dot: boolean;
  pulse?: boolean;
} {
  if (!engine || engine.phase === "starting") {
    return { tone: "info", label: "Starting", dot: true, pulse: true };
  }
  if (engine.phase === "ready") {
    return engine.readyToStream
      ? { tone: "success", label: "Ready", dot: true }
      : { tone: "warning", label: "Not ready", dot: true, pulse: true };
  }
  if (engine.phase === "error") {
    return { tone: "danger", label: "Error", dot: true };
  }
  return { tone: "neutral", label: "Stopped", dot: true };
}

export function EnginePanel() {
  const engine = useStreamEngineStore((state) => state.engine);
  const isRequesting = useStreamEngineStore((state) => state.isRequesting);
  const startEngine = useStreamEngineStore((state) => state.startEngine);
  const stopEngine = useStreamEngineStore((state) => state.stopEngine);
  const livePhase = useLiveStreamStore(selectSessionPhase);
  const isResetting = useLiveStreamStore((state) => state.isResetting);
  const isDrainingOutput = useLiveStreamStore(selectIsDrainingOutput);
  const isSessionBusy = livePhase !== "idle" || isResetting || isDrainingOutput;
  const badge = getEngineBadge(engine);
  const isReady = engine?.phase === "ready";
  const isStarting = !engine || engine.phase === "starting" || isRequesting;
  const canStop = engine !== null && engine.phase !== "stopped" && engine.phase !== "starting";

  const sttTone: HealthTone =
    engine?.sttRequired === false
      ? "muted"
      : engine?.sttOnline
        ? engine.sttStreamMode
          ? "ok"
          : "warn"
        : isReady
          ? "bad"
          : "muted";
  const sttValue =
    engine?.sttRequired === false
      ? "Not required"
      : engine?.sttOnline
        ? engine.sttStreamMode
          ? "Online · stream mode"
          : "Online · stream off"
        : "Offline";

  const ttsTone: HealthTone = engine?.ttsOnline
    ? engine.ttsStreamMode
      ? "ok"
      : "warn"
    : isReady
      ? "bad"
      : "muted";
  const ttsValue = engine?.ttsOnline
    ? engine.ttsStreamMode
      ? "Online · stream mode"
      : "Online · stream off"
    : "Offline";

  const ffmpegTone: HealthTone =
    engine?.ffmpegAvailable === true ? "ok" : engine?.ffmpegAvailable === false ? "bad" : "muted";
  const ffmpegValue =
    engine?.ffmpegAvailable === true
      ? "Available"
      : engine?.ffmpegAvailable === false
        ? "Missing"
        : "Checking";

  const processTone: HealthTone =
    engine?.ownedByApp && engine.phase !== "stopped"
      ? "ok"
      : engine?.phase === "ready"
        ? "warn"
        : "muted";
  const processValue =
    engine?.ownedByApp && engine.phase !== "stopped"
      ? "Managed by app"
      : engine?.phase === "ready"
        ? "Reused instance"
        : "Not attached";

  return (
    <SectionCard
      title="Engine pipeline"
      description="LCAudioBook starts the speech, translation, and streaming engines privately on localhost."
      icon={Cpu}
      action={
        <StatusPill tone={badge.tone} dot={badge.dot} pulse={badge.pulse}>
          {badge.label}
        </StatusPill>
      }
      bodyClassName="space-y-3.5"
    >
      <div className="grid grid-cols-2 gap-2.5">
        <HealthRow label="STT · LCABS" value={sttValue} tone={sttTone} />
        <HealthRow label="TTS · LCABT" value={ttsValue} tone={ttsTone} />
        <HealthRow label="FFmpeg" value={ffmpegValue} tone={ffmpegTone} />
        <HealthRow label="Process" value={processValue} tone={processTone} />
      </div>

      {engine?.phase === "error" && engine.error ? (
        <p className="rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-destructive">
          {engine.error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {!isReady ? (
          <Button
            type="button"
            onClick={() => void startEngine()}
            disabled={
              isRequesting || !(engine?.phase === "error" || engine?.phase === "stopped")
            }
            className="h-8 gap-1.5 px-3 text-xs font-semibold"
          >
            {isStarting ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={14} aria-hidden="true" />
            )}
            {isStarting ? "Starting engines…" : engine?.phase === "error" ? "Retry engines" : "Start engines"}
          </Button>
        ) : null}

        {canStop && engine?.phase !== "stopped" ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => void stopEngine()}
            disabled={isRequesting || isSessionBusy}
            title={
              isSessionBusy
                ? "Finish or reset the live session before shutting down the engines."
                : "Stop the engines started by LCAudioBook."
            }
            className="h-8 gap-1.5 px-3 text-xs font-semibold"
          >
            {isRequesting ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <Power size={14} aria-hidden="true" />
            )}
            {isRequesting ? "Shutting down…" : "Shut down engines"}
          </Button>
        ) : null}
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {engine?.phase === "ready"
          ? engine.ownedByApp
            ? "Engines stay warm between sessions. Quitting the app stops the engine processes it launched."
            : "An LCABStream instance was already running, so LCAudioBook attached to it without taking ownership of its process."
          : engine?.phase === "error"
            ? "Retry to relaunch or reattach the engine pipeline. If an engine bundle is missing, extract it into resources/bundle."
            : engine?.phase === "stopped"
              ? "Engines were shut down manually. Start them here or restart the app."
              : "Starting LCABStream, then activating the speech and translation engines on ports 5023 and 5024."}
      </p>
    </SectionCard>
  );
}
