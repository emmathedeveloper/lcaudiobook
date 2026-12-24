import { AlertCircle, AudioWaveform, Loader2, RefreshCw } from "lucide-react";
import { useSttSettingsStore } from "@src/features/stream/stores/stt-settings-store";
import { useStreamEngineStore } from "@src/features/stream/stores/stream-engine-store";
import { cn } from "@src/lib/utils";
import { SectionCard, StatusPill } from "./primitives";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60";

function FieldSkeleton() {
  return (
    <div className="space-y-2">
      <div className="h-3 w-24 animate-pulse rounded-full bg-muted" />
      <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
    </div>
  );
}

export function SttPanel() {
  const sttOnline = useStreamEngineStore(
    (state) => state.engine?.phase === "ready" && state.engine.sttOnline === true,
  );
  const models = useSttSettingsStore((state) => state.models);
  const currentModelId = useSttSettingsStore((state) => state.currentModelId);
  const isLoading = useSttSettingsStore((state) => state.isLoading);
  const isUpdating = useSttSettingsStore((state) => state.isUpdating);
  const error = useSttSettingsStore((state) => state.error);
  const reload = useSttSettingsStore((state) => state.reload);
  const changeModel = useSttSettingsStore((state) => state.changeModel);

  const isBusy = isLoading || isUpdating;
  const hasSettings = models.length > 0 || currentModelId !== "";
  const controlsDisabled = !sttOnline || isBusy || !hasSettings;
  const selectedModel = models.find((model) => model.id === currentModelId) ?? null;
  const hasCurrentModel = selectedModel !== null;

  return (
    <SectionCard
      title="Speech-to-text"
      description="Choose the local transcription model for LCABS. Switching hot-reloads the model and applies from the next utterance, even mid-stream."
      icon={AudioWaveform}
      action={
        <>
          {isUpdating ? (
            <StatusPill tone="info" dot pulse>
              Switching
            </StatusPill>
          ) : isLoading ? (
            <StatusPill tone="info" dot pulse>
              Loading
            </StatusPill>
          ) : null}
          <button
            type="button"
            onClick={() => void reload()}
            disabled={!sttOnline || isBusy}
            aria-label="Reload speech-to-text models"
            title="Reload models"
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </>
      }
      bodyClassName="space-y-3.5"
    >
      {error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-destructive"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-[11px] leading-relaxed">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={!sttOnline || isBusy}
            className="shrink-0 text-[11px] font-semibold underline-offset-2 hover:underline disabled:opacity-50"
          >
            Try again
          </button>
        </div>
      ) : null}

      {!hasSettings && isLoading ? (
        <div className="space-y-4">
          <FieldSkeleton />
        </div>
      ) : null}

      {!hasSettings && !isLoading ? (
        <div className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-5 text-center">
          {sttOnline ? (
            <>
              <p className="text-xs font-medium text-foreground">
                Speech models could not be loaded
              </p>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                Make sure the speech-to-text engine is online, then reload the model list.
              </p>
              <button
                type="button"
                onClick={() => void reload()}
                disabled={isBusy}
                className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw size={13} aria-hidden="true" />
                Reload models
              </button>
            </>
          ) : (
            <>
              <AudioWaveform size={20} className="text-muted-foreground" aria-hidden="true" />
              <p className="text-xs font-medium text-foreground">
                Speech models load with the engines
              </p>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                Start the streaming engines to choose a speech-to-text model.
              </p>
            </>
          )}
        </div>
      ) : null}

      {hasSettings ? (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                STT model
              </span>
              {isUpdating ? (
                <Loader2
                  size={12}
                  className="animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
              ) : null}
            </span>
            <select
              value={currentModelId}
              disabled={controlsDisabled || models.length === 0}
              onChange={(event) => void changeModel(event.target.value)}
              className={SELECT_CLASS}
            >
              {!hasCurrentModel && currentModelId ? (
                <option value={currentModelId}>{currentModelId} (current)</option>
              ) : null}
              {models.length === 0 ? (
                <option value="">No installed STT models</option>
              ) : null}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </select>
            {selectedModel ? (
              <span className="text-[11px] leading-relaxed text-muted-foreground">
                {selectedModel.name}
              </span>
            ) : null}
          </label>

          <div
            className={cn(
              "flex items-center gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground",
              !sttOnline && "opacity-60",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isBusy ? "animate-pulse bg-info" : sttOnline ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            {isUpdating
              ? "Hot-reloading the selected speech model in LCABS…"
              : isLoading
                ? "Refreshing available speech models…"
                : sttOnline
                  ? "Model switches apply immediately to the next speech segment without restarting."
                  : "Start the engines to switch speech-to-text models."}
          </div>
        </>
      ) : null}
    </SectionCard>
  );
}
