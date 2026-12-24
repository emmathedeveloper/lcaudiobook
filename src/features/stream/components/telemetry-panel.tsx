import { Activity, Clock3, Layers, Loader2, MessageSquareText } from "lucide-react";
import type { StreamStatus } from "@shared/live-stream";
import {
  describeStreamPhase,
  formatDuration,
  formatMilliseconds,
  isInputStreamStillDraining,
} from "@src/features/stream/lib/format";
import { cn } from "@src/lib/utils";
import {
  selectLiveStatus,
  selectSessionPhase,
  useLiveStreamStore,
} from "@src/features/stream/stores/live-stream-store";
import { useStreamMonitorStore } from "@src/features/stream/stores/stream-monitor-store";
import { SectionCard, StatusPill } from "./primitives";

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function describeMode(status: StreamStatus): string {
  if (!status.input_mode && !status.output_mode) {
    return "—";
  }
  const input = status.input_mode === "audio" ? "Audio in" : "Camera + mic in";
  const output = status.output_mode === "audio" ? "audio out" : "translated video out";
  return `${input} → ${output}`;
}

type StatTileProps = {
  label: string;
  value: string;
  hint: string;
};

function StatTile({ label, value, hint }: StatTileProps) {
  return (
    <div className="rounded-xl border border-border bg-muted/25 px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold leading-none tabular-nums tracking-tight text-foreground">
        {value}
      </p>
      <p className="mt-1.5 text-[10px] leading-3.5 text-muted-foreground">{hint}</p>
    </div>
  );
}

