import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { LeagueApiError, useLeague } from "@/lib/hooks/use-leagues";

import {
  LeagueFormatBadge,
  LeagueStatusBadge,
  LeagueVisibilityBadge,
} from "../league-badges";

const tabClass =
  "shrink-0 border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors hover:text-foreground";
const inactiveTab = { className: "border-transparent text-muted-foreground" };
const activeTab = { className: "border-primary text-primary" };

export const OrganizerLeagueShell = ({
  children,
  id,
}: {
  children: ReactNode;
  id: string;
}) => {
  const { data, error, isPending } = useLeague(id);

  if (isPending) {
    return (
      <div className="bg-muted mx-auto h-40 max-w-6xl animate-pulse rounded-lg" />
    );
  }

  if (error || !data) {
    const notFound =
      error instanceof LeagueApiError &&
      (error.status === 404 || error.status === 403);
    return (
      <div className="border-border bg-card mx-auto max-w-lg rounded-lg border p-8 text-center">
        <h1 className="text-lg font-bold">
          {notFound ? "League not found" : "We couldn't load this league"}
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {notFound
            ? "It may belong to a club you don't manage."
            : "Check your connection and try again."}
        </p>
        <Link
          className="text-primary mt-4 inline-block text-sm font-semibold"
          to="/u/organizer/leagues"
        >
          Back to leagues
        </Link>
      </div>
    );
  }

  const { league, organization } = data;
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-3">
        <Link
          className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm font-medium"
          to="/u/organizer/leagues"
        >
          <ArrowLeft aria-hidden className="size-4" /> All leagues
        </Link>
        <div className="flex flex-wrap items-center gap-1.5">
          <LeagueFormatBadge
            containerType={league.containerType}
            sessionFormat={league.sessionFormat}
          />
          <LeagueStatusBadge status={league.status} />
          <LeagueVisibilityBadge visibility={league.visibility} />
        </div>
        <div>
          <h1 className="text-2xl font-bold">{league.name}</h1>
          {organization ? (
            <p className="text-muted-foreground text-sm">{organization.name}</p>
          ) : null}
        </div>
        <nav
          aria-label="League sections"
          className="border-border -mx-1 flex overflow-x-auto border-b px-1"
        >
          <Link
            activeOptions={{ exact: true }}
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id"
          >
            Overview
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/roster"
          >
            Roster
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/schedule"
          >
            Schedule
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/check-in"
          >
            Check-in
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/matchups"
          >
            Matchups
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/standings"
          >
            Standings
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/playoffs"
          >
            Playoffs
          </Link>
          <Link
            activeProps={activeTab}
            inactiveProps={inactiveTab}
            className={tabClass}
            params={{ id }}
            to="/u/organizer/leagues/$id/settings"
          >
            Settings
          </Link>
        </nav>
      </header>
      {children}
    </div>
  );
};
