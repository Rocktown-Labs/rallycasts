import { Button } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import { formatGames, isFinalStatus, matchupStatusLabel } from "@/lib/game-day";
import type { GameDayMatchup, MatchupSide } from "@/lib/hooks/use-game-day";
import { useDeleteMatchup, useScoreMatchup } from "@/lib/hooks/use-game-day";
import { leagueOpsErrorMessage } from "@/lib/league-ops";

import { LeaguePill } from "../league-badges";
import { PlayerAvatar, toastOpsError } from "../ops-ui";
import { ScoreEntryForm } from "./score-entry-form";

export const sideLabel = (side: MatchupSide) =>
  side.label ??
  (side.players.map((player) => player.displayName).join(" & ") || "TBD");

export const MatchupStatusPill = ({ status }: { status: string }) => {
  if (status === "disputed" || status === "void") {
    return (
      <span className="border-destructive text-destructive inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold">
        {matchupStatusLabel(status)}
      </span>
    );
  }
  return (
    <LeaguePill tone={isFinalStatus(status) ? "primary" : "neutral"}>
      {matchupStatusLabel(status)}
    </LeaguePill>
  );
};

const SideRow = ({
  isWinner,
  score,
  side,
}: {
  isWinner: boolean;
  score: number | null;
  side: MatchupSide;
}) => (
  <div className="flex items-center gap-3">
    <div className="flex -space-x-2">
      {side.players.map((player) => (
        <PlayerAvatar
          image={player.image}
          key={player.userId}
          name={player.displayName}
        />
      ))}
    </div>
    <div className="min-w-0 flex-1">
      <p
        className={cn(
          "truncate text-sm",
          isWinner ? "font-bold" : "font-medium"
        )}
      >
        {sideLabel(side)}
      </p>
      {side.players.some((player) => player.isSub) ? (
        <div className="mt-0.5 flex flex-wrap gap-1">
          {side.players
            .filter((player) => player.isSub)
            .map((player) => (
              <LeaguePill key={player.userId}>
                SUB · {player.displayName}
              </LeaguePill>
            ))}
        </div>
      ) : null}
    </div>
    <span
      className={cn(
        "w-8 text-right text-lg tabular-nums",
        isWinner ? "text-primary font-bold" : "text-muted-foreground"
      )}
    >
      {score ?? "–"}
    </span>
  </div>
);

type Mode = "delete" | "forfeit" | "idle" | "score" | "void";