export function TelemetryPanel() {
  const status = useLiveStreamStore(selectLiveStatus);
  const phase = useLiveStreamStore(selectSessionPhase);
  const statusConnected = useStreamMonitorStore((state) => state.statusConnected);
  const isActive = status?.active === true;
  const isDraining = isInputStreamStillDraining(status);
  const isBuffering = isActive && status.playback_ready === false;
  const hasOutputProgress =
    Boolean(status) &&
    (isActive || phase === "ended") &&
    !isBuffering &&
    Boolean(status && (isActive || status.total_duration_ms > 0));
  const totalDurationMs = status?.total_duration_ms ?? 0;
  const outputClockMs = status?.output_clock_ms ?? 0;
  const bufferSeconds = status?.buffer_seconds ?? 0;
  const bufferRemaining = status?.buffer_remaining_sec ?? 0;

  const bufferProgress = clampProgress(
    1 - bufferRemaining / Math.max(1, bufferSeconds),
  );
  const outputProgress = clampProgress(outputClockMs / Math.max(1, totalDurationMs));

  const phaseLabel = status
    ? describeStreamPhase(status)
    : phase === "idle"
      ? "Waiting for a session"
      : "Waiting for telemetry";

  return (
    <SectionCard
      title="Session monitor"
      description="Live clocks, delay buffer countdown, and engine telemetry."
      icon={Activity}
      action={
        <StatusPill
          tone={statusConnected ? "success" : phase === "idle" ? "neutral" : "warning"}
          dot
          pulse={!statusConnected && phase !== "idle"}
        >
          {statusConnected
            ? "Telemetry live"
            : phase === "idle"
              ? "Telemetry idle"
              : "Telemetry offline"}
        </StatusPill>
      }
      bodyClassName="space-y-3.5"
    >
      {isDraining && status ? (
        <div
          role="status"
          className="rounded-xl border border-warning/25 bg-warning/[0.07] px-3 py-2.5"
        >
          <div className="flex items-start gap-2.5">
            <Loader2
              size={15}
              className="mt-0.5 shrink-0 animate-spin text-warning"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold leading-4 text-foreground">
                Input stream still in memory
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                {status.playback_ready
                  ? "New input has stopped. The output window is finishing the remaining buffered timeline."
                  : "New input has stopped. The buffered content is being prepared for output playback."}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      <div className="rounded-2xl border border-border bg-foreground px-4 py-4 text-background">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-background/60">
            Output clock
          </span>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-background/65">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                status?.paused
                  ? "bg-warning"
                  : isActive
                    ? "animate-pulse bg-success"
                    : "bg-background/35",
              )}
            />
            {phaseLabel}
          </span>
        </div>
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
            {status ? formatMilliseconds(outputClockMs) : "--:--"}
          </span>
          <span className="font-mono text-xs tabular-nums text-background/60">
            {status && totalDurationMs > 0
              ? `/ ${formatMilliseconds(totalDurationMs)}`
              : status
                ? "/ 00:00"
                : "/ --:--"}
          </span>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3 text-[11px] text-background/65">
          <span className="inline-flex items-center gap-1.5">
            <Clock3 size={12} aria-hidden="true" />
            Input {status ? formatMilliseconds(status.input_clock_ms) : "--:--"}
          </span>
          <span>
            {status && status.buffer_seconds > 0
              ? `Delay ${formatDuration(status.buffer_seconds)}`
              : "Delay —"}
          </span>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-background px-3 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-foreground">
            {isBuffering ? "Delay buffer countdown" : "Output timeline"}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {isBuffering
              ? `${formatDuration(bufferRemaining)} left`
              : hasOutputProgress
                ? `${Math.round(outputProgress * 100)}%`
                : "—"}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(
            (isBuffering ? bufferProgress : hasOutputProgress ? outputProgress : 0) * 100,
          )}
          aria-label={isBuffering ? "Delay buffer progress" : "Output timeline progress"}
          className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500 ease-out",
              isBuffering
                ? "bg-info"
                : status?.paused
                  ? "bg-warning"
                  : status?.ending || isDraining
                    ? "bg-info"
                    : "bg-success",
            )}
            style={{
              width: `${Math.round(
                (isBuffering ? bufferProgress : hasOutputProgress ? outputProgress : 0) * 100,
              )}%`,
            }}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          {isBuffering
            ? `Playback starts when ${formatDuration(bufferSeconds)} of translated content is queued, or when you start playback now.`
            : hasOutputProgress
              ? phase === "ended"
                ? "Session complete. Save the exports from the panel on the right or start a new session."
                : status?.paused
                  ? "Output and buffer clocks are paused. Resume from Session control."
                  : isDraining
                    ? "Playing out the remaining buffer toward the end of the recording."
                    : "The output window is playing the delayed translated stream from the start."
              : "Start a live session to fill the delay buffer and monitor the output timeline."}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <StatTile
          label="HLS segments"
          value={String(status?.hls_segments ?? 0)}
          hint={status?.hls_finished ? "Playlist finished" : "4-second chunks"}
        />
        <StatTile
          label="Utterances"
          value={String(status?.utterances_detected ?? 0)}
          hint="Speech segments detected"
        />
        <StatTile
          label="Captions"
          value={String(status?.captions_count ?? 0)}
          hint="Synced captions emitted"
        />
        <StatTile
          label="Total length"
          value={status ? formatDuration(totalDurationMs / 1000) : "--:--"}
          hint="Buffered output timeline"
        />
      </div>

      {status && (isActive || phase === "ended") ? (
        <dl className="space-y-1.5 rounded-xl border border-border bg-muted/25 px-3 py-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Session</dt>
            <dd className="truncate font-mono text-foreground">
              {status.session_id ? status.session_id : "—"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">Pipeline</dt>
            <dd className="truncate text-right text-foreground">{describeMode(status)}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Exports</dt>
            <dd className="inline-flex items-center gap-1.5 text-foreground">
              {status.export_ready ? (
                <>
                  <Layers size={12} aria-hidden="true" />
                  Ready{status.export_ext ? ` (.${status.export_ext})` : ""}
                </>
              ) : (
                <>
                  <MessageSquareText size={12} aria-hidden="true" />
                  Not ready yet
                </>
              )}
            </dd>
          </div>
        </dl>
      ) : null}
    </SectionCard>
  );
}
