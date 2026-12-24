import { Captions, MessageSquareText } from "lucide-react";
import { useEffect, useRef } from "react";
import type { StreamCaption } from "@shared/live-stream";
import { formatMilliseconds } from "@src/features/stream/lib/format";
import { cn } from "@src/lib/utils";
import { selectCaptionMode, selectSessionPhase, useLiveStreamStore } from "@src/features/stream/stores/live-stream-store";
import { selectActiveCaption, useStreamMonitorStore } from "@src/features/stream/stores/stream-monitor-store";
import { SectionCard, StatusPill } from "./primitives";

function isSameCaption(left: StreamCaption, right: StreamCaption): boolean {
  if (left.source_id && right.source_id) {
    return left.source_id === right.source_id;
  }
  return left.index === right.index && left.start_ms === right.start_ms;
}

export function CaptionsPanel() {
  const captions = useStreamMonitorStore((state) => state.captions);
  const activeCaption = useStreamMonitorStore(selectActiveCaption);
  const captionsConnected = useStreamMonitorStore((state) => state.captionsConnected);
  const captionMode = useLiveStreamStore(selectCaptionMode);
  const sessionPhase = useLiveStreamStore(selectSessionPhase);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [captions.length]);

  const onAirCaption = captionMode ? activeCaption : null;
  const isSessionRunning =
    sessionPhase === "live" || sessionPhase === "ending" || sessionPhase === "ended";

  return (
    <SectionCard
      title="Synced captions"
      description="Captions arrive on their own timeline and are never burned into the video frames."
      icon={Captions}
      action={
        <StatusPill tone={captionsConnected ? "success" : "neutral"} dot pulse={!captionsConnected}>
          {captionsConnected ? "Caption feed live" : "Caption feed offline"}
        </StatusPill>
      }
      bodyClassName="space-y-4"
    >
      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Now on output
          </span>
          <StatusPill tone={captionMode ? "success" : "neutral"} dot>
            {captionMode ? "Caption mode on" : "Caption mode off"}
          </StatusPill>
        </div>

        {!captionMode ? (
          <div className="mt-4 flex min-h-[92px] flex-col items-center justify-center gap-2 text-center">
            <MessageSquareText size={20} className="text-muted-foreground" aria-hidden="true" />
            <p className="text-xs font-medium text-foreground">Captions are muted for this session</p>
            <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground">
              {sessionPhase === "idle"
                ? "Turn Caption mode back on in Session control to stream synced captions to the output window."
                : "Turn Caption mode on in Session control to resume emitting synced captions from the next sentence."}
            </p>
          </div>
        ) : onAirCaption ? (
          <div className="mt-3 space-y-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Original
              </p>
              <p
                dir="auto"
                className="mt-0.5 text-xs leading-relaxed text-muted-foreground"
              >
                {onAirCaption.source_text}
              </p>
            </div>
            <div className="border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Translated
                </p>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  {formatMilliseconds(onAirCaption.start_ms)} –{" "}
                  {formatMilliseconds(onAirCaption.end_ms)}
                </span>
              </div>
              <p
                dir="auto"
                className="mt-1 text-base font-semibold leading-snug tracking-tight text-foreground sm:text-lg"
              >
                {onAirCaption.translated_text}
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex min-h-[92px] flex-col items-center justify-center gap-2 text-center">
            <MessageSquareText size={20} className="text-muted-foreground" aria-hidden="true" />
            <p className="text-xs font-medium text-foreground">
              {captions.length > 0 && isSessionRunning
                ? "No caption at the current output position"
                : isSessionRunning
                  ? "Waiting for the first translated sentence"
                  : "Captions will appear when a live session starts"}
            </p>
            <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground">
              {isSessionRunning
                ? "Each caption appears here when the delayed output clock reaches its start time."
                : "Start live dubbing to watch the original and translated text stay in step with the output window."}
            </p>
          </div>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-foreground">Caption transcript</h3>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {captions.length} {captions.length === 1 ? "caption" : "captions"}
          </span>
        </div>
        {captions.length === 0 ? (
          <div className="flex min-h-[72px] items-center justify-center rounded-xl border border-dashed border-border bg-background px-4 py-4 text-center">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              No captions yet. Translated sentences collect here in timeline order.
            </p>
          </div>
        ) : (
          <div
            ref={listRef}
            className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border bg-muted/20 p-2"
          >
            {captions.map((caption) => {
              const isActive = onAirCaption
                ? isSameCaption(caption, onAirCaption)
                : false;
              return (
                <article
                  key={
                    caption.source_id ||
                    `${caption.index}:${caption.start_ms}:${caption.end_ms}`
                  }
                  className={cn(
                    "rounded-xl border px-3 py-2.5 transition-colors",
                    isActive
                      ? "border-primary/25 bg-background shadow-sm"
                      : "border-transparent bg-background/70",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {formatMilliseconds(caption.start_ms)} –{" "}
                      {formatMilliseconds(caption.end_ms)}
                    </span>
                    {isActive ? (
                      <StatusPill tone="success" dot pulse>
                        On output
                      </StatusPill>
                    ) : (
                      <span className="text-[10px] tabular-nums text-muted-foreground">
                        #{caption.index}
                      </span>
                    )}
                  </div>
                  <p
                    dir="auto"
                    className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground"
                  >
                    {caption.source_text}
                  </p>
                  <p
                    dir="auto"
                    className="mt-1 text-sm font-medium leading-snug text-foreground"
                  >
                    {caption.translated_text}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </SectionCard>
  );
}