/** One court on the Game Day board: sides, score, and the organizer actions. */
// oxlint-disable-next-line complexity -- One render switch over the five card modes (idle/score/forfeit/delete/void).
export const MatchupCard = ({
  leagueId,
  matchup,
  readOnly = false,
}: {
  leagueId: string;
  matchup: GameDayMatchup;
  readOnly?: boolean;
}) => {
  const [mode, setMode] = useState<Mode>("idle");
  const score = useScoreMatchup(leagueId);
  const remove = useDeleteMatchup(leagueId);
  const busy = score.isPending || remove.isPending;
  const final = isFinalStatus(matchup.status);
  const isVoid = matchup.status === "void";
  // A session closed elsewhere or a voided match also closes an open form.
  const panel: Mode = readOnly || isVoid ? "idle" : mode;
  // The server only deletes scheduled/in-play matches; anything else voids.
  const canDelete =
    matchup.status === "scheduled" || matchup.status === "in_progress";
  const labelA = sideLabel(matchup.sideA);
  const labelB = sideLabel(matchup.sideB);
  const rules = {
    bestOf: matchup.bestOf,
    pointTarget: matchup.pointTarget,
    winBy: matchup.winBy,
  };

  const submitForfeit = (winner: "a" | "b") =>
    score.mutate(
      {
        matchupId: matchup.id,
        score: { forfeitWinner: winner },
        sessionId: matchup.sessionId,
      },
      {
        onError: toastOpsError,
        onSuccess: () => {
          setMode("idle");
          toast.success("Forfeit recorded");
        },
      }
    );

  const submitDelete = (force: boolean) =>
    remove.mutate(
      { force, matchupId: matchup.id, sessionId: matchup.sessionId },
      {
        onError: toastOpsError,
        onSuccess: () => {
          setMode("idle");
          toast.success(force ? "Match voided" : "Match removed");
        },
      }
    );

  return (
    <article
      aria-label={`${labelA} vs ${labelB}`}
      className={cn(
        "border-border bg-card space-y-3 rounded-lg border p-4",
        isVoid && "opacity-60"
      )}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">
          {matchup.courtLabel ?? "Court TBD"}
        </span>
        {matchup.poolLabel ? (
          <span className="text-muted-foreground text-xs">
            Pool {matchup.poolLabel}
          </span>
        ) : null}
        <div className="ml-auto">
          <MatchupStatusPill status={matchup.status} />
        </div>
      </header>
      <div className="space-y-2">
        <SideRow
          isWinner={matchup.winnerSide === "a"}
          score={matchup.sideA.score}
          side={matchup.sideA}
        />
        <SideRow
          isWinner={matchup.winnerSide === "b"}
          score={matchup.sideB.score}
          side={matchup.sideB}
        />
      </div>
      {matchup.games.length > 0 ? (
        <p className="text-muted-foreground text-xs tabular-nums">
          {formatGames(matchup.games)}
        </p>
      ) : null}
      {matchup.status === "disputed" && matchup.disputeReason ? (
        <p className="text-destructive text-xs">
          Disputed: {matchup.disputeReason}
        </p>
      ) : null}

      {panel === "score" ? (
        <ScoreEntryForm
          initialGames={matchup.games}
          labelA={labelA}
          labelB={labelB}
          onCancel={() => setMode("idle")}
          onSubmit={(games) =>
            score.mutate(
              {
                matchupId: matchup.id,
                score: { games },
                sessionId: matchup.sessionId,
              },
              {
                onSuccess: () => {
                  setMode("idle");
                  toast.success("Score saved");
                },
              }
            )
          }
          pending={score.isPending}
          rules={rules}
          serverError={score.error ? leagueOpsErrorMessage(score.error) : null}
        />
      ) : null}

      {panel === "forfeit" ? (
        <div
          aria-label="Record a forfeit"
          className="border-border space-y-2 rounded-md border p-3"
        >
          <p className="text-sm font-medium">Who wins by forfeit?</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => submitForfeit("a")}
              size="sm"
              variant="outline"
            >
              {labelA}
            </Button>
            <Button
              disabled={busy}
              onClick={() => submitForfeit("b")}
              size="sm"
              variant="outline"
            >
              {labelB}
            </Button>
            <Button onClick={() => setMode("idle")} size="sm" variant="ghost">
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {panel === "delete" || panel === "void" ? (
        <div
          aria-label={panel === "void" ? "Void match" : "Remove match"}
          className="border-destructive/40 space-y-2 rounded-md border p-3"
        >
          <p className="text-sm">
            {panel === "void"
              ? "Void this result? Standings drop it on the next recompute."
              : "Remove this match from the round?"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => submitDelete(panel === "void")}
              size="sm"
              variant="destructive"
            >
              {panel === "void" ? "Void match" : "Remove"}
            </Button>
            <Button onClick={() => setMode("idle")} size="sm" variant="ghost">
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {readOnly || isVoid || mode !== "idle" ? null : (
        <div className="flex flex-wrap gap-2">
          {final ? null : (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  score.reset();
                  setMode("score");
                }}
                size="sm"
              >
                Enter score
              </Button>
              <Button
                disabled={busy}
                onClick={() => setMode("forfeit")}
                size="sm"
                variant="outline"
              >
                Forfeit
              </Button>
              {canDelete ? (
                <Button
                  disabled={busy}
                  onClick={() => setMode("delete")}
                  size="sm"
                  variant="ghost"
                >
                  Delete
                </Button>
              ) : null}
            </>
          )}
          {canDelete ? null : (
            <Button
              disabled={busy}
              onClick={() => setMode("void")}
              size="sm"
              variant="ghost"
            >
              Void
            </Button>
          )}
        </div>
      )}
    </article>
  );
};
