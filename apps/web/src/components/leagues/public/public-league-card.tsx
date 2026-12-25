import { Link } from "@tanstack/react-router";
import { Calendar, MapPin, Users } from "lucide-react";

import type { PublicLeagueSummary } from "@/lib/hooks/use-leagues";
import {
  formatEntryFee,
  formatLeagueCapacity,
  formatLeagueRhythm,
} from "@/lib/league-labels";

import {
  isOfficialOrganization,
  LeagueFormatBadge,
  LeagueStatusBadge,
  OfficialBadge,
} from "../league-badges";

export type PublicLeagueCardData = Pick<
  PublicLeagueSummary,
  | "containerType"
  | "currentUnits"
  | "dayOfWeek"
  | "entryFeeCents"
  | "id"
  | "locationLabel"
  | "matchupType"
  | "maxUnits"
  | "name"
  | "sessionFormat"
  | "startTime"
  | "status"
> & {
  organization?: PublicLeagueSummary["organization"];
};

export const PublicLeagueCard = ({
  league,
  showOrganization = true,
}: {
  league: PublicLeagueCardData;
  showOrganization?: boolean;
}) => (
  <Link
    className="group border-border bg-card hover:border-primary flex h-full flex-col justify-between gap-4 rounded-lg border p-4 transition-colors"
    params={{ id: league.id }}
    to="/leagues/$id"
  >
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <LeagueFormatBadge
          containerType={league.containerType}
          sessionFormat={league.sessionFormat}
        />
        <LeagueStatusBadge status={league.status} />
        {isOfficialOrganization(league.organization) ? <OfficialBadge /> : null}
      </div>
      <h3 className="group-hover:text-primary text-base font-bold">
        {league.name}
      </h3>
      {showOrganization && league.organization ? (
        <p className="text-muted-foreground text-xs font-medium">
          by {league.organization.name}
        </p>
      ) : null}
      <ul className="text-muted-foreground space-y-1 text-xs">
        <li className="flex items-center gap-1.5">
          <Calendar aria-hidden className="size-3.5" />
          {formatLeagueRhythm(league)}
        </li>
        <li className="flex items-center gap-1.5">
          <MapPin aria-hidden className="size-3.5" />
          {league.locationLabel}
        </li>
        <li className="flex items-center gap-1.5">
          <Users aria-hidden className="size-3.5" />
          {formatLeagueCapacity(league)}
        </li>
      </ul>
    </div>
    <div className="border-border flex items-center justify-between border-t pt-3 text-sm">
      <span className="text-primary font-bold">
        {formatEntryFee(league.entryFeeCents)}
      </span>
      <span className="text-muted-foreground text-xs font-semibold">
        View league
      </span>
    </div>
  </Link>
);
