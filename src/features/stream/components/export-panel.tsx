import {
  AlertCircle,
  Check,
  Download,
  FileText,
  Film,
  Loader2,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { StreamExportKind, StreamOutputMode } from "@shared/live-stream";
import { Button } from "@src/components/ui/button";
import { cn } from "@src/lib/utils";
import {
  selectCanExport,
  selectLiveStatus,
  selectSessionPhase,
  useLiveStreamStore,
} from "@src/features/stream/stores/live-stream-store";
import { SectionCard, StatusPill, type StatusTone } from "./primitives";

type SavedExportState = {
  kind: StreamExportKind;
  savedPath: string;
};

function filenameFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

type ExportPanelProps = {
  fallbackOutputMode: StreamOutputMode;
};

export function ExportPanel({ fallbackOutputMode }: ExportPanelProps) {
  const phase = useLiveStreamStore(selectSessionPhase);
  const canExport = useLiveStreamStore(selectCanExport);
  const status = useLiveStreamStore(selectLiveStatus);
  const [pendingKind, setPendingKind] = useState<StreamExportKind | null>(null);
  const [lastSaved, setLastSaved] = useState<SavedExportState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (phase === "idle" || phase === "starting") {
      setLastSaved(null);
      setError(null);
    }
  }, [phase]);

  useEffect(() => {
    const sessionId = status?.session_id ?? null;
    if (!sessionId) {
      return;
    }
    setLastSaved(null);
    setError(null);
  }, [status?.session_id]);

  const isEnded = phase === "ended";
  const isLocked = pendingKind !== null;
  const isDisabled = !canExport || isLocked;

  const exportExt = (
    status?.export_ext ??
    (status?.output_mode === "audio"
      ? "wav"
      : status?.output_mode === "audio_video"
        ? "mp4"
        : fallbackOutputMode === "audio"
          ? "wav"
          : "mp4")
  ).toLowerCase();
  const mediaFormat = exportExt === "wav" ? "WAV" : "MP4";
  const mediaDescription =
    mediaFormat === "WAV"
      ? "Translated audio with natural silences"
      : "Translated video + remapped audio";

  const badge: { tone: StatusTone; label: string; dot: boolean; pulse?: boolean } = canExport
    ? { tone: "success", label: "Files ready", dot: true }
    : isEnded || phase === "ending"
      ? { tone: "info", label: "Finalizing", dot: true, pulse: true }
      : { tone: "neutral", label: "Locked", dot: true };

  const helperText = canExport
    ? "Exports are ready. Save the dubbed recording and either caption track."
    : phase === "ending"
      ? "Waiting for the engine to flush the last sentences before the recording and captions can be saved."
      : isEnded
        ? status?.active === false
          ? "This session has been reset. Start a new session to create new exports."
          : "The engine is finalizing the export files. The save buttons unlock as soon as they are ready."
        : phase === "starting"
          ? "Exports become available after you end the session gracefully."
          : "End a session gracefully to unlock the dubbed MP4/WAV and SRT caption exports.";

  const handleSave = async (kind: StreamExportKind): Promise<void> => {
    const bridge = window.lcaudio?.stream;
    if (!bridge) {
      setError("The live-stream bridge is unavailable. Restart the application and try again.");
      return;
    }
    setPendingKind(kind);
    setError(null);
    try {
      const result = await bridge.saveExport(kind);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (result.data) {
        setLastSaved({ kind, savedPath: result.data.savedPath });
      }
    } catch (saveError) {
      console.error("[live-stream] Export save IPC failed:", saveError);
      setError("The export could not be saved. Please try again.");
    } finally {
      setPendingKind(null);
    }
  };

  const renderActionIcon = (kind: StreamExportKind) => {
    if (pendingKind === kind) {
      return <Loader2 size={14} className="animate-spin" aria-hidden="true" />;
    }
    return <Download size={14} aria-hidden="true" />;
  };

  return (
    <SectionCard
      title="Session exports"
      description="Save the final translated recording and synced caption files once the buffer is finalized."
      icon={Download}
      action={
        <StatusPill tone={badge.tone} dot={badge.dot} pulse={badge.pulse}>
          {badge.label}
        </StatusPill>
      }
      bodyClassName="space-y-3.5"
    >
      <p className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
        {helperText}
      </p>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-destructive"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-[11px] leading-relaxed">{error}</p>
        </div>
      ) : null}

      <div className="space-y-2">
        <Button
          type="button"
          disabled={isDisabled}
          onClick={() => void handleSave("media")}
          className={cn(
            "h-auto w-full justify-between gap-3 px-3.5 py-3 text-left whitespace-normal",
            !canExport && "border border-border bg-muted text-muted-foreground hover:bg-muted",
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg",
                canExport ? "bg-primary-foreground/10" : "bg-background/70",
              )}
            >
              <Film size={16} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold leading-4">
                Save dubbed {mediaFormat}
              </span>
              <span
                className={cn(
                  "mt-0.5 block text-[11px] font-normal leading-4",
                  canExport ? "text-primary-foreground/70" : "text-muted-foreground",
                )}
              >
                {mediaDescription}
              </span>
            </span>
          </span>
          <span className={cn(canExport ? "text-primary-foreground/80" : "text-muted-foreground")}>
            {renderActionIcon("media")}
          </span>
        </Button>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isDisabled}
            onClick={() => void handleSave("english-srt")}
            className="h-auto w-full flex-col items-start gap-1 px-3 py-2.5 text-left whitespace-normal"
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <FileText size={14} aria-hidden="true" />
                English SRT
              </span>
              {renderActionIcon("english-srt")}
            </span>
            <span className="text-[10px] font-normal leading-3.5 text-muted-foreground">
              Original transcript
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={isDisabled}
            onClick={() => void handleSave("translated-srt")}
            className="h-auto w-full flex-col items-start gap-1 px-3 py-2.5 text-left whitespace-normal"
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <FileText size={14} aria-hidden="true" />
                Translated SRT
              </span>
              {renderActionIcon("translated-srt")}
            </span>
            <span className="text-[10px] font-normal leading-3.5 text-muted-foreground">
              Target-language captions
            </span>
          </Button>
        </div>
      </div>

      {lastSaved ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-success/25 bg-success/[0.07] px-3 py-2.5">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
            <Check size={12} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold leading-4 text-foreground">Export saved</p>
            <p
              className="mt-0.5 truncate text-[11px] font-medium text-foreground"
              title={lastSaved.savedPath}
            >
              {filenameFromPath(lastSaved.savedPath)}
            </p>
            <p className="mt-0.5 break-all text-[10px] leading-relaxed text-muted-foreground">
              {lastSaved.savedPath}
            </p>
          </div>
        </div>
      ) : null}
    </SectionCard>
  );
}
