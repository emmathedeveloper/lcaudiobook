import { AlertCircle, Languages, Loader2, RefreshCw } from "lucide-react";
import {
  SPEAKING_RATE_OPTIONS,
  TTS_BACKEND_OPTIONS,
} from "@shared/live-stream";
import type { TtsSettingsController } from "@src/hooks/use-tts-settings";
import { formatRate } from "@src/lib/live-stream/format";
import { cn } from "@src/lib/utils";
import { SectionCard, StatusPill } from "./primitives";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60";

function rateLabel(rate: number): string {
  if (rate === 1) {
    return "1× · Natural";
  }
  return `${formatRate(rate)} · ${rate < 1 ? "Slower" : "Faster"}`;
}

function FieldSkeleton() {
  return (
    <div className="space-y-2">
      <div className="h-3 w-24 animate-pulse rounded-full bg-muted" />
      <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
    </div>
  );
}

type LanguagePanelProps = {
  tts: TtsSettingsController;
  engineReady: boolean;
};

export function LanguagePanel({ tts, engineReady }: LanguagePanelProps) {
  const isBusy = tts.isLoading || tts.isUpdating;
  const controlsDisabled = !engineReady || isBusy || tts.backend === null;
  const hasSettings = tts.backend !== null;
  const rateOptions = Array.from(
    new Set<number>([...SPEAKING_RATE_OPTIONS, tts.speakingRate]),
  ).sort((left, right) => left - right);
  const hasCurrentLanguage = tts.languages.some(
    (language) => language.nllb === tts.targetLang,
  );

  return (
    <SectionCard
      title="Translation & voice"
      description="Pick the voice engine, target language, and speaking pace. Changes apply from the next sentence, even mid-stream."
      icon={Languages}
      action={
        <>
          {tts.isUpdating ? (
            <StatusPill tone="info" dot pulse>
              Applying
            </StatusPill>
          ) : tts.isLoading ? (
            <StatusPill tone="info" dot pulse>
              Loading
            </StatusPill>
          ) : null}
          <button
            type="button"
            onClick={() => void tts.reload()}
            disabled={!engineReady || isBusy}
            aria-label="Reload translation and voice settings"
            title="Reload settings"
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </>
      }
      bodyClassName="space-y-3.5"
    >
      {tts.error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-destructive"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-[11px] leading-relaxed">{tts.error}</p>
          </div>
          <button
            type="button"
            onClick={() => void tts.reload()}
            disabled={!engineReady || isBusy}
            className="shrink-0 text-[11px] font-semibold underline-offset-2 hover:underline disabled:opacity-50"
          >
            Try again
          </button>
        </div>
      ) : null}

      {!hasSettings && tts.isLoading ? (
        <div className="space-y-4">
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
      ) : null}

      {!hasSettings && !tts.isLoading ? (
        <div className="flex min-h-[136px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-5 text-center">
          {engineReady ? (
            <>
              <p className="text-xs font-medium text-foreground">
                Voice settings could not be loaded
              </p>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                Make sure the translation and TTS engine is online, then reload the settings.
              </p>
              <button
                type="button"
                onClick={() => void tts.reload()}
                disabled={isBusy}
                className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw size={13} aria-hidden="true" />
                Reload settings
              </button>
            </>
          ) : (
            <>
              <Languages size={20} className="text-muted-foreground" aria-hidden="true" />
              <p className="text-xs font-medium text-foreground">
                Voice settings load with the engines
              </p>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                Start the streaming engines to choose a translation target and speech voice.
              </p>
            </>
          )}
        </div>
      ) : null}

      {hasSettings ? (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Voice engine
            </span>
            <select
              value={tts.backend ?? ""}
              disabled={controlsDisabled}
              onChange={(event) => {
                const option = TTS_BACKEND_OPTIONS.find(
                  (candidate) => candidate.id === event.target.value,
                );
                if (option) {
                  void tts.changeBackend(option.id);
                }
              }}
              className={SELECT_CLASS}
            >
              {TTS_BACKEND_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Target language
              </span>
              {tts.isUpdating ? (
                <Loader2 size={12} className="animate-spin text-muted-foreground" aria-hidden="true" />
              ) : null}
            </span>
            <select
              value={tts.targetLang}
              disabled={controlsDisabled || tts.languages.length === 0}
              onChange={(event) => void tts.changeLanguage(event.target.value)}
              className={SELECT_CLASS}
            >
              {!hasCurrentLanguage && tts.targetLang ? (
                <option value={tts.targetLang}>{tts.targetLang} (current)</option>
              ) : null}
              {tts.languages.length === 0 ? (
                <option value="">No installed voices for this engine</option>
              ) : null}
              {tts.languages.map((language) => (
                <option key={language.nllb} value={language.nllb}>
                  {language.name}
                </option>
              ))}
            </select>
            <span className="text-[11px] leading-relaxed text-muted-foreground">
              Switching the voice engine selects an installed default language for that backend.
            </span>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Speaking rate
            </span>
            <select
              value={String(tts.speakingRate)}
              disabled={controlsDisabled || !tts.targetLang}
              onChange={(event) => {
                const nextRate = Number(event.target.value);
                if (Number.isFinite(nextRate)) {
                  void tts.changeSpeakingRate(nextRate);
                }
              }}
              className={SELECT_CLASS}
            >
              {rateOptions.map((rate) => (
                <option key={rate} value={String(rate)}>
                  {rateLabel(rate)}
                </option>
              ))}
            </select>
          </label>

          <div
            className={cn(
              "flex items-center gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground",
              !engineReady && "opacity-60",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isBusy ? "animate-pulse bg-info" : "bg-success",
              )}
            />
            {isBusy
              ? "Sending the updated settings to the translation engine…"
              : engineReady
                ? "Changes go live immediately and apply to the next sentence entering the buffer."
                : "Start the engines to edit translation and voice settings."}
          </div>
        </>
      ) : null}
    </SectionCard>
  );
}
