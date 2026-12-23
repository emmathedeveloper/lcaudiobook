import {
  Captions,
  Loader2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import type { StreamEngineState } from "@shared/live-stream";
import { Button } from "@src/components/ui/button";
import type {
  LiveStreamController,
  StartStreamOptions,
} from "@src/hooks/use-live-stream";
import { formatDuration } from "@src/lib/live-stream/format";
import { cn } from "@src/lib/utils";
import { SectionCard, StatusPill, ToggleSwitch, type StatusTone } from "./primitives";

type SessionBadge = {
  tone: StatusTone;
  label: string;
  dot?: boolean;
  pulse?: boolean;
};

function getSessionBadge(live: LiveStreamController): SessionBadge {
  if (live.phase === "starting") {
    return { tone: "info", label: "Starting", dot: true, pulse: true };
  }
  if (live.phase === "live") {
    if (live.isPaused) {
      return { tone: "warning", label: "Paused", dot: true };
    }
    if (live.status?.playback_ready) {
      return { tone: "success", label: "Output live", dot: true, pulse: true };
    }
    return { tone: "info", label: "Buffering", dot: true, pulse: true };
  }
  if (live.phase === "ending") {
    return { tone: "warning", label: "Finishing buffer", dot: true, pulse: true };
  }
  if (live.phase === "ended") {
    if (live.isDrainingOutput) {
      return { tone: "info", label: "Output draining", dot: true, pulse: true };
    }
    return { tone: "success", label: "Session complete", dot: true };
  }
  return { tone: "neutral", label: "Idle", dot: true };
}

const NOTICE_TONES: Record<"neutral" | "info" | "warning" | "success", string> = {
  neutral: "border-border bg-muted/40 text-muted-foreground",
  info: "border-info/20 bg-info/[0.06] text-info",
  warning: "border-warning/25 bg-warning/[0.07] text-warning",
  success: "border-success/25 bg-success/[0.07] text-success",
};

function SessionNotice({
  tone,
  icon,
  title,
  children,
  action,
}: {
  tone: "neutral" | "info" | "warning" | "success";
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between",
        NOTICE_TONES[tone],
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
        <div className="min-w-0">
          <p className="text-xs font-semibold leading-4 text-foreground">{title}</p>
          {children ? (
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{children}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

type SessionBarProps = {
  live: LiveStreamController;
  engine: StreamEngineState | null;
  startOptions: StartStreamOptions;
};

export function SessionBar({ live, engine, startOptions }: SessionBarProps) {
  const badge = getSessionBadge(live);
  const { actions } = live;

  const isEngineStarting = engine?.phase === "starting" || engine === null;
  const canStart =
    engine?.phase === "ready" && engine.readyToStream && live.phase === "idle" && !live.isResetting;
  const isSessionOpen =
    live.phase === "live" || live.phase === "ending" || live.phase === "ended";
  const modesDisabled =
    live.controlsPending !== null ||
    live.isResetting ||
    live.phase === "starting" ||
    live.phase === "ending" ||
    live.phase === "ended";
  const isDraining = live.isDrainingOutput;
  const status = live.status;

  const startButtonLabel = (() => {
    if (live.phase === "starting") {
      return "Starting live dubbing…";
    }
    if (engine?.phase === "error") {
      return "Engines need attention";
    }
    if (engine?.phase === "stopped") {
      return "Engines stopped";
    }
    if (isEngineStarting || (engine?.phase === "ready" && !engine.readyToStream)) {
      return "Preparing engines…";
    }
    return "Start live dubbing";
  })();

  const handleStart = () => {
    void actions.start(startOptions);
  };

  const handleStopNow = () => {
    const shouldStop =
      live.phase === "live" || live.phase === "starting"
        ? window.confirm(
            "Stop this session now? Any buffered translated content will be discarded and the exports will not be available.",
          )
        : true;
    if (shouldStop) {
      void actions.resetSession();
    }
  };

  const handleNewSession = () => {
    if (
      isDraining &&
      !window.confirm(
        "The output window is still finishing the buffered playback. Starting a new session will stop that playback. Continue?",
      )
    ) {
      return;
    }
    void actions.resetSession();
  };

  return (
    <SectionCard
      title="Session control"
      description="Arm modes before you go live, or switch them on the fly while the stream is running."
      icon={Play}
      action={
        <StatusPill tone={badge.tone} dot={badge.dot} pulse={badge.pulse}>
          {badge.label}
        </StatusPill>
      }
      bodyClassName="space-y-3.5"
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        <ToggleSwitch
          checked={live.musicMode}
          onChange={(nextValue) => void actions.toggleMusicMode(nextValue)}
          label="Music mode"
          description="Pass original audio through untouched; skip speech translation."
          icon={Music2}
          disabled={modesDisabled}
        />
        <ToggleSwitch
          checked={live.captionMode}
          onChange={(nextValue) => void actions.toggleCaptionMode(nextValue)}
          label="Caption mode"
          description="Stream synced original and translated captions to the output."
          icon={Captions}
          disabled={modesDisabled}
        />
      </div>

      {live.phase === "starting" ? (
        <SessionNotice
          tone="info"
          icon={<Loader2 size={15} className="animate-spin" aria-hidden="true" />}
          title="Preparing capture and stream session"
        >
          Opening the output window, configuring the engine, and connecting the media ingest.
        </SessionNotice>
      ) : null}

      {live.phase === "live" && live.isPaused ? (
        <SessionNotice
          tone="warning"
          title="Stream paused"
          icon={<Pause size={15} aria-hidden="true" />}
        >
          Capture and the engine clocks are frozen. Resume to continue from the exact pause point.
        </SessionNotice>
      ) : null}

      {live.phase === "live" && !live.isPaused && live.status && !live.status.playback_ready ? (
        <SessionNotice
          tone="info"
          title={`Buffering · ${formatDuration(live.status.buffer_remaining_sec)} until playback starts`}
          icon={<Loader2 size={15} className="animate-spin" aria-hidden="true" />}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={live.skipPending}
              onClick={() => void actions.skipBufferNow()}
              className="h-7 gap-1.5 bg-background/70"
            >
              {live.skipPending ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <SkipForward size={14} aria-hidden="true" />
              )}
              Start playback now
            </Button>
          }
        >
          The output window opens automatically once the delay buffer fills and translated segments
          are ready.
        </SessionNotice>
      ) : null}

      {live.phase === "live" && !live.status ? (
        <SessionNotice
          tone="neutral"
          icon={<Loader2 size={15} className="animate-spin" aria-hidden="true" />}
          title="Waiting for stream telemetry"
        >
          The engine is processing the first incoming media chunks.
        </SessionNotice>
      ) : null}

      {live.phase === "ending" ? (
        <SessionNotice
          tone="warning"
          icon={<Loader2 size={15} className="animate-spin" aria-hidden="true" />}
          title="Input stream still in memory"
          action={
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={live.isResetting}
              onClick={handleStopNow}
              className="h-7 gap-1.5"
            >
              <X size={14} aria-hidden="true" />
              Stop now
            </Button>
          }
        >
          Flushing the last sentences and finishing the HLS playlist. The output window keeps
          playing the remaining buffer until it completes.
        </SessionNotice>
      ) : null}

      {live.phase === "ended" ? (
        <SessionNotice
          tone={isDraining ? "info" : "success"}
          icon={
            isDraining ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <Square size={14} aria-hidden="true" />
            )
          }
          title={isDraining ? "Input stream still in memory" : "Session complete"}
        >
          {isDraining
            ? "The output window is finishing the remaining buffered content. Exports unlock as soon as the engine finishes finalizing."
            : live.canExport
              ? "The dubbed recording and caption files are ready in the export panel."
              : live.status && !live.status.active
                ? "The engine has reset the session. Save any available files or start a new session."
                : "Finalizing the recording and caption files for export."}
        </SessionNotice>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {live.phase === "idle" ? (
          <Button
            type="button"
            disabled={!canStart}
            onClick={handleStart}
            className="h-9 gap-2 px-3.5 text-xs font-semibold"
          >
            {isEngineStarting || live.isResetting ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <Play size={15} aria-hidden="true" />
            )}
            {live.isResetting ? "Resetting session…" : startButtonLabel}
          </Button>
        ) : null}

        {live.phase === "starting" ? (
          <Button type="button" disabled className="h-9 gap-2 px-3.5 text-xs font-semibold">
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            Starting live dubbing…
          </Button>
        ) : null}

        {live.phase === "live" ? (
          <>
            <Button
              type="button"
              variant={live.isPaused ? "default" : "outline"}
              disabled={live.pausePending || live.isResetting}
              onClick={() => void actions.togglePause(!live.isPaused)}
              className="h-9 gap-2 px-3.5 text-xs font-semibold"
            >
              {live.pausePending ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : live.isPaused ? (
                <Play size={15} aria-hidden="true" />
              ) : (
                <Pause size={15} aria-hidden="true" />
              )}
              {live.isPaused ? "Resume stream" : "Pause stream"}
            </Button>
            <Button
              type="button"
              disabled={live.pausePending || live.isResetting}
              onClick={() => void actions.endGracefully()}
              className="h-9 gap-2 px-3.5 text-xs font-semibold"
            >
              <Square size={14} fill="currentColor" aria-hidden="true" />
              End stream
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={live.isResetting}
              onClick={handleStopNow}
              className="h-9 gap-2 px-3.5 text-xs font-semibold"
            >
              {live.isResetting ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <X size={15} aria-hidden="true" />
              )}
              Stop now
            </Button>
          </>
        ) : null}

        {live.phase === "ending" ? (
          <Button type="button" disabled className="h-9 gap-2 px-3.5 text-xs font-semibold">
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            Finishing buffered output…
          </Button>
        ) : null}

        {live.phase === "ended" ? (
          <Button
            type="button"
            disabled={live.isResetting}
            onClick={handleNewSession}
            className="h-9 gap-2 px-3.5 text-xs font-semibold"
          >
            {live.isResetting ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw size={15} aria-hidden="true" />
            )}
            {live.isResetting ? "Resetting session…" : "New session"}
          </Button>
        ) : null}

        {status?.active === true && live.phase === "ending" && !status.playback_ready ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={live.skipPending}
            onClick={() => void actions.skipBufferNow()}
            className="h-9 gap-2 px-3 text-xs font-semibold"
          >
            {live.skipPending ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <SkipForward size={14} aria-hidden="true" />
            )}
            Start playback now
          </Button>
        ) : null}

        {live.phase === "idle" && !canStart ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {engine?.phase === "error"
              ? "Retry the streaming engines above before starting a session."
              : engine?.phase === "stopped"
                ? "Start the streaming engines below to unlock live dubbing."
                : "Live dubbing unlocks as soon as the speech and voice engines finish loading."}
          </p>
        ) : null}
      </div>

      {isSessionOpen && live.phase !== "ended" ? (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">End stream</span> finishes the last
          sentences and lets the buffered output play out.{" "}
          <span className="font-medium text-foreground">Stop now</span> discards the buffer.
        </p>
      ) : null}
    </SectionCard>
  );
}
