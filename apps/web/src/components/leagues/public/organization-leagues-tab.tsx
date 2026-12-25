import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";

import type { PublicLeagueCardData } from "./public-league-card";
import { PublicLeagueCard } from "./public-league-card";

export const OrganizationLeaguesTab = ({
  canManage,
  leagues,
  organizationId,
}: {
  canManage: boolean;
  leagues: PublicLeagueCardData[];
  organizationId: string;
}) => (
  <div className="space-y-6">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-xl font-bold">Leagues &amp; Ladders</h2>
      {canManage ? (
        <Link
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold"
          search={{ orgId: organizationId }}
          to="/u/organizer/leagues/new"
        >
          Create league
        </Link>
      ) : null}
    </div>
    {leagues.length === 0 ? (
      <div className="border-border bg-card text-muted-foreground rounded-lg border p-12 text-center text-sm">
        <Trophy aria-hidden className="mx-auto mb-2 size-8" />
        No public leagues or ladders yet.
      </div>
    ) : (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {leagues.map((league) => (
          <PublicLeagueCard
            key={league.id}
            league={league}
            showOrganization={false}
          />
        ))}
      </div>
    )}
  </div>
);
