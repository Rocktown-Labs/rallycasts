import { Button } from "@rallycaststv/ui/components/button";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import {
  computeByes,
  formatLadderStep,
  ladderMoveTone,
  pickGameDaySession,
} from "@/lib/game-day";
import type { GameDayMatchup } from "@/lib/hooks/use-game-day";
import {
  useCompleteRound,
  useGenerateRound,
  useSessionMatchups,
} from "@/lib/hooks/use-game-day";
import type { LeagueSession } from "@/lib/hooks/use-league-operations";
import {
  useEndSession,
  useLeagueCheckIns,
  useLeagueSessions,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import { formatSessionWhen, isLeagueApiCode } from "@/lib/league-ops";

import { SessionPicker } from "../check-in/check-in-panel";
import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  OpsStat,
  toastOpsError,
} from "../ops-ui";
import { SessionStatusPill } from "../schedule/schedule-panel";
import { MatchupCard } from "./matchup-card";

type League = ManagedLeagueDetail["league"];

interface ByeView {
  displayName: string;
  userId: string;
}

interface LadderMove {
  delta: number;
  fromStep: number | null;
  toStep: number | null;
  userId: string;
}

type Confirm = "endRound" | "endSession" | "extraRound" | "replaceRound" | null;

export const ByesStrip = ({
  byes,
  roundNumber,
}: {
  byes: readonly ByeView[];
  roundNumber: number;
}) =>
  byes.length > 0 ? (
    <div
      aria-label={`Byes for round ${roundNumber}`}
      className="border-border flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-4 py-3"
    >
      <span className="text-muted-foreground text-xs font-semibold uppercase">
        Sitting out round {roundNumber}
      </span>
      {byes.map((bye) => (
        <LeaguePill key={bye.userId}>{bye.displayName}</LeaguePill>
      ))}
    </div>
  ) : null;

export const LadderMoveSummary = ({
  moves,
  names,
  onClose,
}: {
  moves: readonly LadderMove[];
  names: ReadonlyMap<string, string>;
  onClose: () => void;
}) => (
  <OpsCard
    action={
      <Button onClick={onClose} size="sm" variant="ghost">
        Done
      </Button>
    }
    description="Steps move by finish in each pod. Standings are updated."
    title="Session ended · ladder moves"
  >
    {moves.length === 0 ? (
      <OpsEmpty>No ladder steps changed this session.</OpsEmpty>
    ) : (
      <ul className="divide-border divide-y text-sm">
        {moves.map((move) => {
          const tone = ladderMoveTone(move.delta);
          return (
            <li className="flex items-center gap-3 py-2" key={move.userId}>
              <span className="flex-1 truncate font-medium">
                {names.get(move.userId) ?? "Player"}
              </span>
              <span
                className={
                  tone === "climb"
                    ? "text-primary font-semibold"
                    : "text-muted-foreground"
                }
              >
                {formatLadderStep(move.toStep, move.fromStep)}
              </span>
            </li>
          );
        })}
      </ul>
    )}
  </OpsCard>
);

const ConfirmBar = ({
  busy,
  confirmLabel,
  destructive = false,
  message,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  confirmLabel: string;
  destructive?: boolean;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
}) => (
  <div
    aria-label={confirmLabel}
    className="border-border flex flex-wrap items-center gap-2 rounded-md border px-3 py-2"
  >
    <span className="flex-1 text-sm">{message}</span>
    <Button
      disabled={busy}
      onClick={onConfirm}
      size="sm"
      variant={destructive ? "destructive" : "default"}
    >
      {confirmLabel}
    </Button>
    <Button onClick={onCancel} size="sm" variant="ghost">
      Cancel
    </Button>
  </div>
);

/**
 * Who can be paired tonight. Mirrors the server: with check-in on, only
 * checked-in players; with it off, the whole roster unless sitting out.
 */
const playingTonight = <T extends { status: string }>(
  rows: readonly T[],
  checkInMode: boolean
) =>
  rows.filter((row) =>
    checkInMode
      ? row.status === "checked_in"
      : row.status !== "sitting_out" && row.status !== "withdrawn"
  );

/** Team byes arrive once per team member; show each team once. */
const uniqueByes = (byes: readonly ByeView[]) => [
  ...new Map(byes.map((bye) => [bye.userId, bye])).values(),
];

