import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import {
  buildScoreSubmission,
  confirmSubmission,
  scheduleRowLabel,
  tournamentCard,
} from "@/lib/active-mode";
import type { ActiveModeEvent, ActiveModeNextMatch } from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";

type ActiveMode = ReturnType<typeof useActiveMode>;

export const actionClass = (primary = false) =>
  cn(
    "flex h-10 items-center justify-center border px-3 text-sm font-semibold disabled:opacity-60",
    primary
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-background text-foreground hover:bg-muted"
  );

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const Stepper = ({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (value: number) => void;
  value: number;
}) => (
  <div className="border-border bg-background flex-1 border p-2 text-center">
    <p className="text-muted-foreground truncate text-[11px]">{label}</p>
    <div className="mt-1 flex items-center justify-between">
      <button
        aria-label={`${label} minus one`}
        className="size-9 text-lg font-bold"
        onClick={() => onChange(Math.max(0, value - 1))}
        type="button"
      >
        −
      </button>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <button
        aria-label={`${label} plus one`}
        className="size-9 text-lg font-bold"
        onClick={() => onChange(Math.min(99, value + 1))}
        type="button"
      >
        +
      </button>
    </div>
  </div>
);

/** Two steppers, mine against theirs, then send. */
const ScoreForm = ({
  eventId,
  match,
  mode,
  onDone,
}: {
  eventId: string;
  match: ActiveModeNextMatch;
  mode: ActiveMode;
  onDone: () => void;
}) => {
  const [mine, setMine] = useState(11);
  const [theirs, setTheirs] = useState(7);
  const send = () => {
    const score = buildScoreSubmission(match, mine, theirs);
    if ("error" in score) {
      toast.error(score.error);
      return;
    }
    mode.reportScore.mutate(
      { eventId, matchId: match.id, score },
      {
        onError: (error) => toast.error(error.message || "Score not sent"),
        onSuccess: () => {
          toast.success(
            `Score sent. ${match.opponentLabel ?? "Your opponent"} confirms it.`
          );
          onDone();
        },
      }
    );
  };
  return (
    <div className="border-border bg-background mt-3 border p-3">
      <p className="text-xs font-semibold">Final score</p>
      <div className="mt-2 flex gap-2">
        <Stepper label="You" onChange={setMine} value={mine} />
        <Stepper
          label={match.opponentLabel ?? "Opponent"}
          onChange={setTheirs}
          value={theirs}
        />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button className={actionClass()} onClick={onDone} type="button">
          Cancel
        </button>
        <button
          className={actionClass(true)}
          disabled={mode.reportScore.isPending}
          onClick={send}
          type="button"
        >
          {mode.reportScore.isPending ? "Sending…" : "Send score"}
        </button>
      </div>
    </div>
  );
};

