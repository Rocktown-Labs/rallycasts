import { PLATFORM_FEE_PERCENT_LABEL } from "@rallycaststv/env/platform-fees";
import { Building2, CalendarDays, Check, MapPin } from "lucide-react";

import type {
  FeeBreakdown,
  WizardBracketType,
  WizardEventType,
  WizardStep,
} from "@/lib/event-wizard";
import {
  bracketTypeLabels,
  eventTypeLabels,
  formatCents,
} from "@/lib/event-wizard";

export interface WizardPreviewProps {
  bracketType: WizardBracketType;
  capacity: number | null;
  courtLabels: string[];
  entryFeeCents: number;
  eventType: WizardEventType;
  fees: FeeBreakdown;
  hostName: string | null;
  name: string;
  placeName: string | null;
  ready: boolean;
  startsLabel: string | null;
  step: WizardStep;
  unlimited: boolean;
}

const StatCell = ({ label, value }: { label: string; value: string }) => (
  <div className="border-border bg-background rounded-lg border px-3 py-2">
    <p className="text-muted-foreground text-[11px] tracking-wide uppercase">
      {label}
    </p>
    <p className="truncate text-lg font-semibold tabular-nums">{value}</p>
  </div>
);

const DetailRow = ({
  icon: Icon,
  label,
  muted,
  value,
}: {
  icon: typeof MapPin;
  label: string;
  muted?: boolean;
  value: string;
}) => (
  <div className="flex items-start gap-3">
    <Icon className="text-primary mt-0.5 size-4 shrink-0" />
    <div className="min-w-0">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p
        className={`truncate text-sm ${muted ? "text-muted-foreground" : "font-semibold"}`}
      >
        {value}
      </p>
    </div>
  </div>
);

/** Sticky right-rail summary of the event being built. */
export const WizardPreview = ({
  bracketType,
  capacity,
  courtLabels,
  entryFeeCents,
  eventType,
  fees,
  hostName,
  name,
  placeName,
  ready,
  startsLabel,
  step,
  unlimited,
}: WizardPreviewProps) => {
  const isTournament = eventType === "tournament";
  let playersLabel = "—";
  if (unlimited) {
    playersLabel = "No limit";
  } else if (capacity !== null) {
    playersLabel = capacity.toLocaleString("en-US");
  }
  const paid = entryFeeCents > 0;

  return (
    <aside
      aria-label="Live event preview"
      className="grid gap-4 lg:sticky lg:top-[calc(var(--header-height)+1rem)]"
    >
      <div className="border-border bg-card overflow-hidden rounded-xl border">
        <div className="border-border grid gap-3 border-b p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs font-semibold tracking-[0.18em] uppercase">
              Live event preview
            </p>
            {ready ? (
              <span className="bg-primary text-primary-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold">
                <Check className="size-3" /> Ready
              </span>
            ) : (
              <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-xs tabular-nums">
                Step {step} of 3
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="bg-primary/10 border-primary text-primary rounded-md border px-2 py-0.5 text-xs font-semibold tracking-wide uppercase">
              {eventTypeLabels[eventType]}
            </span>
            {isTournament ? (
              <span className="border-border rounded-md border px-2 py-0.5 text-xs">
                {bracketTypeLabels[bracketType]}
              </span>
            ) : null}
          </div>
          <p
            className={`truncate text-xl font-bold ${name.trim() ? "" : "text-muted-foreground italic"}`}
          >
            {name.trim() ||
              `Untitled ${eventTypeLabels[eventType].toLowerCase()}`}
          </p>
        </div>
        <div className="grid gap-4 p-5">
          <DetailRow
            icon={Building2}
            label="Hosted by"
            muted={!hostName}
            value={hostName ?? "Choose a club on Step 2"}
          />
          <DetailRow
            icon={CalendarDays}
            label="Starts"
            muted={!startsLabel}
            value={startsLabel ?? "Pick a date on Step 2"}
          />
          <DetailRow
            icon={MapPin}
            label="Location"
            muted={!placeName}
            value={placeName ?? "Add a venue (optional for drafts)"}
          />
          {courtLabels.length > 0 ? (
            <p className="text-muted-foreground -mt-2 truncate pl-7 text-xs">
              {courtLabels.join(" · ")}
            </p>
          ) : null}
          <div className="grid grid-cols-3 gap-2">
            <StatCell label="Players" value={playersLabel} />
            <StatCell label="Courts" value={String(courtLabels.length)} />
            <StatCell
              label="Entry"
              value={paid ? formatCents(entryFeeCents) : "Free"}
            />
          </div>
        </div>
      </div>

      {paid ? (
        <div className="border-border bg-card grid gap-2 rounded-xl border p-5 text-sm tabular-nums">
          <p className="text-muted-foreground text-xs font-semibold tracking-[0.18em] uppercase">
            Projected payout
            {capacity !== null && !unlimited
              ? ` (if all ${capacity} spots fill)`
              : ""}
          </p>
          {fees.grossCents !== null && !unlimited ? (
            <>
              <div className="flex justify-between">
                <span>
                  Gross entry ({capacity} × {formatCents(entryFeeCents)})
                </span>
                <span>{formatCents(fees.grossCents)}</span>
              </div>
              <div className="text-muted-foreground flex justify-between">
                <span>Platform fee ({PLATFORM_FEE_PERCENT_LABEL})</span>
                <span>-{formatCents(fees.projectedPlatformFeeCents ?? 0)}</span>
              </div>
              <div className="border-border flex justify-between border-t pt-2 font-semibold">
                <span>Estimated club net</span>
                <span className="text-primary">
                  {formatCents(fees.projectedNetCents ?? 0)}
                </span>
              </div>
            </>
          ) : (
            <div className="flex justify-between font-semibold">
              <span>Club keeps per player</span>
              <span className="text-primary">
                {formatCents(fees.netPerPlayerCents)}
              </span>
            </div>
          )}
        </div>
      ) : null}
    </aside>
  );
};
