import { Link } from "@tanstack/react-router";
import { Plus, Trophy } from "lucide-react";
import { useMemo, useState } from "react";

import type { MyLeague } from "@/lib/hooks/use-leagues";
import { useMyLeagues } from "@/lib/hooks/use-leagues";
import { formatLeagueCapacity, formatLeagueRhythm } from "@/lib/league-labels";

import {
  LeagueFormatBadge,
  LeagueStatusBadge,
  LeagueVisibilityBadge,
} from "../league-badges";
import {
  groupOrganizerLeagues,
  ORGANIZER_LEAGUE_GROUPS,
} from "./league-groups";

const LeagueListCard = ({ league }: { league: MyLeague }) => (
  <Link
    className="border-border bg-card hover:border-primary flex flex-col gap-2 rounded-lg border p-4 transition-colors"
    params={{ id: league.id }}
    to="/u/organizer/leagues/$id"
  >
    <div className="flex flex-wrap items-center gap-1.5">
      <LeagueFormatBadge
        containerType={league.containerType}
        sessionFormat={league.sessionFormat}
      />
      <LeagueStatusBadge status={league.status} />
      <LeagueVisibilityBadge visibility={league.visibility} />
    </div>
    <h3 className="text-base font-bold">{league.name}</h3>
    <p className="text-muted-foreground text-xs">
      {league.organization?.name ? `${league.organization.name} · ` : ""}
      {formatLeagueRhythm(league)}
    </p>
    <p className="text-sm font-semibold tabular-nums">
      {formatLeagueCapacity(league)}
    </p>
  </Link>
);

export const OrganizerLeagueList = () => {
  const { data, isError, isPending, refetch } = useMyLeagues();
  const leagues = useMemo(() => data?.leagues ?? [], [data]);
  const clubs = useMemo(() => {
    const map = new Map<string, string>();
    for (const league of leagues) {
      if (league.organization) {
        map.set(league.organization.id, league.organization.name);
      }
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [leagues]);
  const [clubId, setClubId] = useState<string>("all");
  const scoped =
    clubId === "all"
      ? leagues
      : leagues.filter((league) => league.organizationId === clubId);
  const groups = groupOrganizerLeagues(scoped);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
            Organizer Tools
          </p>
          <h1 className="mt-1 text-3xl font-bold">Leagues &amp; Ladders</h1>
          <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
            Weekly leagues and ladders hosted by your clubs.
          </p>
        </div>
        <Link
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold"
          search={clubId === "all" ? {} : { orgId: clubId }}
          to="/u/organizer/leagues/new"
        >
          <Plus aria-hidden className="size-4" /> Create league
        </Link>
      </header>

      {clubs.length > 1 ? (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Club</legend>
          {[{ id: "all", name: "All clubs" }, ...clubs].map((club) => (
            <button
              aria-pressed={clubId === club.id}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                clubId === club.id
                  ? "border-primary text-primary"
                  : "border-border hover:border-primary"
              }`}
              key={club.id}
              onClick={() => setClubId(club.id)}
              type="button"
            >
              {club.name}
            </button>
          ))}
        </fieldset>
      ) : null}

      {isPending ? (
        <div className="bg-muted h-48 animate-pulse rounded-lg" />
      ) : null}

      {isError ? (
        <div className="border-border bg-card rounded-lg border p-8 text-center text-sm">
          We couldn&apos;t load your leagues.{" "}
          <button
            className="text-primary font-semibold"
            onClick={() => refetch()}
            type="button"
          >
            Try again
          </button>
        </div>
      ) : null}

      {!isPending && !isError && leagues.length === 0 ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-lg border py-14 text-center">
          <Trophy aria-hidden className="text-muted-foreground size-10" />
          <h2 className="text-lg font-bold">No leagues yet</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Pick a format, set the night and size, and share the link. Players
            join in a tap.
          </p>
        </div>
      ) : null}

      {!isPending && !isError && leagues.length > 0
        ? ORGANIZER_LEAGUE_GROUPS.map((group) => (
            <section className="space-y-3" key={group.id}>
              <h2 className="text-lg font-bold">
                {group.title}{" "}
                <span className="text-muted-foreground text-sm font-medium">
                  ({groups[group.id].length})
                </span>
              </h2>
              {groups[group.id].length === 0 ? (
                <p className="text-muted-foreground text-sm">{group.empty}</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {groups[group.id].map((league) => (
                    <LeagueListCard key={league.id} league={league} />
                  ))}
                </div>
              )}
            </section>
          ))
        : null}
    </div>
  );
};
