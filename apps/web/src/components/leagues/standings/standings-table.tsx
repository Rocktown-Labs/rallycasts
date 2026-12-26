import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import { formatLadderStep } from "@/lib/game-day";
import type { StandingRow } from "@/lib/hooks/use-game-day";
import { useAdjustLadderStep } from "@/lib/hooks/use-game-day";

import { PlayerAvatar, toastOpsError } from "../ops-ui";

/** How many eligible rows sit above the playoff cut line on the table. */
export const CUT_LINE_ROWS = 4;

const pct = (value: number) => `${Math.round(value)}%`;

export const ParticipationBadge = ({ row }: { row: StandingRow }) => (
  <span
    className={cn(
      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
      row.eligible
        ? "border-border text-foreground"
        : "border-destructive text-destructive"
    )}
    title={`${row.sessionsPlayed} of ${row.sessionsEligible} sessions`}
  >
    {row.sessionsEligible === 0
      ? `${row.sessionsPlayed} played · no sessions counted yet`
      : `${row.sessionsPlayed}/${row.sessionsEligible} · ${pct(row.participationPct)}`}
    {row.eligible ? "" : " · not eligible"}
  </span>
);

/** Marks the first N eligible rows so the cut line follows eligibility. */
export const cutLineIds = (rows: readonly StandingRow[], count: number) =>
  new Set(
    rows
      .filter((row) => row.eligible)
      .slice(0, count)
      .map((row) => row.id)
  );

const NameCell = ({ row }: { row: StandingRow }) => (
  <div className="flex min-w-0 items-center gap-2">
    <PlayerAvatar image={row.image} name={row.displayName} />
    <div className="min-w-0">
      <p className="truncate font-medium">{row.displayName}</p>
      {row.divisionName ? (
        <p className="text-muted-foreground truncate text-xs">
          {row.divisionName}
        </p>
      ) : null}
    </div>
  </div>
);

export const LeagueStandingsTable = ({
  cutLine = CUT_LINE_ROWS,
  rows,
}: {
  cutLine?: number;
  rows: readonly StandingRow[];
}) => {
  const above = cutLineIds(rows, cutLine);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead>
          <tr className="text-muted-foreground border-border border-b text-left text-xs">
            <th className="w-10 py-2 font-medium">#</th>
            <th className="py-2 font-medium">Player / Team</th>
            <th className="py-2 text-right font-medium">W-L</th>
            <th className="py-2 text-right font-medium">Win %</th>
            <th className="py-2 text-right font-medium">Pt diff</th>
            <th className="py-2 pl-3 font-medium">Participation</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              className={cn(
                "border-border border-b last:border-b-0",
                above.has(row.id) && "border-l-primary border-l-2"
              )}
              key={row.id}
            >
              <td className="py-2 pl-2 font-semibold tabular-nums">
                {row.rank}
              </td>
              <td className="py-2">
                <NameCell row={row} />
              </td>
              <td className="py-2 text-right tabular-nums">
                {row.matchesWon}-{row.matchesLost}
                {row.matchesTied ? `-${row.matchesTied}` : ""}
              </td>
              <td className="py-2 text-right tabular-nums">
                {pct(row.winPct * 100)}
              </td>
              <td className="py-2 text-right tabular-nums">
                {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
              </td>
              <td className="py-2 pl-3">
                <ParticipationBadge row={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const AdjustStep = ({
  leagueId,
  maxStep,
  onClose,
  row,
}: {
  leagueId: string;
  maxStep: number | null;
  onClose: () => void;
  row: StandingRow;
}) => {
  const [value, setValue] = useState(
    row.ladderStep === null ? "" : String(row.ladderStep)
  );
  const adjust = useAdjustLadderStep(leagueId);
  const parsed = /^\d+$/u.test(value) ? Number(value) : 0;
  const tooHigh = maxStep !== null && parsed > maxStep;
  const step = tooHigh ? 0 : parsed;
  return (
    <form
      aria-label={`Adjust step for ${row.displayName}`}
      className="border-border flex flex-wrap items-center gap-2 rounded-md border p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (step < 1) {
          return;
        }
        adjust.mutate(
          { step, userId: row.subjectId },
          {
            onError: toastOpsError,
            onSuccess: () => {
              toast.success(`${row.displayName} moved to step ${step}`);
              onClose();
            },
          }
        );
      }}
    >
      <label className="text-xs font-medium" htmlFor={`step-${row.id}`}>
        Step
      </label>
      <Input
        className="h-8 w-20"
        id={`step-${row.id}`}
        inputMode="numeric"
        max={maxStep ?? undefined}
        min={1}
        onChange={(event) => setValue(event.target.value)}
        type="number"
        value={value}
      />
      <Button disabled={adjust.isPending || step < 1} size="sm" type="submit">
        Save
      </Button>
      <Button onClick={onClose} size="sm" type="button" variant="ghost">
        Cancel
      </Button>
      {tooHigh ? (
        <p className="text-destructive w-full text-xs" role="alert">
          The lowest step on this ladder is {maxStep}.
        </p>
      ) : null}
    </form>
  );
};

export const LadderStandingsTable = ({
  leagueId,
  manage = false,
  maxStep = null,
  rows,
}: {
  leagueId: string;
  manage?: boolean;
  /** Lowest step on the ladder (largest number); null when unknown. */
  maxStep?: number | null;
  rows: readonly StandingRow[];
}) => {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <ul className="divide-border divide-y text-sm">
      {rows.map((row) => {
        const climbed =
          row.previousStep !== null &&
          row.ladderStep !== null &&
          row.ladderStep < row.previousStep;
        return (
          <li className="space-y-2 py-2" key={row.id}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="w-8 font-semibold tabular-nums">{row.rank}</span>
              <div className="min-w-0 flex-1">
                <NameCell row={row} />
              </div>
              <span
                className={cn(
                  "tabular-nums",
                  climbed ? "text-primary font-semibold" : "text-foreground"
                )}
              >
                {formatLadderStep(row.ladderStep, row.previousStep)}
              </span>
              <ParticipationBadge row={row} />
              {manage && editing !== row.id ? (
                <Button
                  onClick={() => setEditing(row.id)}
                  size="sm"
                  variant="ghost"
                >
                  Adjust step
                </Button>
              ) : null}
            </div>
            {manage && editing === row.id ? (
              <AdjustStep
                leagueId={leagueId}
                maxStep={maxStep}
                onClose={() => setEditing(null)}
                row={row}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};
