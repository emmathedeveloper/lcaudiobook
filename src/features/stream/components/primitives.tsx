import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@src/lib/utils";

export type StatusTone = "neutral" | "success" | "warning" | "info" | "danger";

const PILL_TONES: Record<StatusTone, string> = {
  neutral: "border-border bg-muted/70 text-muted-foreground",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/25 bg-warning/10 text-warning",
  info: "border-info/25 bg-info/10 text-info",
  danger: "border-destructive/25 bg-destructive/10 text-destructive",
};

type StatusPillProps = {
  tone?: StatusTone;
  children: ReactNode;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
};

export function StatusPill({
  tone = "neutral",
  children,
  dot = false,
  pulse = false,
  className,
}: StatusPillProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
        PILL_TONES[tone],
        className,
      )}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full bg-current", pulse && "animate-pulse")}
        />
      ) : null}
      {children}
    </span>
  );
}

type SectionCardProps = {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
};

export function SectionCard({
  title,
  description,
  icon: Icon,
  action,
  children,
  className,
  bodyClassName,
}: SectionCardProps) {
  return (
    <section
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm",
        className,
      )}
    >
      <header className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          {Icon ? (
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
              <Icon size={16} aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold leading-5 tracking-tight">{title}</h2>
            {description ? (
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
            ) : null}
          </div>
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </header>
      <div className={cn("px-4 pb-4 sm:px-5 sm:pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}

type ToggleSwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description: string;
  icon: LucideIcon;
  disabled?: boolean;
};

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  icon: Icon,
  disabled = false,
}: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors outline-none",
        "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
        "disabled:cursor-not-allowed disabled:opacity-55",
        checked
          ? "border-primary/20 bg-primary/[0.04] hover:bg-primary/[0.07]"
          : "border-border bg-background hover:bg-muted/50",
      )}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors",
          checked ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground",
        )}
      >
        <Icon size={15} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold leading-4 text-foreground">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
          {description}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
          checked ? "border-primary bg-primary" : "border-input bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-3.5 rounded-full bg-background shadow-sm transition-transform duration-200",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

const BAR_HEIGHTS = [38, 62, 46, 82, 55, 94, 68, 44, 76, 52, 88, 60, 40, 72, 48, 64];

type EqualizerBarsProps = {
  active?: boolean;
  count?: number;
  className?: string;
  barClassName?: string;
};

export function EqualizerBars({
  active = true,
  count = 16,
  className,
  barClassName,
}: EqualizerBarsProps) {
  return (
    <div aria-hidden="true" className={cn("flex h-16 items-end gap-1", className)}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={cn("stream-eq-bar w-1.5 rounded-full bg-current", barClassName)}
          style={{
            height: `${BAR_HEIGHTS[index % BAR_HEIGHTS.length]}%`,
            animationDelay: `${(index % 7) * -0.13}s`,
            animationPlayState: active ? "running" : "paused",
          }}
        />
      ))}
    </div>
  );
}
