import { cn } from "@rallycaststv/ui/lib/utils";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { formatGames, formatLadderStep } from "@/lib/game-day";
import type { ScoreRules } from "@/lib/game-day";
import type { MyMatchup } from "@/lib/hooks/use-game-day";
import {
  useMyMatchups,
  useScoreMatchup,
  useStandings,
} from "@/lib/hooks/use-game-day";
import { usePublicLeague } from "@/lib/hooks/use-leagues";
import { leagueOpsErrorMessage } from "@/lib/league-ops";
import { pickSessionMatchup } from "@/lib/league-wave5";

import { sideLabel } from "./matchup-card";
import { ScoreEntryForm } from "./score-entry-form";

export const viewerSide = (
  matchup: Pick<MyMatchup, "sideA" | "sideB">,
  userId: string | undefined
) => {
  if (!userId) {
    return null;
  }
  if (matchup.sideA.players.some((player) => player.userId === userId)) {
    return "a" as const;
  }
  return matchup.sideB.players.some((player) => player.userId === userId)
    ? ("b" as const)
    : null;
};

/** "Your match" on the player's check-in page: opponents plus score entry. */
export const YourMatchCard = ({
  leagueId,
  rules: knownRules,
  sessionId,
}: {
  leagueId: string;
  /** From the check-in payload (A.2). Without it, read the public league. */
  rules?: ScoreRules | null;
  sessionId: string;
}) => {
  const { data: auth } = authClient.useSession();
  const userId = auth?.user.id;
  const mine = useMyMatchups("open");
  // The public read fails on private leagues, so only fall back to it when
  // the check-in payload has no rules.
  const league = usePublicLeague(knownRules ? "" : leagueId);
  const score = useScoreMatchup(leagueId);
  const matchup = pickSessionMatchup(
    mine.data?.matchups ?? [],
    leagueId,
    sessionId
  );

  if (!matchup) {
    return mine.isPending ? null : (
      <p className="text-muted-foreground text-sm">
        No match for you yet. Your pairing shows here when the round is set.
      </p>
    );
  }
  const side = viewerSide(matchup, userId);
  const rules =
    knownRules ??
    (league.data
      ? {
          bestOf: league.data.league.bestOf,
          pointTarget: league.data.league.pointTarget,
          winBy: league.data.league.winBy,
        }
      : null);

  return (
    <section
      aria-label="Your match"
      className="border-primary space-y-3 rounded-lg border p-4 text-left"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">
          Your match · Round {matchup.roundNumber}
        </h2>
      </div>
      <p className="text-sm">
        {/* Keep server A/B order so the heading matches the score columns. */}
        <span
          className={
            side === "a" ? "text-primary font-semibold" : "font-semibold"
          }
        >
          {sideLabel(matchup.sideA)}
        </span>
        <span className="text-muted-foreground"> vs </span>
        <span
          className={
            side === "b" ? "text-primary font-semibold" : "font-semibold"
          }
        >
          {sideLabel(matchup.sideB)}
        </span>
      </p>
      {matchup.games.length > 0 ? (
        <p className="text-muted-foreground text-xs tabular-nums">
          {formatGames(matchup.games)}
        </p>
      ) : null}
      {matchup.canScore && rules ? (
        <ScoreEntryForm
          labelA={sideLabel(matchup.sideA)}
          labelB={sideLabel(matchup.sideB)}
          onSubmit={(games) =>
            score.mutate(
              { matchupId: matchup.id, score: { games }, sessionId },
              { onSuccess: () => toast.success("Score sent") }
            )
          }
          pending={score.isPending}
          rules={rules}
          serverError={score.error ? leagueOpsErrorMessage(score.error) : null}
          submitLabel="Send score"
        />
      ) : null}
    </section>
  );
};

/** Top of the table with the viewer's row marked. Hidden when unavailable. */
export const MiniStandings = ({
  isLadder,
  leagueId,
}: {
  isLadder: boolean;
  leagueId: string;
}) => {
  const { data: auth } = authClient.useSession();
  const standings = useStandings(leagueId, { includeIneligible: true });
  const rows = standings.data?.standings ?? [];
  if (rows.length === 0) {
    return null;
  }
  const userId = auth?.user.id;
  const top = rows.slice(0, 5);
  const mine = rows.find((row) => row.subjectId === userId);
  const shown =
    mine && !top.some((row) => row.id === mine.id) ? [...top, mine] : top;
  return (
    <section aria-label="Standings" className="space-y-2 text-left">
      <h2 className="text-sm font-bold">{isLadder ? "Ladder" : "Standings"}</h2>
      <ol className="space-y-1 text-sm">
        {shown.map((row) => (
          <li
            className={cn(
              "flex justify-between gap-3 rounded-md px-2 py-1",
              row.subjectId === userId && "border-primary border"
            )}
            key={row.id}
          >
            <span className="truncate">
              <span className="text-muted-foreground mr-2 tabular-nums">
                {row.rank}
              </span>
              {row.displayName}
            </span>
            <span className="text-muted-foreground shrink-0 tabular-nums">
              {isLadder
                ? formatLadderStep(row.ladderStep, row.previousStep)
                : `${row.matchesWon}-${row.matchesLost}`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
};
