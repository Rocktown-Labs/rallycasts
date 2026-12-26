import { Button, buttonVariants } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { Info } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useGenerateRound } from "@/lib/hooks/use-game-day";
import type {
  CheckInSort,
  LeagueSession,
} from "@/lib/hooks/use-league-operations";
import {
  useEndSession,
  useLeagueCheckIns,
  useLeagueSessions,
  useStartSession,
  useUpdateSession,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import {
  formatSessionWhen,
  isLeagueApiCode,
  pickDeskSession,
  sessionStatusLabel,
} from "@/lib/league-ops";

import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  toastOpsError,
} from "../ops-ui";
import { SessionStatusPill } from "../schedule/schedule-panel";
import { selectClassName } from "../wizard/field";
import { CheckInCounts, CheckInList, SortToggle } from "./check-in-list";
import { QrCodeCard } from "./qr-code-card";

type League = ManagedLeagueDetail["league"];

const OPEN_STATUSES = new Set(["active", "check_in", "scheduled"]);

export const SessionPicker = ({
  onChange,
  selectedId,
  sessions,
  timeZone,
}: {
  onChange: (sessionId: string) => void;
  selectedId: string;
  sessions: LeagueSession[];
  timeZone: string | null | undefined;
}) => (
  <select
    aria-label="Session"
    className={cn(selectClassName, "sm:w-80")}
    onChange={(event) => onChange(event.target.value)}
    value={selectedId}
  >
    {sessions.map((session) => (
      <option key={session.id} value={session.id}>
        Week {session.weekNumber} ·{" "}
        {formatSessionWhen(session.scheduledAt, timeZone)}
        {OPEN_STATUSES.has(session.status)
          ? ""
          : ` (${sessionStatusLabel(session.status)})`}
      </option>
    ))}
  </select>
);