/** The state-driven card: where the player stands and the one thing to do. */
export const TournamentCard = ({
  event,
  mode,
  onClose,
}: {
  event: ActiveModeEvent;
  mode: ActiveMode;
  onClose: () => void;
}) => {
  const card = tournamentCard(event);
  const match = event.nextMatch;
  const [scoring, setScoring] = useState(false);

  const checkIn = () =>
    mode.eventCheckIn.mutate(event.id, {
      onError: (error) => toast.error(error.message || "Check-in failed"),
      onSuccess: () => toast.success("You're checked in"),
    });
  const confirm = () => {
    const score = match ? confirmSubmission(match) : null;
    if (!(match && score)) {
      return;
    }
    mode.reportScore.mutate(
      { eventId: event.id, matchId: match.id, score },
      {
        onError: (error) => toast.error(error.message || "Not confirmed"),
        onSuccess: () => toast.success("Score confirmed"),
      }
    );
  };

  const primary = () => {
    if (card.action === "check_in") {
      return (
        <button
          className={actionClass(true)}
          disabled={mode.eventCheckIn.isPending}
          onClick={checkIn}
          type="button"
        >
          {mode.eventCheckIn.isPending ? "Checking in…" : card.actionLabel}
        </button>
      );
    }
    if (card.action === "report_score" && match && !scoring) {
      return (
        <button
          className={actionClass(true)}
          onClick={() => setScoring(true)}
          type="button"
        >
          {card.actionLabel}
        </button>
      );
    }
    if (card.action === "confirm_score" && match) {
      return (
        <div className="grid grid-cols-2 gap-2">
          <button
            className={actionClass()}
            onClick={() => setScoring(true)}
            type="button"
          >
            That&apos;s wrong
          </button>
          <button
            className={actionClass(true)}
            disabled={mode.reportScore.isPending}
            onClick={confirm}
            type="button"
          >
            {card.actionLabel}
          </button>
        </div>
      );
    }
    if (card.action === "bracket") {
      return (
        <Link
          className={actionClass(true)}
          onClick={onClose}
          params={{ id: event.id }}
          to="/events/$id/bracket"
        >
          {card.actionLabel}
        </Link>
      );
    }
    return null;
  };

  const { losses, wins } = event.viewer.record;
  return (
    <section
      className="border-border bg-card border p-4"
      data-testid="tournament-card"
    >
      <p className="text-base font-bold">{card.title}</p>
      {card.detail ? (
        <p className="text-muted-foreground mt-1 text-sm">{card.detail}</p>
      ) : null}
      {wins + losses > 0 || event.viewer.rank ? (
        <p className="mt-2 text-xs font-semibold tabular-nums">
          {wins}–{losses}
          {event.viewer.rank ? ` · #${event.viewer.rank} in standings` : ""}
        </p>
      ) : null}
      {scoring && match ? (
        <ScoreForm
          eventId={event.id}
          match={match}
          mode={mode}
          onDone={() => setScoring(false)}
        />
      ) : null}
      {scoring ? null : <div className="mt-3 grid">{primary()}</div>}
    </section>
  );
};

/** My matches, courts in use and the top of the standings. */
export const TournamentDetails = ({
  event,
  onClose,
}: {
  event: ActiveModeEvent;
  onClose: () => void;
}) => (
  <>
    {event.schedule.length > 0 ? (
      <section className="mt-6">
        <h3 className="text-sm font-bold">Your matches</h3>
        <ul className="mt-2">
          {event.schedule.map((row) => (
            <li
              className="border-border flex items-center justify-between gap-3 border-t py-2 text-sm"
              key={row.id}
            >
              <span className="min-w-0 truncate">
                <span className="text-muted-foreground">R{row.round}</span> vs{" "}
                {row.opponentLabel ?? "TBD"}
              </span>
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                {row.scheduledAt && !row.score && row.status === "scheduled"
                  ? timeLabel(row.scheduledAt)
                  : scheduleRowLabel(row)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    ) : null}

    {event.courts.length > 0 ? (
      <section className="mt-6">
        <h3 className="text-sm font-bold">On the courts</h3>
        <ul className="mt-2">
          {event.courts.map((court) => (
            <li
              className={cn(
                "border-border flex items-center gap-3 border-t py-2 text-sm",
                court.mine && "font-semibold"
              )}
              key={court.matchId}
            >
              <span className="w-16 shrink-0 text-xs">{court.courtLabel}</span>
              <span className="min-w-0 flex-1 truncate">
                {court.sideOne} vs {court.sideTwo}
              </span>
              <span className="text-muted-foreground shrink-0 text-xs">
                {court.status === "in_progress" ? "Playing" : "Next"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    ) : null}

    {event.standings.length > 0 ? (
      <section className="mt-6">
        <h3 className="text-sm font-bold">Standings</h3>
        <ol className="mt-2">
          {event.standings.map((row) => (
            <li
              className="border-border flex items-center gap-3 border-t py-2 text-sm"
              key={row.userId}
            >
              <span className="text-muted-foreground w-5 text-xs">
                {row.rank}
              </span>
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="text-xs tabular-nums">
                {row.wins}–{row.losses}
              </span>
            </li>
          ))}
        </ol>
      </section>
    ) : null}

    <div className="mt-3 grid grid-cols-2 gap-2">
      <Link
        className={actionClass()}
        onClick={onClose}
        params={{ id: event.id }}
        to="/events/$id/bracket"
      >
        {event.bracketType === "round_robin" ? "Full standings" : "Bracket"}
      </Link>
      <Link
        className={actionClass()}
        onClick={onClose}
        params={{ id: event.id }}
        to="/events/$id/matches"
      >
        Schedule
      </Link>
    </div>
  </>
);
