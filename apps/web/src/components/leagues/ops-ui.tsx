import { Button } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { leagueOpsErrorMessage } from "@/lib/league-ops";

/** Shared building blocks for the roster, schedule and check-in tabs. */

/** Toast for a failed organizer action, with friendly copy per error code. */
export const toastOpsError = (error: unknown) =>
  toast.error(leagueOpsErrorMessage(error));

export const OpsCard = ({
  action,
  children,
  className,
  description,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  title: string;
}) => (
  <section
    className={cn(
      "border-border bg-card space-y-4 rounded-lg border p-5",
      className
    )}
  >
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h2 className="text-base font-bold">{title}</h2>
        {description ? (
          <p className="text-muted-foreground text-sm">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
    {children}
  </section>
);

export const OpsEmpty = ({ children }: { children: ReactNode }) => (
  <p className="border-border text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-sm">
    {children}
  </p>
);

export const OpsError = ({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) => (
  <div
    className="border-destructive/40 bg-destructive/10 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
    role="alert"
  >
    <span>
      {leagueOpsErrorMessage(error, "We couldn't load this. Try again.")}
    </span>
    {onRetry ? (
      <Button onClick={onRetry} size="sm" variant="outline">
        Retry
      </Button>
    ) : null}
  </div>
);

export const OpsLoading = ({ rows = 3 }: { rows?: number }) => (
  <div className="space-y-2" aria-busy="true">
    {Array.from({ length: rows }, (_, index) => (
      <div className="bg-muted h-12 animate-pulse rounded-lg" key={index} />
    ))}
  </div>
);

export const OpsStat = ({
  label,
  tone = "neutral",
  value,
}: {
  label: string;
  tone?: "neutral" | "primary";
  value: number | string;
}) => (
  <div
    className={cn(
      "bg-card rounded-lg border px-4 py-3",
      tone === "primary" ? "border-primary" : "border-border"
    )}
  >
    <p
      className={cn(
        "text-2xl font-bold tabular-nums",
        tone === "primary" && "text-primary"
      )}
    >
      {value}
    </p>
    <p className="text-muted-foreground text-xs font-medium">{label}</p>
  </div>
);

/** Initials avatar, or the player's photo when they have one. */
export const PlayerAvatar = ({
  image,
  name,
}: {
  image?: string | null;
  name: string;
}) =>
  image ? (
    <img
      alt=""
      className="border-border size-8 shrink-0 rounded-full border object-cover"
      src={image}
    />
  ) : (
    <span
      aria-hidden
      className="border-border bg-muted flex size-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold"
    >
      {(name.trim() || "?")
        .split(/\s+/u)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join("")}
    </span>
  );