// oxlint-disable-next-line complexity -- Round controls branch on open/closed round, exhausted rounds and the forced end flows.
const Board = ({
  league,
  session,
}: {
  league: League;
  session: LeagueSession;
}) => {
  const board = useSessionMatchups(league.id, session.id);
  const active = session.status === "active";
  const desk = useLeagueCheckIns(league.id, session.id, "standing", false);
  const generate = useGenerateRound(league.id);
  const complete = useCompleteRound(league.id);
  const end = useEndSession(league.id);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [lastByes, setLastByes] = useState<{
    byes: ByeView[];
    roundNumber: number;
  } | null>(null);
  const [ladderMoves, setLadderMoves] = useState<LadderMove[] | null>(null);
  const busy = generate.isPending || complete.isPending || end.isPending;

  if (board.isPending) {
    return <OpsLoading rows={4} />;
  }
  if (!board.data) {
    return <OpsError error={board.error} onRetry={() => board.refetch()} />;
  }

  const { progress, rounds } = board.data;
  const { currentRound } = progress;
  const openRound = rounds.find((round) => round.roundNumber > currentRound);
  const nextRoundNumber = currentRound + 1;
  const names = new Map(
    (desk.data?.participants ?? []).map((row) => [row.userId, row.displayName])
  );
  const present = playingTonight(
    desk.data?.participants ?? [],
    league.checkInMode
  );
  const latest = openRound ?? rounds.at(-1);
  const byesFor = (roundNumber: number, matchups: GameDayMatchup[]) =>
    lastByes?.roundNumber === roundNumber
      ? lastByes.byes
      : computeByes(present, matchups);

  const runGenerate = (options: {
    overrideRounds?: boolean;
    replaceRound?: boolean;
  }) =>
    generate.mutate(
      {
        roundNumber: nextRoundNumber,
        sessionId: session.id,
        ...options,
      },
      {
        onError: (error) => {
          if (isLeagueApiCode(error, "ROUNDS_EXHAUSTED")) {
            setConfirm("extraRound");
            return;
          }
          setConfirm(null);
          toastOpsError(error);
        },
        onSuccess: (data) => {
          setConfirm(null);
          setLastByes({
            byes: uniqueByes(
              data.byes.map((bye) => ({
                displayName: bye.teamName ?? bye.displayName,
                userId: bye.teamId ?? bye.userId,
              }))
            ),
            roundNumber: data.roundNumber,
          });
          toast.success(
            `Round ${data.roundNumber} is set · ${data.matchups.length} matches`
          );
        },
      }
    );

  const runComplete = (force: boolean) => {
    if (!openRound) {
      return;
    }
    complete.mutate(
      { force, roundNumber: openRound.roundNumber, sessionId: session.id },
      {
        onError: (error) => {
          if (isLeagueApiCode(error, "ROUND_HAS_PENDING_MATCHUPS")) {
            setConfirm("endRound");
            return;
          }
          setConfirm(null);
          toastOpsError(error);
        },
        onSuccess: () => {
          setConfirm(null);
          toast.success(`Round ${openRound.roundNumber} is done`);
        },
      }
    );
  };

  const runEndSession = (force: boolean) =>
    end.mutate(
      { force, sessionId: session.id },
      {
        onError: (error) => {
          if (isLeagueApiCode(error, "SESSION_HAS_PENDING_MATCHUPS")) {
            setConfirm("endSession");
            return;
          }
          setConfirm(null);
          toastOpsError(error);
        },
        onSuccess: (data) => {
          setConfirm(null);
          const moves = (data as { ladderMoves?: LadderMove[] }).ladderMoves;
          if (league.containerType === "ladder") {
            setLadderMoves(moves ?? []);
          }
          toast.success("Session ended. Standings are updated.");
        },
      }
    );

  return (
    <div className="space-y-6">
      {ladderMoves ? (
        <LadderMoveSummary
          moves={ladderMoves}
          names={names}
          onClose={() => setLadderMoves(null)}
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <OpsStat
          label="Rounds done"
          tone="primary"
          value={`${currentRound} of ${league.roundsPerNight}`}
        />
        <OpsStat
          label="Matches scored"
          value={`${progress.completed} / ${progress.total}`}
        />
        <OpsStat label="Players here" value={present.length} />
      </div>

      {active ? (
        <div className="flex flex-wrap items-center gap-2">
          {openRound ? (
            <>
              <Button disabled={busy} onClick={() => runComplete(false)}>
                End round {openRound.roundNumber}
              </Button>
              <Button
                disabled={busy}
                onClick={() => setConfirm("replaceRound")}
                variant="outline"
              >
                Replace round {openRound.roundNumber}
              </Button>
            </>
          ) : (
            <Button disabled={busy} onClick={() => runGenerate({})}>
              {nextRoundNumber === 1
                ? "Generate round 1"
                : `Generate round ${nextRoundNumber}`}
            </Button>
          )}
          <Button
            className="ml-auto"
            disabled={busy}
            onClick={() => runEndSession(false)}
            variant="outline"
          >
            End session
          </Button>
        </div>
      ) : null}

      {confirm === "replaceRound" && openRound ? (
        <ConfirmBar
          busy={busy}
          confirmLabel="Replace round"
          message={`Throw out round ${openRound.roundNumber} and pair it again from who's here now?`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => runGenerate({ replaceRound: true })}
        />
      ) : null}
      {confirm === "extraRound" ? (
        <ConfirmBar
          busy={busy}
          confirmLabel="Add extra round"
          message={`This league plans ${league.roundsPerNight} rounds a night. Play an extra one?`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => runGenerate({ overrideRounds: true })}
        />
      ) : null}
      {confirm === "endRound" ? (
        <ConfirmBar
          busy={busy}
          confirmLabel="Void and end round"
          destructive
          message="Some matches have no score. Void them and end the round?"
          onCancel={() => setConfirm(null)}
          onConfirm={() => runComplete(true)}
        />
      ) : null}
      {confirm === "endSession" ? (
        <ConfirmBar
          busy={busy}
          confirmLabel="End anyway"
          destructive
          message="Some matches still need scores. End the session anyway?"
          onCancel={() => setConfirm(null)}
          onConfirm={() => runEndSession(true)}
        />
      ) : null}

      {latest && active ? (
        <ByesStrip
          byes={byesFor(latest.roundNumber, latest.matchups)}
          roundNumber={latest.roundNumber}
        />
      ) : null}

      {rounds.length === 0 ? (
        <OpsEmpty>
          {active
            ? "No rounds yet. Generate round 1 when everyone is checked in."
            : "No matches were played in this session."}
        </OpsEmpty>
      ) : (
        rounds
          .toSorted((left, right) => right.roundNumber - left.roundNumber)
          .map((round) => (
            <section className="space-y-3" key={round.roundNumber}>
              <h3 className="flex items-center gap-2 text-sm font-bold">
                Round {round.roundNumber}
                {round.roundNumber <= currentRound ? (
                  <LeaguePill tone="primary">Done</LeaguePill>
                ) : (
                  <LeaguePill>In play</LeaguePill>
                )}
              </h3>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {round.matchups.map((matchup) => (
                  <MatchupCard
                    key={matchup.id}
                    leagueId={league.id}
                    matchup={matchup}
                    readOnly={!active}
                  />
                ))}
              </div>
            </section>
          ))
      )}
    </div>
  );
};

/** Game Day: live rounds, scoring and session wrap-up (spec §7.8, 2A-11). */
export const MatchupsPanel = ({
  league,
  onSelectSession,
  sessionId,
}: {
  league: League;
  onSelectSession: (sessionId: string) => void;
  sessionId?: string;
}) => {
  const sessions = useLeagueSessions(league.id);
  const rows = sessions.data?.sessions ?? [];
  const session = pickGameDaySession(rows, sessionId);

  if (sessions.isPending) {
    return <OpsLoading rows={4} />;
  }
  if (sessions.error) {
    return (
      <OpsError error={sessions.error} onRetry={() => sessions.refetch()} />
    );
  }
  if (!session) {
    return (
      <OpsCard title="Game Day">
        <OpsEmpty>
          No sessions yet.{" "}
          <Link
            className="text-primary font-semibold"
            params={{ id: league.id }}
            to="/u/organizer/leagues/$id/schedule"
          >
            Build the schedule
          </Link>{" "}
          to start pairing matches.
        </OpsEmpty>
      </OpsCard>
    );
  }

  const notStarted =
    session.status === "scheduled" || session.status === "check_in";

  return (
    <div className="space-y-6">
      <section className="border-border bg-card space-y-3 rounded-lg border p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-bold">
            {session.title ?? `Week ${session.weekNumber}`}
          </h2>
          <SessionStatusPill status={session.status} />
          <span className="text-muted-foreground text-sm">
            {formatSessionWhen(session.scheduledAt, league.timeZone)}
          </span>
          <div className="ml-auto">
            <SessionPicker
              onChange={onSelectSession}
              selectedId={session.id}
              sessions={rows}
              timeZone={league.timeZone}
            />
          </div>
        </div>
        {notStarted ? (
          <p className="text-muted-foreground text-sm">
            This session hasn&apos;t started.{" "}
            <Link
              className="text-primary font-semibold"
              params={{ id: league.id }}
              search={{ sessionId: session.id }}
              to="/u/organizer/leagues/$id/check-in"
            >
              Open the check-in desk
            </Link>{" "}
            to check players in and start it.
          </p>
        ) : null}
      </section>
      {notStarted ? null : (
        <Board key={session.id} league={league} session={session} />
      )}
    </div>
  );
};
