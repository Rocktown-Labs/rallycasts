import { Button } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";

import type {
  CheckInSort,
  DeskParticipant,
} from "@/lib/hooks/use-league-operations";
import {
  useTapCheckIn,
  useUpdateCheckIn,
  useWithdrawCheckIn,
} from "@/lib/hooks/use-league-operations";

import { LeaguePill } from "../league-badges";
import { OpsEmpty, OpsStat, PlayerAvatar, toastOpsError } from "../ops-ui";

export const SORT_OPTIONS: { label: string; value: CheckInSort }[] = [
  { label: "Standing", value: "standing" },
  { label: "Rating", value: "rating" },
  { label: "Name", value: "name" },
];

export const SortToggle = ({
  onChange,
  value,
}: {
  onChange: (value: CheckInSort) => void;
  value: CheckInSort;
}) => (
  <fieldset className="border-border inline-flex rounded-lg border p-0.5">
    <legend className="sr-only">Sort players</legend>
    {SORT_OPTIONS.map((option) => (
      <button
        aria-pressed={value === option.value}
        className={cn(
          "rounded-md px-3 py-1 text-sm font-semibold",
          value === option.value
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground"
        )}
        key={option.value}
        onClick={() => onChange(option.value)}
        type="button"
      >
        {option.label}
      </button>
    ))}
  </fieldset>
);

export const CheckInCounts = ({
  counts,
}: {
  counts: {
    checkedIn: number;
    notCheckedIn: number;
    playing: number;
    roster: number;
    sittingOut: number;
  };
}) => (
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
    <OpsStat label="Checked in" tone="primary" value={counts.checkedIn} />
    <OpsStat label="Playing" value={counts.playing} />
    <OpsStat label="Sitting out" value={counts.sittingOut} />
    <OpsStat label="Not here yet" value={counts.notCheckedIn} />
  </div>
);

/** Plain-words state for one desk row. */
export const participantStateLabel = (
  participant: Pick<
    DeskParticipant,
    "availableFromRound" | "late" | "method" | "status"
  >,
  currentRound: number
) => {
  if (participant.status === "sitting_out") {
    return "Sitting out";
  }
  if (participant.status === "withdrawn") {
    return "Left";
  }
  if (participant.status !== "checked_in") {
    return "Not here yet";
  }
  if (participant.late && participant.availableFromRound > currentRound) {
    return `Late · joins Round ${participant.availableFromRound}`;
  }
  return participant.method === "qr" ? "Checked in (QR)" : "Checked in";
};

const ParticipantRow = ({
  currentRound,
  leagueId,
  participant,
  readOnly,
  sessionId,
  showStanding,
}: {
  currentRound: number;
  leagueId: string;
  participant: DeskParticipant;
  readOnly: boolean;
  sessionId: string;
  showStanding: boolean;
}) => {
  const tap = useTapCheckIn(leagueId);
  const update = useUpdateCheckIn(leagueId);
  const withdraw = useWithdrawCheckIn(leagueId);
  const busy = tap.isPending || update.isPending || withdraw.isPending;
  const onError = toastOpsError;
  const { userId } = participant;
  const here = participant.status === "checked_in";
  const waiting =
    here && participant.late && participant.availableFromRound > currentRound;
  const absent =
    participant.status === "not_checked_in" ||
    participant.status === "withdrawn";

  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-3 py-3",
        absent && "opacity-80"
      )}
      data-testid={`participant-${userId}`}
    >
      {showStanding ? (
        <span className="text-muted-foreground w-7 text-right text-sm font-bold tabular-nums">
          {participant.ladderStep ?? participant.standingRank ?? "–"}
        </span>
      ) : null}
      <PlayerAvatar image={participant.image} name={participant.displayName} />
      <div className="min-w-32 flex-1">
        <p className="truncate text-sm font-semibold">
          {participant.displayName}
        </p>
        <p className="text-muted-foreground truncate text-xs">
          {participant.teamName ? `${participant.teamName} · ` : ""}
          {participant.rating === null
            ? "No rating"
            : `Rating ${participant.rating}`}
        </p>
      </div>
      <LeaguePill tone={here ? "primary" : "neutral"}>
        {participantStateLabel(participant, currentRound)}
      </LeaguePill>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-1">
          {absent ? (
            <>
              <Button
                disabled={busy}
                onClick={() => tap.mutate({ sessionId, userId }, { onError })}
                size="sm"
              >
                Check in
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  tap.mutate(
                    { sessionId, status: "sitting_out", userId },
                    { onError }
                  )
                }
                size="sm"
                variant="ghost"
              >
                Sitting out
              </Button>
            </>
          ) : null}
          {waiting ? (
            <Button
              disabled={busy}
              onClick={() =>
                update.mutate(
                  { json: { playNow: true }, sessionId, userId },
                  { onError }
                )
              }
              size="sm"
            >
              Play now
            </Button>
          ) : null}
          {here ? (
            <Button
              disabled={busy}
              onClick={() =>
                update.mutate(
                  { json: { status: "sitting_out" }, sessionId, userId },
                  { onError }
                )
              }
              size="sm"
              variant="outline"
            >
              Sit out
            </Button>
          ) : null}
          {participant.status === "sitting_out" ? (
            <Button
              disabled={busy}
              onClick={() =>
                update.mutate(
                  { json: { status: "checked_in" }, sessionId, userId },
                  { onError }
                )
              }
              size="sm"
              variant="outline"
            >
              Rejoin
            </Button>
          ) : null}
          {absent ? null : (
            <Button
              aria-label={`Undo check-in for ${participant.displayName}`}
              disabled={busy}
              onClick={() =>
                withdraw.mutate({ sessionId, userId }, { onError })
              }
              size="sm"
              variant="ghost"
            >
              Undo
            </Button>
          )}
        </div>
      )}
    </li>
  );
};

export const CheckInList = ({
  currentRound,
  leagueId,
  participants,
  readOnly = false,
  sessionId,
  sort,
}: {
  currentRound: number;
  leagueId: string;
  participants: DeskParticipant[];
  readOnly?: boolean;
  sessionId: string;
  sort: CheckInSort;
}) => {
  if (participants.length === 0) {
    return (
      <OpsEmpty>
        No one on the roster yet. Add players on the Roster tab first.
      </OpsEmpty>
    );
  }
  return (
    <ul aria-label="Players" className="divide-border divide-y">
      {participants.map((participant) => (
        <ParticipantRow
          currentRound={currentRound}
          key={participant.userId}
          leagueId={leagueId}
          participant={participant}
          readOnly={readOnly}
          sessionId={sessionId}
          showStanding={sort === "standing"}
        />
      ))}
    </ul>
  );
};
