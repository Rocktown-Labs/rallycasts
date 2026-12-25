import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { useState } from "react";
import { toast } from "sonner";

import type { LeagueSession } from "@/lib/hooks/use-league-operations";
import {
  useCreateSession,
  useUpdateSession,
} from "@/lib/hooks/use-league-operations";
import {
  leagueOpsErrorMessage,
  zonedDateKey,
  zonedDateTimeToIso,
  zonedTimeKey,
} from "@/lib/league-ops";

import { WizardField } from "../wizard/field";

export interface SessionFormValues {
  date: string;
  time: string;
  title: string;
}

/** Shared body for creating or moving one session. */
export const buildSessionBody = (
  values: SessionFormValues,
  timeZone: string | null | undefined
) => {
  const scheduledAt = zonedDateTimeToIso(values.date, values.time, timeZone);
  if (!scheduledAt) {
    return "Pick a date and start time.";
  }
  const title = values.title.trim();
  return { scheduledAt, title: title || null };
};

/** Add one session, or edit an existing one when `session` is passed. */
export const SessionForm = ({
  defaultTime,
  leagueId,
  onDone,
  session,
  timeZone,
}: {
  defaultTime: string;
  leagueId: string;
  onDone: () => void;
  session?: LeagueSession;
  timeZone: string | null | undefined;
}) => {
  const [values, setValues] = useState<SessionFormValues>(() =>
    session
      ? {
          date: zonedDateKey(session.scheduledAt, timeZone),
          time: zonedTimeKey(session.scheduledAt, timeZone),
          title: session.title ?? "",
        }
      : { date: "", time: defaultTime, title: "" }
  );
  const [formError, setFormError] = useState<string | null>(null);
  const create = useCreateSession(leagueId);
  const update = useUpdateSession(leagueId);
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<SessionFormValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
    setFormError(null);
  };

  const submit = () => {
    const body = buildSessionBody(values, timeZone);
    if (typeof body === "string") {
      setFormError(body);
      return;
    }
    const handlers = {
      onError: (error: Error) => setFormError(leagueOpsErrorMessage(error)),
      onSuccess: () => {
        toast.success(session ? "Session updated" : "Session added");
        onDone();
      },
    };
    if (session) {
      update.mutate({ json: body, sessionId: session.id }, handlers);
    } else {
      create.mutate(body, handlers);
    }
  };

  const prefix = session ? `edit-${session.id}` : "new-session";
  return (
    <form
      aria-label={session ? "Edit session" : "Add session"}
      className="border-border space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <WizardField htmlFor={`${prefix}-date`} label="Date">
          <Input
            id={`${prefix}-date`}
            onChange={(event) => set({ date: event.target.value })}
            type="date"
            value={values.date}
          />
        </WizardField>
        <WizardField htmlFor={`${prefix}-time`} label="Start time">
          <Input
            id={`${prefix}-time`}
            onChange={(event) => set({ time: event.target.value })}
            type="time"
            value={values.time}
          />
        </WizardField>
        <WizardField
          hint="Optional, e.g. Make-up night"
          htmlFor={`${prefix}-title`}
          label="Title"
        >
          <Input
            id={`${prefix}-title`}
            maxLength={120}
            onChange={(event) => set({ title: event.target.value })}
            value={values.title}
          />
        </WizardField>
      </div>
      {formError ? (
        <p className="text-destructive text-sm" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={pending} type="submit">
          {session ? "Save session" : "Add session"}
        </Button>
      </div>
    </form>
  );
};
