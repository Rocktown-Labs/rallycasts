import { Button } from "@rallycaststv/ui/components/button";
import { Card, CardContent } from "@rallycaststv/ui/components/card";
import { Input } from "@rallycaststv/ui/components/input";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  useLeague,
  useLeagueMatchups,
  useLeagueStandings,
  useUpdateLeague,
} from "@/lib/hooks/use-leagues";
import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  leagueCapacityCopy,
  leagueFormatLabels,
} from "@/lib/league-labels";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id")({
  component: LeagueEditorPage,
});

function LeagueEditorPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { data, isLoading } = useLeague(id);
  const updateLeague = useUpdateLeague(id);
  const matchupsQuery = useLeagueMatchups(id);
  const standingsQuery = useLeagueStandings(id);
  const league = data?.league;
  const [name, setName] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [maxUnits, setMaxUnits] = useState("24");
  const [seasonWeeks, setSeasonWeeks] = useState("8");

  useEffect(() => {
    if (!league) {
      return;
    }
    setName(league.name);
    setLocationLabel(league.locationLabel);
    setMaxUnits(String(league.maxUnits));
    setSeasonWeeks(String(league.seasonWeeks));
  }, [league]);

  if (isLoading) {
    return (
      <div className="bg-muted mx-auto h-48 max-w-3xl animate-pulse rounded-xl" />
    );
  }

  if (!league) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 text-center">
        <h1 className="text-2xl font-bold">League not found</h1>
        <Button onClick={() => navigate({ to: "/u/organizer/leagues" })}>
          Back to leagues
        </Button>
      </div>
    );
  }

  const save = () => {
    updateLeague.mutate(
      {
        locationLabel,
        maxUnits: Number(maxUnits),
        name,
        seasonWeeks: Number(seasonWeeks),
      },
      {
        onError: (error) => {
          toast.error(
            error instanceof Error ? error.message : "Could not save league."
          );
        },
        onSuccess: () => toast.success("League saved"),
      }
    );
  };

  const formatLabel = league.sessionFormat
    ? leagueFormatLabels[league.sessionFormat]
    : league.containerType;
  const capacityCopy = leagueCapacityCopy({
    matchupType: league.matchupType,
    sessionFormat: league.sessionFormat,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
          Organizer Tools
        </p>
        <h1 className="mt-1 text-3xl font-bold">{league.name}</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {formatLabel}
          {league.organization ? ` · ${league.organization.name}` : ""} ·{" "}
          {league.status}
        </p>
      </header>

      <Card className="rounded-xl">
        <CardContent className="grid gap-5 p-6">
          <label
            className="grid gap-1.5 text-sm font-semibold"
            htmlFor="league-name"
          >
            League name
            <Input
              id="league-name"
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
          </label>
          <label
            className="grid gap-1.5 text-sm font-semibold"
            htmlFor="league-location"
          >
            Location
            <Input
              id="league-location"
              onChange={(event) => setLocationLabel(event.target.value)}
              value={locationLabel}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label
              className="grid gap-1.5 text-sm font-semibold"
              htmlFor="league-capacity"
            >
              {capacityCopy.label}
              <Input
                id="league-capacity"
                max={LEAGUE_CAPACITY_MAX}
                min={LEAGUE_CAPACITY_MIN}
                onChange={(event) => setMaxUnits(event.target.value)}
                type="number"
                value={maxUnits}
              />
            </label>
            <label
              className="grid gap-1.5 text-sm font-semibold"
              htmlFor="league-season-weeks"
            >
              Season weeks
              <Input
                id="league-season-weeks"
                max={52}
                min={1}
                onChange={(event) => setSeasonWeeks(event.target.value)}
                type="number"
                value={seasonWeeks}
              />
            </label>
          </div>
          <div className="flex justify-between border-t pt-4">
            <Button
              onClick={() => navigate({ to: "/u/organizer/leagues" })}
              type="button"
              variant="outline"
            >
              Back
            </Button>
            <Button disabled={updateLeague.isPending} onClick={save}>
              {updateLeague.isPending ? "Saving…" : "Save league"}
            </Button>
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="rounded-xl">
          <CardContent className="p-6">
            <h2 className="text-lg font-bold">Standings</h2>
            <div className="mt-4 divide-y">
              {standingsQuery.data?.standings?.length ? (
                standingsQuery.data.standings.map((standing) => (
                  <div
                    className="flex items-center justify-between gap-3 py-3 text-sm"
                    key={standing.id}
                  >
                    <span className="font-semibold">
                      {standing.rank}. {standing.displayName}
                    </span>
                    <span className="text-muted-foreground">
                      {standing.pointsFor} pts · {standing.matchesWon}-
                      {standing.matchesLost}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground mt-4 text-sm">
                  Standings appear after teams and results are recorded.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-xl">
          <CardContent className="p-6">
            <h2 className="text-lg font-bold">Weekly matchups</h2>
            <div className="mt-4 divide-y">
              {matchupsQuery.data?.matchups?.length ? (
                matchupsQuery.data.matchups.map((matchup) => (
                  <div className="py-3 text-sm" key={matchup.id}>
                    <p className="font-semibold">Week {matchup.weekNumber}</p>
                    <p className="text-muted-foreground">
                      {matchup.homeTeamId} vs {matchup.awayTeamId}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground mt-4 text-sm">
                  Generate a schedule after teams join the league.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
