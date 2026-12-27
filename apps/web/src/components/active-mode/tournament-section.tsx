import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import {
  buildScoreSubmission,
  confirmSubmission,
  recordLine,
  tournamentCard,
} from "@/lib/active-mode";
import type { ActiveModeEvent, ActiveModeNextMatch } from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";

type ActiveMode = ReturnType<typeof useActiveMode>;

/** Rounded buttons, the same as the rest of the app. Never square. */
export const actionClass = (primary = false) =>
  cn(
    "flex h-11 items-center justify-center rounded-lg border px-4 text-sm font-semibold transition-colors disabled:opacity-60",
    primary
      ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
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
  <div className="border-border bg-background flex-1 rounded-xl border p-2 text-center">
    <p className="text-muted-foreground truncate text-[11px]">{label}</p>
    <div className="mt-1 flex items-center justify-between">
      <button
        aria-label={`${label} minus one`}
        className="hover:bg-muted size-10 rounded-lg text-lg font-bold"
        onClick={() => onChange(Math.max(0, value - 1))}
        type="button"
      >
        −
      </button>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <button
        aria-label={`${label} plus one`}
        className="hover:bg-muted size-10 rounded-lg text-lg font-bold"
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
    <div className="mt-3" data-testid="score-form">
      <div className="flex gap-2">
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

/** "Court 3 · Round 2 · 3:30 PM" for the next match, when there is one. */
const nextMatchChips = (event: ActiveModeEvent) => {
  const match = event.nextMatch;
  if (!match || event.viewer.state === "finished") {
    return [];
  }
  return [
    match.courtLabel,
    `Round ${match.round}`,
    match.scheduledAt && match.status === "scheduled"
      ? timeLabel(match.scheduledAt)
      : null,
  ].filter((chip): chip is string => Boolean(chip));
};

/**
 * The one card for a tournament: where the player stands, their next match
 * and the one thing to do now. Arriving at the park already checked them in.
 */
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
    if (card.action === "report_score" && match) {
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
    // The bracket is one tap away in the tiles below; only lead with it
    // when it is the result the player came back for.
    if (card.action === "bracket" && event.viewer.state === "finished") {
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

  const record = recordLine(event);
  const chips = nextMatchChips(event);
  const cta = scoring ? null : primary();
  return (
    <section
      className="border-border bg-card rounded-xl border p-4"
      data-testid="tournament-card"
    >
      <p className="text-base leading-snug font-bold">{card.title}</p>
      {card.detail ? (
        <p className="text-muted-foreground mt-1 text-sm">{card.detail}</p>
      ) : null}
      {chips.length > 0 || record ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <span
              className="bg-muted rounded-full px-2.5 py-1 text-xs font-semibold"
              key={chip}
            >
              {chip}
            </span>
          ))}
          {record ? (
            <span className="text-muted-foreground rounded-full px-1 py-1 text-xs tabular-nums">
              {record}
            </span>
          ) : null}
        </div>
      ) : null}
      {scoring && match ? (
        <ScoreForm
          eventId={event.id}
          match={match}
          mode={mode}
          onDone={() => setScoring(false)}
        />
      ) : null}
      {cta ? <div className="mt-3 grid">{cta}</div> : null}
    </section>
  );
};
