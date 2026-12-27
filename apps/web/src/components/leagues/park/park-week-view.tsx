import { Button } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import {
  formatDueCountdown,
  formatGames,
  isFinalStatus,
  viewerSkippedWeek,
} from "@/lib/game-day";
import type { ParkBoardWeek } from "@/lib/hooks/use-game-day";
import {
  boardWeeks,
  useLeagueBoard,
  useSkipWeek,
} from "@/lib/hooks/use-game-day";
import type { PublicLeagueDetail } from "@/lib/hooks/use-leagues";
import { formatSessionWhen, leagueOpsErrorMessage } from "@/lib/league-ops";
import { readViewerSkipped } from "@/lib/league-wave5";

import { sideLabel, MatchupStatusPill } from "../game-day/matchup-card";
import { LeaguePill } from "../league-badges";

type BoardWeek = ParkBoardWeek;
type BoardMatchup = BoardWeek["matchups"][number];

const OPEN_WEEK = new Set(["active", "check_in"]);

const weekLabel = (status: string | null) => {
  if (status && OPEN_WEEK.has(status)) {
    return "Open";
  }
  return status === "completed" ? "Done" : "Upcoming";
};

const isMine = (matchup: BoardMatchup, userId: string | undefined) =>
  Boolean(userId) &&
  [...matchup.sideA.players, ...matchup.sideB.players].some(
    (player) => player.userId === userId
  );

const WeekMatchRow = ({
  code,
  leagueId,
  matchup,
  mine,
}: {
  code: string | undefined;
  leagueId: string;
  matchup: BoardMatchup;
  mine: boolean;
}) => (
  <li
    className={cn(
      "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm",
      mine ? "border-primary" : "border-border"
    )}
  >
    <span className="min-w-0">
      <span className="font-semibold">{sideLabel(matchup.sideA)}</span>
      <span className="text-muted-foreground"> vs </span>
      <span className="font-semibold">{sideLabel(matchup.sideB)}</span>
      {matchup.games.length > 0 ? (
        <span className="text-muted-foreground tabular-nums">
          {" "}
          · {formatGames(matchup.games)}
        </span>
      ) : null}
    </span>
    <span className="flex items-center gap-2">
      <MatchupStatusPill status={matchup.status} />
      {mine ? (
        <Link
          className="text-primary text-xs font-semibold"
          params={{ id: leagueId, matchupId: matchup.id }}
          search={code ? { code } : {}}
          to="/leagues/$id/matches/$matchupId"
        >
          Open
        </Link>
      ) : null}
    </span>
  </li>
);

const SkipWeekButton = ({
  leagueId,
  skipped,
  weekNumber,
}: {
  leagueId: string;
  skipped: boolean;
  weekNumber: number;
}) => {
  const skip = useSkipWeek(leagueId);
  return (
    <Button
      disabled={skip.isPending}
      onClick={() =>
        skip.mutate(
          { undo: skipped, weekNumber },
          {
            onError: (error) => toast.error(leagueOpsErrorMessage(error)),
            onSuccess: () =>
              toast.success(
                skipped ? "You're back in this week" : "Week skipped"
              ),
          }
        )
      }
      size="sm"
      type="button"
      variant="outline"
    >
      {skipped ? "Undo my skip" : "Skip this week"}
    </Button>
  );
};

const WeekCard = ({
  code,
  detail,
  userId,
  week,
}: {
  code: string | undefined;
  detail: PublicLeagueDetail;
  userId: string | undefined;
  week: BoardWeek;
}) => {
  const open = week.status !== null && OPEN_WEEK.has(week.status);
  // Wave 5 servers say whether the viewer skipped (A.4). Older ones only
  // show a void matchup, which may be the opponent's skip; the server then
  // answers WEEK_NOT_SKIPPED with friendly copy.
  const skipped =
    readViewerSkipped(week) ?? viewerSkippedWeek(week.matchups, userId);
  // The server refuses a skip once the viewer's match has a score.
  const scored = week.matchups.some(
    (matchup) =>
      isMine(matchup, userId) &&
      matchup.status !== "void" &&
      (matchup.games.length > 0 || isFinalStatus(matchup.status))
  );
  const due = open ? formatDueCountdown(week.dueAt) : null;
  const ordered = week.matchups.toSorted(
    (left, right) =>
      Number(isMine(right, userId)) - Number(isMine(left, userId))
  );
  return (
    <li
      className={cn(
        "space-y-3 rounded-lg border p-4",
        open ? "border-primary" : "border-border"
      )}
      data-week={week.weekNumber}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold">Week {week.weekNumber}</h3>
          <LeaguePill tone={open ? "primary" : "neutral"}>
            {weekLabel(week.status)}
          </LeaguePill>
          {skipped ? <LeaguePill>Week off</LeaguePill> : null}
        </div>
        <div className="flex items-center gap-2">
          {week.dueAt ? (
            <span className="text-muted-foreground text-xs">
              {due ? `${due} · ` : ""}Due{" "}
              {formatSessionWhen(week.dueAt, detail.league.timeZone)}
            </span>
          ) : null}
          {open && detail.viewer.onRoster && !scored ? (
            <SkipWeekButton
              leagueId={detail.league.id}
              skipped={skipped}
              weekNumber={week.weekNumber}
            />
          ) : null}
        </div>
      </div>
      {ordered.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          Matches post when the week opens.
        </p>
      ) : (
        <ul className="space-y-2">
          {ordered.map((matchup) => (
            <WeekMatchRow
              code={code}
              key={matchup.id}
              leagueId={detail.league.id}
              matchup={matchup}
              mine={isMine(matchup, userId)}
            />
          ))}
        </ul>
      )}
    </li>
  );
};

/** Hands-off park leagues: one card per week, with Skip this week. */
export const ParkWeekView = ({
  code,
  detail,
}: {
  code?: string;
  detail: PublicLeagueDetail;
}) => {
  const { data: auth } = authClient.useSession();
  const board = useLeagueBoard(detail.league.id, code);
  const weeks = boardWeeks(board.data);

  return (
    <section
      aria-label="Weekly matches"
      className="border-border bg-card space-y-3 rounded-lg border p-5"
    >
      <div className="space-y-1">
        <h2 className="text-base font-bold">Weekly matches</h2>
        <p className="text-muted-foreground text-xs">
          Each week you get a match. Set a time with your opponent, play before
          the deadline and send the score. Can&apos;t make it? Skip the week
          once it opens.
        </p>
      </div>
      {board.isPending ? (
        <div className="bg-muted h-24 animate-pulse rounded-lg" />
      ) : null}
      {board.error ? (
        <p className="text-muted-foreground text-sm">
          We couldn&apos;t load this week&apos;s matches.
        </p>
      ) : null}
      {board.data && weeks.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Week 1 opens when the season starts.
        </p>
      ) : null}
      {weeks.length > 0 ? (
        <ol className="space-y-3">
          {weeks.toReversed().map((week) => (
            <WeekCard
              code={code}
              detail={detail}
              key={week.weekNumber}
              userId={auth?.user.id}
              week={week}
            />
          ))}
        </ol>
      ) : null}
    </section>
  );
};