const SessionControls = ({
  leagueId,
  session,
}: {
  leagueId: string;
  session: LeagueSession;
}) => {
  const [confirmForce, setConfirmForce] = useState(false);
  const update = useUpdateSession(leagueId);
  const start = useStartSession(leagueId);
  const end = useEndSession(leagueId);
  const generate = useGenerateRound(leagueId);
  const navigate = useNavigate();
  const busy =
    update.isPending || start.isPending || end.isPending || generate.isPending;
  const goToMatchups = () =>
    navigate({
      params: { id: leagueId },
      search: { sessionId: session.id },
      to: "/u/organizer/leagues/$id/matchups",
    });
  const onError = toastOpsError;

  const endSession = (force: boolean) =>
    end.mutate(
      { force, sessionId: session.id },
      {
        onError: (error) => {
          if (isLeagueApiCode(error, "SESSION_HAS_PENDING_MATCHUPS")) {
            setConfirmForce(true);
            return;
          }
          onError(error);
        },
        onSuccess: () => {
          setConfirmForce(false);
          toast.success("Session ended. Standings are updated.");
        },
      }
    );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SessionStatusPill status={session.status} />
      {session.status === "active" && session.currentRound > 0 ? (
        <span className="text-muted-foreground text-sm">
          Round {session.currentRound}
          {session.roundCount ? ` of ${session.roundCount}` : ""}
        </span>
      ) : null}
      <div className="ml-auto flex flex-wrap gap-2">
        {session.status === "scheduled" ? (
          <Button
            disabled={busy}
            onClick={() =>
              update.mutate(
                { json: { status: "check_in" }, sessionId: session.id },
                { onError, onSuccess: () => toast.success("Check-in is open") }
              )
            }
            variant="outline"
          >
            Open check-in
          </Button>
        ) : null}
        {session.status === "scheduled" || session.status === "check_in" ? (
          <Button
            disabled={busy}
            onClick={() =>
              start.mutate(session.id, {
                onError,
                onSuccess: () => toast.success("Session started"),
              })
            }
          >
            Start session
          </Button>
        ) : null}
        {session.status === "active" && session.currentRound === 0 ? (
          <Button
            disabled={busy}
            onClick={() =>
              generate.mutate(
                { roundNumber: 1, sessionId: session.id },
                {
                  onError: (error) => {
                    if (isLeagueApiCode(error, "ROUND_ALREADY_GENERATED")) {
                      goToMatchups();
                      return;
                    }
                    onError(error);
                  },
                  onSuccess: () => {
                    toast.success("Round 1 is set");
                    goToMatchups();
                  },
                }
              )
            }
          >
            Generate Round 1
          </Button>
        ) : null}
        {session.status === "active" || session.status === "completed" ? (
          <Link
            className={buttonVariants({ variant: "outline" })}
            params={{ id: leagueId }}
            search={{ sessionId: session.id }}
            to="/u/organizer/leagues/$id/matchups"
          >
            Go to Matchups
          </Link>
        ) : null}
        {session.status === "active" && !confirmForce ? (
          <Button
            disabled={busy}
            onClick={() => endSession(false)}
            variant="outline"
          >
            End session
          </Button>
        ) : null}
        {confirmForce ? (
          <>
            <span className="text-sm">
              Some matches still need scores. End anyway?
            </span>
            <Button
              disabled={busy}
              onClick={() => endSession(true)}
              variant="destructive"
            >
              End anyway
            </Button>
            <Button onClick={() => setConfirmForce(false)} variant="ghost">
              Keep playing
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
};

const DeskBody = ({
  league,
  session,
}: {
  league: League;
  session: LeagueSession;
}) => {
  const [sort, setSort] = useState<CheckInSort>("standing");
  const closed =
    session.status === "completed" || session.status === "cancelled";
  const desk = useLeagueCheckIns(league.id, session.id, sort, !closed);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <OpsCard
        action={<SortToggle onChange={setSort} value={sort} />}
        title="Who's here"
      >
        {desk.data ? <CheckInCounts counts={desk.data.counts} /> : null}
        {desk.isPending ? <OpsLoading rows={4} /> : null}
        {desk.error ? (
          <OpsError error={desk.error} onRetry={() => desk.refetch()} />
        ) : null}
        {closed ? (
          <p className="text-muted-foreground text-sm">
            This session is {session.status}. Check-ins are read-only.
          </p>
        ) : null}
        {desk.data ? (
          <CheckInList
            currentRound={desk.data.session.currentRound}
            leagueId={league.id}
            participants={desk.data.participants}
            readOnly={closed}
            sessionId={session.id}
            sort={sort}
          />
        ) : null}
      </OpsCard>
      <QrCodeCard
        key={session.id}
        leagueId={league.id}
        session={session}
        timeZone={league.timeZone}
      />
    </div>
  );
};

export const CheckInPanel = ({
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
  const session =
    rows.find((row) => row.id === sessionId) ?? pickDeskSession(rows);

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
      <OpsCard title="Check-in desk">
        <OpsEmpty>
          No upcoming sessions.{" "}
          <Link
            className="text-primary font-semibold"
            params={{ id: league.id }}
            to="/u/organizer/leagues/$id/schedule"
          >
            Build the schedule
          </Link>{" "}
          to open check-in.
        </OpsEmpty>
      </OpsCard>
    );
  }

  return (
    <div className="space-y-6">
      {league.checkInMode ? null : (
        <p className="border-border bg-card text-muted-foreground flex items-start gap-2 rounded-lg border px-4 py-3 text-sm">
          <Info aria-hidden className="text-primary mt-0.5 size-4 shrink-0" />
          Check-in is optional for this league — all active roster members play
          unless marked sitting out.
        </p>
      )}
      <section className="border-border bg-card space-y-3 rounded-lg border p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-bold">
            {session.title ?? `Week ${session.weekNumber}`}
          </h2>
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
        <SessionControls
          key={session.id}
          leagueId={league.id}
          session={session}
        />
      </section>
      <DeskBody key={session.id} league={league} session={session} />
    </div>
  );
};
