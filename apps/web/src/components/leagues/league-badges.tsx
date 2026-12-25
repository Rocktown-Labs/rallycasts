import { cn } from "@rallycaststv/ui/lib/utils";
import { BadgeCheck } from "lucide-react";
import type { ReactNode } from "react";

import {
  findLeaguePreset,
  leagueFormatLabels,
  leagueStatusLabels,
  leagueVisibilityCopy,
} from "@/lib/league-labels";

const pillBase =
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap";

export const LeaguePill = ({
  children,
  className,
  tone = "neutral",
}: {
  children: ReactNode;
  className?: string;
  tone?: "neutral" | "primary" | "solid";
}) => (
  <span
    className={cn(
      pillBase,
      tone === "neutral" && "border-border bg-muted text-foreground",
      tone === "primary" && "border-primary text-primary",
      tone === "solid" && "border-primary bg-primary text-primary-foreground",
      className
    )}
  >
    {children}
  </span>
);

const ACTIVE_STATUSES = new Set(["active", "playoffs", "recruiting"]);

export const LeagueStatusBadge = ({ status }: { status: string }) => (
  <LeaguePill tone={ACTIVE_STATUSES.has(status) ? "primary" : "neutral"}>
    {leagueStatusLabels[status] ?? status}
  </LeaguePill>
);

export const LeagueFormatBadge = ({
  containerType,
  sessionFormat,
}: {
  containerType?: string | null;
  sessionFormat: string | null;
}) => {
  const preset = findLeaguePreset(sessionFormat);
  const label =
    preset?.name ??
    leagueFormatLabels[sessionFormat as keyof typeof leagueFormatLabels] ??
    (containerType === "ladder" ? "Ladder" : "League");
  return (
    <LeaguePill>
      {containerType === "ladder" && !label.includes("Ladder")
        ? "Ladder · "
        : ""}
      {label}
    </LeaguePill>
  );
};

export const LeagueVisibilityBadge = ({
  visibility,
}: {
  visibility: string;
}) => (
  <LeaguePill>
    {leagueVisibilityCopy[visibility as keyof typeof leagueVisibilityCopy]
      ?.label ?? visibility}
  </LeaguePill>
);

export const OfficialBadge = () => (
  <LeaguePill tone="solid">
    <BadgeCheck aria-hidden className="size-3" />
    Official
  </LeaguePill>
);

/**
 * League organization summaries don't carry `isOfficial` yet (server
 * follow-up); read it defensively so the badge lights up once they do.
 */
export const isOfficialOrganization = (organization: unknown) =>
  Boolean(
    organization &&
    typeof organization === "object" &&
    (organization as { isOfficial?: unknown }).isOfficial === true
  );
