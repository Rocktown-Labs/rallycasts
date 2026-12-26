import { env } from "@rallycaststv/env/web";
import { Button, buttonVariants } from "@rallycaststv/ui/components/button";
import { Link } from "@tanstack/react-router";
import { CalendarDays, CalendarPlus, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type { LeagueSession } from "@/lib/hooks/use-league-operations";
import {
  useDeleteSession,
  useLeagueSessions,
  useStartSession,
  useUpdateSession,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import { formatLeagueRhythm } from "@/lib/league-labels";
import {
  formatSessionWhen,
  groupSessionsByMonth,
  sessionActions,
  sessionStatusLabel,
  DEFAULT_SESSION_TIME,
  shortZoneName,
} from "@/lib/league-ops";
import { leagueCalendarUrl, leagueLinkCode } from "@/lib/league-wave5";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  toastOpsError,
} from "../ops-ui";
import { GenerateScheduleForm } from "./generate-schedule-form";
import { SessionForm } from "./session-form";

type League = ManagedLeagueDetail["league"];

const LIVE_STATUSES = new Set(["active", "check_in"]);

const statusTone = (status: string) => {
  if (status === "active") {
    return "solid";
  }
  return LIVE_STATUSES.has(status) ? "primary" : "neutral";
};

export const SessionStatusPill = ({ status }: { status: string }) => (
  <LeaguePill tone={statusTone(status)}>
    {sessionStatusLabel(status)}
  </LeaguePill>
);

const SessionRowActions = ({
  leagueId,
  onEdit,
  session,
}: {
  leagueId: string;
  onEdit: () => void;
  session: LeagueSession;
}) => {
  const [confirm, setConfirm] = useState<"cancel" | "delete" | null>(null);
  const actions = sessionActions(session.status);
  const update = useUpdateSession(leagueId);
  const remove = useDeleteSession(leagueId);
  const start = useStartSession(leagueId);
  const onError = toastOpsError;
  const busy = update.isPending || remove.isPending || start.isPending;

  if (confirm) {
    return (
      <div className="flex items-center gap-1">
        <Button
          disabled={busy}
          onClick={() => {
            if (confirm === "delete") {
              remove.mutate(session.id, {
                onError,
                onSuccess: (body) => {
                  toast.success(
                    body.deleted ? "Session deleted" : "Session cancelled"
                  );
                  setConfirm(null);
                },
              });
              return;
            }
            update.mutate(
              { json: { status: "cancelled" }, sessionId: session.id },
              {
                onError,
                onSuccess: () => {
                  toast.success("Session cancelled");
                  setConfirm(null);
                },
              }
            );
          }}
          size="sm"
          variant="destructive"
        >
          {confirm === "delete" ? "Delete session" : "Cancel session"}
        </Button>
        <Button onClick={() => setConfirm(null)} size="sm" variant="ghost">
          Keep
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {actions.canOpenCheckIn ? (
        <Button
          disabled={busy}
          onClick={() =>
            update.mutate(
              { json: { status: "check_in" }, sessionId: session.id },
              {
                onError,
                onSuccess: () => toast.success("Check-in is open"),
              }
            )
          }
          size="sm"
          variant="outline"
        >
          Open check-in
        </Button>
      ) : null}
      {LIVE_STATUSES.has(session.status) ? (
        <Link
          className="border-primary text-primary hover:bg-primary hover:text-primary-foreground inline-flex h-7 items-center rounded-md border px-2.5 text-sm font-semibold"
          params={{ id: leagueId }}
          search={{ sessionId: session.id }}
          to="/u/organizer/leagues/$id/check-in"
        >
          Check-in desk
        </Link>
      ) : null}
      {actions.canStart ? (
        <Button
          disabled={busy}
          onClick={() =>
            start.mutate(session.id, {
              onError,
              onSuccess: () => toast.success("Session started"),
            })
          }
          size="sm"
        >
          Start
        </Button>
      ) : null}
      {actions.canEdit ? (
        <Button onClick={onEdit} size="sm" variant="ghost">
          Edit
        </Button>
      ) : null}
      {actions.canDelete ? (
        <Button onClick={() => setConfirm("delete")} size="sm" variant="ghost">
          Delete
        </Button>
      ) : null}
      {actions.canCancel && !actions.canDelete ? (
        <Button onClick={() => setConfirm("cancel")} size="sm" variant="ghost">
          Cancel
        </Button>
      ) : null}
    </div>
  );
};

const SessionRow = ({
  league,
  session,
}: {
  league: League;
  session: LeagueSession;
}) => {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="py-3">
        <SessionForm
          defaultTime={league.startTime ?? DEFAULT_SESSION_TIME}
          leagueId={league.id}
          onDone={() => setEditing(false)}
          session={session}
          timeZone={league.timeZone}
        />
      </li>
    );
  }
  return (
    <li
      className="flex flex-wrap items-center gap-3 py-3"
      data-testid={`session-${session.id}`}
    >
      <div className="border-border bg-background flex size-11 shrink-0 flex-col items-center justify-center rounded-lg border">
        <span className="text-muted-foreground text-[10px] font-semibold uppercase">
          Wk
        </span>
        <span className="text-sm font-bold tabular-nums">
          {session.weekNumber}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">
          {formatSessionWhen(session.scheduledAt, league.timeZone)}
        </p>
        <p className="text-muted-foreground text-xs">
          {session.title ?? `Session ${session.sessionNumber}`}
          {session.checkedInCount > 0
            ? ` · ${session.checkedInCount} checked in`
            : ""}
        </p>
      </div>
      <SessionStatusPill status={session.status} />
      <SessionRowActions
        leagueId={league.id}
        onEdit={() => setEditing(true)}
        session={session}
      />
    </li>
  );
};

