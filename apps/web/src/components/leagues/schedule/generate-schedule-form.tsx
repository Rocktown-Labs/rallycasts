import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import type { GenerateSessionsInput } from "@/lib/hooks/use-league-operations";
import { useGenerateSessions } from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import { WEEKDAY_NAMES } from "@/lib/league-labels";
import {
  DEFAULT_SESSION_TIME,
  leagueOpsErrorMessage,
  parseSkipDates,
  zonedDateKey,
  zonedDateTimeToIso,
} from "@/lib/league-ops";

import { WizardField, selectClassName } from "../wizard/field";

type League = ManagedLeagueDetail["league"];

export interface GenerateForm {
  count: string;
  dayOfWeek: string;
  firstDate: string;
  skipDates: string;
  startTime: string;
}

/** Today's date in the league zone, as "YYYY-MM-DD". */
const todayKey = (timeZone: string | null | undefined) =>
  zonedDateKey(new Date().toISOString(), timeZone);

/** First date on or after today (league zone) that falls on `dayOfWeek`. */
export const nextWeekdayKey = (
  now: Date,
  dayOfWeek: number,
  timeZone: string | null | undefined
) => {
  const today = zonedDateKey(now.toISOString(), timeZone);
  const civil = new Date(`${today}T00:00:00.000Z`);
  const shift = (dayOfWeek - civil.getUTCDay() + 7) % 7;
  civil.setUTCDate(civil.getUTCDate() + shift);
  return civil.toISOString().slice(0, 10);
};

export const initialGenerateForm = (
  league: Pick<League, "dayOfWeek" | "seasonWeeks" | "startTime" | "timeZone">,
  now = new Date()
): GenerateForm => {
  const dayOfWeek = league.dayOfWeek ?? 2;
  return {
    count: String(league.seasonWeeks ?? 8),
    dayOfWeek: String(dayOfWeek),
    firstDate: nextWeekdayKey(now, dayOfWeek, league.timeZone),
    skipDates: "",
    startTime: league.startTime ?? DEFAULT_SESSION_TIME,
  };
};

/**
 * POST /sessions/generate body. `startAt` is noon on the first date in the
 * league zone, so the server reads the same calendar day whatever the zone;
 * the explicit `startTime` then sets the wall-clock start.
 */
export const buildGenerateBody = (
  form: GenerateForm,
  timeZone: string | null | undefined,
  now = new Date()
): GenerateSessionsInput | string => {
  const count = Number(form.count);
  if (!Number.isInteger(count) || count < 1 || count > 90) {
    return "Pick between 1 and 90 sessions.";
  }
  const startAt = zonedDateTimeToIso(form.firstDate, "12:00", timeZone);
  if (!startAt) {
    return "Pick the first date.";
  }
  if (form.firstDate < zonedDateKey(now.toISOString(), timeZone)) {
    return "Pick a first date from today on.";
  }
  if (!/^\d{2}:\d{2}$/u.test(form.startTime)) {
    return "Pick a start time.";
  }
  const { dates, invalid } = parseSkipDates(form.skipDates);
  if (invalid.length > 0) {
    return `Skip dates must look like 2027-02-16 (check ${invalid.join(", ")}).`;
  }
  return {
    count,
    dayOfWeek: Number(form.dayOfWeek),
    startAt,
    startTime: form.startTime,
    ...(dates.length > 0 ? { skipDates: dates } : {}),
  };
};

export const GenerateScheduleForm = ({
  league,
  onDone,
}: {
  league: League;
  onDone: () => void;
}) => {
  const [form, setForm] = useState(() => initialGenerateForm(league));
  const today = useMemo(() => todayKey(league.timeZone), [league.timeZone]);
  const [formError, setFormError] = useState<string | null>(null);
  const generate = useGenerateSessions(league.id);
  const set = (patch: Partial<GenerateForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setFormError(null);
  };

  return (
    <form
      aria-label="Generate schedule"
      className="border-border space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const body = buildGenerateBody(form, league.timeZone);
        if (typeof body === "string") {
          setFormError(body);
          return;
        }
        generate.mutate(body, {
          onError: (error) => setFormError(leagueOpsErrorMessage(error)),
          onSuccess: (result) => {
            const added = result.sessions.length;
            const skipped = result.skipped.length;
            toast.success(
              skipped > 0
                ? `Added ${added} sessions, skipped ${skipped} already on the schedule`
                : `Added ${added} sessions`
            );
            onDone();
          },
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <WizardField htmlFor="gen-count" label="How many sessions">
          <Input
            id="gen-count"
            inputMode="numeric"
            max={90}
            min={1}
            onChange={(event) => set({ count: event.target.value })}
            type="number"
            value={form.count}
          />
        </WizardField>
        <WizardField htmlFor="gen-day" label="Day">
          <select
            className={selectClassName}
            id="gen-day"
            onChange={(event) => {
              // Keep the first date on the chosen weekday so the season
              // doesn't silently start up to six days later.
              const dayOfWeek = event.target.value;
              set({
                dayOfWeek,
                firstDate: nextWeekdayKey(
                  new Date(),
                  Number(dayOfWeek),
                  league.timeZone
                ),
              });
            }}
            value={form.dayOfWeek}
          >
            {WEEKDAY_NAMES.map((name, index) => (
              <option key={name} value={index}>
                {name}
              </option>
            ))}
          </select>
        </WizardField>
        <WizardField
          hint="We start on the first chosen day from here."
          htmlFor="gen-first"
          label="Starting from"
        >
          <Input
            id="gen-first"
            min={today}
            onChange={(event) => set({ firstDate: event.target.value })}
            type="date"
            value={form.firstDate}
          />
        </WizardField>
        <WizardField htmlFor="gen-time" label="Start time">
          <Input
            id="gen-time"
            onChange={(event) => set({ startTime: event.target.value })}
            type="time"
            value={form.startTime}
          />
        </WizardField>
      </div>
      <WizardField
        hint="Holidays or court closures. Separate dates with commas. Skipped weeks don't count toward the total."
        htmlFor="gen-skip"
        label="Skip dates (optional)"
      >
        <Input
          id="gen-skip"
          onChange={(event) => set({ skipDates: event.target.value })}
          placeholder="2027-02-16, 2027-03-02"
          value={form.skipDates}
        />
      </WizardField>
      {formError ? (
        <p className="text-destructive text-sm" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={generate.isPending} type="submit">
          Generate schedule
        </Button>
      </div>
    </form>
  );
};
