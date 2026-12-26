import { Button } from "@rallycaststv/ui/components/button";
import { Checkbox } from "@rallycaststv/ui/components/checkbox";
import { cn } from "@rallycaststv/ui/lib/utils";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type { StandingsResponse } from "@/lib/hooks/use-game-day";
import { useRecomputeStandings, useStandings } from "@/lib/hooks/use-game-day";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  toastOpsError,
} from "../ops-ui";
import {
  CUT_LINE_ROWS,
  LadderStandingsTable,
  LeagueStandingsTable,
} from "./standings-table";

type League = ManagedLeagueDetail["league"];

const divisionTab =
  "rounded-md border px-3 py-1 text-xs font-semibold whitespace-nowrap";

const emptyStandingsCopy = (filtered: boolean) =>
  filtered
    ? "No standings match these filters."
    : "No standings yet. They fill in after the first scored match.";

/**
 * Lowest ladder step (largest number) the server accepts. A division can
 * override the league floor; managers get both in the response.
 */
const ladderFloor = (data: StandingsResponse, divisionId: string | null) => {
  const division = data.divisions.find((row) => row.id === divisionId);
  if (division?.ladderStepFloor) {
    return division.ladderStepFloor;
  }
  return "ladderStepFloor" in data.config ? data.config.ladderStepFloor : null;
};

/** Standings & ladder steps for organizers (spec §7.8, 2A-11). */
export const StandingsPanel = ({ league }: { league: League }) => {
  const [divisionId, setDivisionId] = useState<string | null>(null);
  const [eligibleOnly, setEligibleOnly] = useState(false);
  const standings = useStandings(league.id, {
    divisionId,
    includeIneligible: !eligibleOnly,
  });
  const recompute = useRecomputeStandings(league.id);
  const isLadder = league.containerType === "ladder";
  const divisions = standings.data?.divisions ?? [];

  return (
    <OpsCard
      action={
        <div className="flex flex-wrap items-center gap-3">
          <label
            className="flex items-center gap-2 text-sm"
            htmlFor="standings-eligible-only"
          >
            <Checkbox
              checked={eligibleOnly}
              id="standings-eligible-only"
              onCheckedChange={(checked) => setEligibleOnly(checked === true)}
            />
            Eligible only
          </label>
          <Button
            disabled={recompute.isPending}
            onClick={() =>
              recompute.mutate(undefined, {
                onError: toastOpsError,
                onSuccess: () => toast.success("Standings recomputed"),
              })
            }
            size="sm"
            variant="outline"
          >
            <RefreshCw
              aria-hidden
              className={cn("size-4", recompute.isPending && "animate-spin")}
            />
            Recompute
          </Button>
        </div>
      }
      description={
        isLadder
          ? "Players climb steps by finishing high in their pod. Step 1 is the top."
          : `The green edge marks the top ${CUT_LINE_ROWS} eligible rows, the usual playoff cut.`
      }
      title={isLadder ? "Ladder" : "Standings"}
    >
      {divisions.length > 1 ? (
        <div
          aria-label="Divisions"
          className="flex flex-wrap gap-2"
          role="tablist"
        >
          {[{ id: null, name: "All" }, ...divisions].map((division) => {
            const selected = divisionId === division.id;
            return (
              <button
                aria-selected={selected}
                className={cn(
                  divisionTab,
                  selected
                    ? "border-primary text-primary"
                    : "border-border text-muted-foreground"
                )}
                key={division.id ?? "all"}
                onClick={() => setDivisionId(division.id)}
                role="tab"
                type="button"
              >
                {division.name}
              </button>
            );
          })}
        </div>
      ) : null}
      {standings.data?.live ? (
        <LeaguePill tone="primary">
          Live · updated with the latest results
        </LeaguePill>
      ) : null}
      {standings.isPending ? <OpsLoading rows={5} /> : null}
      {standings.error ? (
        <OpsError error={standings.error} onRetry={() => standings.refetch()} />
      ) : null}
      {standings.data && standings.data.standings.length === 0 ? (
        <OpsEmpty>
          {emptyStandingsCopy(divisionId !== null || eligibleOnly)}
        </OpsEmpty>
      ) : null}
      {standings.data && standings.data.standings.length > 0 && isLadder ? (
        <LadderStandingsTable
          leagueId={league.id}
          manage
          maxStep={ladderFloor(standings.data, divisionId)}
          rows={standings.data.standings}
        />
      ) : null}
      {standings.data && standings.data.standings.length > 0 && !isLadder ? (
        <LeagueStandingsTable rows={standings.data.standings} />
      ) : null}
    </OpsCard>
  );
};