export const SchedulePanel = ({ league }: { league: League }) => {
  const [mode, setMode] = useState<"generate" | "single" | null>(null);
  const sessions = useLeagueSessions(league.id);
  const rows = sessions.data?.sessions ?? [];
  const groups = groupSessionsByMonth(rows, league.timeZone);
  const upcoming = rows.find((row) => row.status === "scheduled") ?? rows[0];
  const zoneLabel = upcoming
    ? shortZoneName(league.timeZone, new Date(upcoming.scheduledAt))
    : shortZoneName(league.timeZone);

  return (
    <OpsCard
      action={
        mode ? null : (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setMode("generate")}>
              <CalendarPlus aria-hidden className="size-4" /> Generate season
            </Button>
            <Button onClick={() => setMode("single")} variant="outline">
              <Plus aria-hidden className="size-4" /> Add one session
            </Button>
            <a
              className={buttonVariants({ variant: "outline" })}
              href={leagueCalendarUrl(
                env.VITE_SERVER_URL,
                league.id,
                leagueLinkCode(league.visibility, undefined, league.joinCode)
              )}
            >
              <CalendarDays aria-hidden className="size-4" /> Calendar (.ics)
            </a>
          </div>
        )
      }
      description={`${formatLeagueRhythm(league)} · Times in ${zoneLabel}`}
      title="Schedule"
    >
      {mode === "generate" ? (
        <GenerateScheduleForm league={league} onDone={() => setMode(null)} />
      ) : null}
      {mode === "single" ? (
        <SessionForm
          defaultTime={league.startTime ?? DEFAULT_SESSION_TIME}
          leagueId={league.id}
          onDone={() => setMode(null)}
          timeZone={league.timeZone}
        />
      ) : null}
      {sessions.isPending ? <OpsLoading /> : null}
      {sessions.error ? (
        <OpsError error={sessions.error} onRetry={() => sessions.refetch()} />
      ) : null}
      {sessions.data && rows.length === 0 && !mode ? (
        <OpsEmpty>
          No sessions yet. Generate the season to add one session per week.
        </OpsEmpty>
      ) : null}
      {groups.map((group) => (
        <div className="space-y-1" key={group.label}>
          <h3 className="text-muted-foreground text-xs font-semibold uppercase">
            {group.label}
          </h3>
          <ul className="divide-border divide-y">
            {group.sessions.map((session) => (
              <SessionRow key={session.id} league={league} session={session} />
            ))}
          </ul>
        </div>
      ))}
    </OpsCard>
  );
};
