import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { useState } from "react";
import { toast } from "sonner";

import { parseMatchWindow } from "@/lib/game-day";
import type {
  LeagueVisibility,
  ManagedLeagueDetail,
  UpdateLeagueInput,
} from "@/lib/hooks/use-leagues";
import {
  useCancelLeague,
  useLeague,
  useUpdateLeague,
} from "@/lib/hooks/use-leagues";
import { useSiteOrigin } from "@/lib/hooks/use-site-origin";
import {
  dollarsToCents,
  leagueCapacityCopy,
  leagueJoinUrl,
  parseLeagueCapacity,
  WEEKDAY_NAMES,
} from "@/lib/league-labels";
import {
  leagueOpsErrorMessage,
  zonedDateKey,
  zonedDateTimeToIso,
} from "@/lib/league-ops";

import { ShareLeagueButton } from "../share-league-button";
import { WizardField, WizardSection, selectClassName } from "../wizard/field";
import { HandsOffFields, VisibilityPicker } from "../wizard/step-operations";
import type {
  AutonomousStartTrigger,
  LeagueOperationMode,
} from "../wizard/wizard-state";
import {
  courtLabelsFor,
  operationsErrors,
  parseCourtCount,
  parseSeasonWeeks,
} from "../wizard/wizard-state";

type League = ManagedLeagueDetail["league"];

export interface SettingsForm {
  courtCount: string;
  dayOfWeek: string;
  description: string;
  entryFee: string;
  locationLabel: string;
  matchWindowDays: string;
  maxUnits: string;
  name: string;
  operationMode: LeagueOperationMode;
  seasonStartDate: string;
  seasonWeeks: string;
  startTime: string;
  startTrigger: AutonomousStartTrigger;
  timeZone: string;
  visibility: LeagueVisibility;
}

const seasonStartKey = (league: League) =>
  league.seasonStartAt
    ? zonedDateKey(String(league.seasonStartAt), league.timeZone)
    : "";

export const settingsFormFor = (league: League): SettingsForm => ({
  courtCount: String(league.courtLabels.length || 1),
  dayOfWeek: league.dayOfWeek === null ? "" : String(league.dayOfWeek),
  description: league.description ?? "",
  entryFee: league.entryFeeCents > 0 ? String(league.entryFeeCents / 100) : "",
  locationLabel: league.locationLabel,
  matchWindowDays: String(league.matchWindowDays ?? 7),
  maxUnits: league.maxUnits ? String(league.maxUnits) : "",
  name: league.name,
  operationMode:
    league.operationMode === "autonomous" ? "autonomous" : "staffed",
  seasonStartDate: seasonStartKey(league),
  seasonWeeks: String(league.seasonWeeks),
  startTime: league.startTime ?? "",
  startTrigger: league.startTrigger === "scheduled" ? "scheduled" : "on_full",
  timeZone: league.timeZone ?? "",
  visibility: league.visibility as LeagueVisibility,
});

/** Hands-off mode, time zone, match window and start date changes. */
const applyModePatch = (
  league: League,
  form: SettingsForm,
  patch: UpdateLeagueInput
): string | null => {
  const errors = operationsErrors({
    ...form,
    // A blank zone keeps the league unset; only check what was typed.
    timeZone: form.timeZone.trim() || "UTC",
  });
  const first =
    errors.timeZone ?? errors.matchWindowDays ?? errors.seasonStartDate;
  if (first) {
    return first;
  }
  // Clearing the field keeps the current zone rather than falling back to UTC.
  const timeZone = form.timeZone.trim() || league.timeZone || null;
  if (timeZone !== (league.timeZone ?? null)) {
    patch.timeZone = timeZone;
  }
  if (form.operationMode !== league.operationMode) {
    patch.operationMode = form.operationMode;
  }
  if (form.operationMode !== "autonomous") {
    return null;
  }
  const window = parseMatchWindow(form.matchWindowDays);
  if (window !== null && window !== league.matchWindowDays) {
    patch.matchWindowDays = window;
  }
  if (form.startTrigger !== league.startTrigger) {
    patch.startTrigger = form.startTrigger;
  }
  // Compare in the zone being saved, so a zone fix re-anchors the same date.
  const currentStartKey = league.seasonStartAt
    ? zonedDateKey(String(league.seasonStartAt), timeZone)
    : "";
  // Only a scheduled start uses the date; on-full leagues keep it untouched.
  if (
    form.startTrigger === "scheduled" &&
    form.seasonStartDate &&
    form.seasonStartDate !== currentStartKey
  ) {
    const iso = zonedDateTimeToIso(form.seasonStartDate, "12:00", timeZone);
    if (!iso) {
      return "Pick a real season start date.";
    }
    patch.seasonStartAt = iso;
  }
  return null;
};

/** Builds a PATCH with only changed fields; returns an error string if invalid. */
// oxlint-disable-next-line complexity -- Linear field-by-field diff: one validate + compare per editable setting.
export const buildSettingsPatch = (
  league: League,
  form: SettingsForm
): UpdateLeagueInput | string => {
  const patch: UpdateLeagueInput = {};
  const name = form.name.trim();
  if (name.length < 2) {
    return "Give the league a name (at least 2 letters).";
  }
  if (name !== league.name) {
    patch.name = name;
  }
  const location = form.locationLabel.trim();
  if (!location) {
    return "Add where you play.";
  }
  if (location !== league.locationLabel) {
    patch.locationLabel = location;
  }
  const description = form.description.trim();
  if (description !== (league.description ?? "")) {
    patch.description = description || null;
  }
  const maxUnits = parseLeagueCapacity(form.maxUnits);
  if (maxUnits === null) {
    return "Size must be a number from 4 to 512.";
  }
  if (maxUnits !== league.maxUnits) {
    patch.maxUnits = maxUnits;
  }
  const cents = dollarsToCents(form.entryFee);
  if (cents === null) {
    return "Use a dollar amount like 20 or 20.50.";
  }
  if (cents !== league.entryFeeCents) {
    patch.entryFeeCents = cents;
  }
  const weeks = parseSeasonWeeks(form.seasonWeeks);
  if (weeks === null) {
    return "Season length must be 1 to 52 weeks.";
  }
  if (weeks !== league.seasonWeeks) {
    patch.seasonWeeks = weeks;
  }
  const day = form.dayOfWeek === "" ? null : Number(form.dayOfWeek);
  if (day !== league.dayOfWeek) {
    patch.dayOfWeek = day;
  }
  const startTime = form.startTime === "" ? null : form.startTime;
  if (startTime !== null && !/^\d{2}:\d{2}$/u.test(startTime)) {
    return "Pick a start time from the time picker.";
  }
  if (startTime !== league.startTime) {
    patch.startTime = startTime;
  }
  if (form.visibility !== league.visibility) {
    patch.visibility = form.visibility;
  }
  const courts = parseCourtCount(form.courtCount);
  if (courts === null) {
    return "Courts must be 1 to 50.";
  }
  if (courts !== league.courtLabels.length) {
    // Keep custom court names; only name the newly added courts.
    patch.courtLabels = [
      ...league.courtLabels.slice(0, courts),
      ...courtLabelsFor(courts).slice(league.courtLabels.length),
    ];
  }
  const modeError = applyModePatch(league, form, patch);
  if (modeError) {
    return modeError;
  }
  return patch;
};

const SettingsFormView = ({ league }: { league: League }) => {
  const update = useUpdateLeague(league.id);
  const cancel = useCancelLeague(league.id);
  const [form, setForm] = useState(() => settingsFormFor(league));
  const [confirmCancel, setConfirmCancel] = useState(false);
  const origin = useSiteOrigin();
  const closed = league.status === "completed" || league.status === "cancelled";
  const modeLocked =
    league.status === "recruiting"
      ? undefined
      : "Hands-off mode is locked once recruiting ends.";
  const capacity = leagueCapacityCopy(league);
  const joinUrl = leagueJoinUrl(origin, {
    id: league.id,
    joinCode: league.joinCode,
    visibility: form.visibility,
  });
  const set = (next: Partial<SettingsForm>) =>
    setForm((current) => ({ ...current, ...next }));

  const save = () => {
    const patch = buildSettingsPatch(league, form);
    if (typeof patch === "string") {
      toast.error(patch);
      return;
    }
    if (Object.keys(patch).length === 0) {
      toast("Nothing to save");
      return;
    }
    update.mutate(patch, {
      onError: (error) => toast.error(leagueOpsErrorMessage(error)),
      onSuccess: () => toast.success("Settings saved"),
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <fieldset className="space-y-4" disabled={closed}>
          <WizardSection title="Basics">
            <WizardField htmlFor="settings-name" label="League name">
              <Input
                id="settings-name"
                onChange={(event) => set({ name: event.target.value })}
                value={form.name}
              />
            </WizardField>
            <WizardField htmlFor="settings-location" label="Where you play">
              <Input
                id="settings-location"
                onChange={(event) => set({ locationLabel: event.target.value })}
                value={form.locationLabel}
              />
            </WizardField>
            <WizardField
              htmlFor="settings-description"
              label="Note for players"
            >
              <textarea
                className="border-input bg-background min-h-24 w-full rounded-lg border px-3 py-2 text-sm"
                id="settings-description"
                maxLength={2000}
                onChange={(event) => set({ description: event.target.value })}
                value={form.description}
              />
            </WizardField>
          </WizardSection>
          <WizardSection title="Schedule & size">
            <div className="grid gap-4 sm:grid-cols-2">
              <WizardField htmlFor="settings-day" label="Play day">
                <select
                  className={selectClassName}
                  id="settings-day"
                  onChange={(event) => set({ dayOfWeek: event.target.value })}
                  value={form.dayOfWeek}
                >
                  <option value="">Decide later</option>
                  {WEEKDAY_NAMES.map((day, index) => (
                    <option key={day} value={String(index)}>
                      {day}s
                    </option>
                  ))}
                </select>
              </WizardField>
              <WizardField htmlFor="settings-time" label="Start time">
                <Input
                  id="settings-time"
                  onChange={(event) => set({ startTime: event.target.value })}
                  type="time"
                  value={form.startTime}
                />
              </WizardField>
              <WizardField htmlFor="settings-capacity" label={capacity.label}>
                <Input
                  id="settings-capacity"
                  inputMode="numeric"
                  onChange={(event) =>
                    set({ maxUnits: event.target.value.replaceAll(/\D/gu, "") })
                  }
                  value={form.maxUnits}
                />
              </WizardField>
              <WizardField
                htmlFor="settings-weeks"
                label="Season length (weeks)"
              >
                <Input
                  id="settings-weeks"
                  inputMode="numeric"
                  onChange={(event) =>
                    set({
                      seasonWeeks: event.target.value.replaceAll(/\D/gu, ""),
                    })
                  }
                  value={form.seasonWeeks}
                />
              </WizardField>
              <WizardField htmlFor="settings-fee" label="Entry fee (USD)">
                <Input
                  id="settings-fee"
                  inputMode="decimal"
                  onChange={(event) => set({ entryFee: event.target.value })}
                  placeholder="0"
                  value={form.entryFee}
                />
              </WizardField>
              <WizardField htmlFor="settings-courts" label="Number of courts">
                <Input
                  id="settings-courts"
                  inputMode="numeric"
                  onChange={(event) =>
                    set({
                      courtCount: event.target.value.replaceAll(/\D/gu, ""),
                    })
                  }
                  value={form.courtCount}
                />
              </WizardField>
            </div>
          </WizardSection>
          <WizardSection title="How it runs">
            <HandsOffFields
              errors={operationsErrors({
                ...form,
                timeZone: form.timeZone.trim() || "UTC",
              })}
              idPrefix="settings"
              lockedReason={modeLocked}
              onChange={set}
              values={form}
            />
            {form.operationMode === "autonomous" &&
            form.startTrigger === "scheduled" ? (
              <WizardField
                htmlFor="settings-season-start"
                label="Season start date"
              >
                <Input
                  className="max-w-xs"
                  id="settings-season-start"
                  onChange={(event) =>
                    set({ seasonStartDate: event.target.value })
                  }
                  type="date"
                  value={form.seasonStartDate}
                />
              </WizardField>
            ) : null}
          </WizardSection>
          <WizardSection title="Who can find it">
            <VisibilityPicker
              onChange={(visibility) => set({ visibility })}
              value={form.visibility}
            />
          </WizardSection>
        </fieldset>
        {closed ? (
          <p className="text-muted-foreground text-sm">
            This league is {league.status}, so settings are read only.
          </p>
        ) : (
          <div className="flex justify-end">
            <Button disabled={update.isPending} onClick={save} type="button">
              {update.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <section className="border-border bg-card space-y-3 rounded-lg border p-5">
          <h2 className="text-sm font-bold">Join link</h2>
          {joinUrl ? (
            <>
              <code className="border-border bg-muted block rounded-md border px-2 py-1 text-xs break-all">
                {joinUrl}
              </code>
              <ShareLeagueButton
                label="Copy link"
                title={league.name}
                url={joinUrl}
              />
            </>
          ) : (
            <p className="text-muted-foreground text-xs">
              Hidden leagues have no join link. Switch to Public or Invite only
              to share it.
            </p>
          )}
        </section>
        {closed ? null : (
          <section className="border-destructive/40 bg-card space-y-3 rounded-lg border p-5">
            <h2 className="text-sm font-bold">Cancel league</h2>
            <p className="text-muted-foreground text-xs">
              Cancels every upcoming night and closes joining. Players keep
              their history. This can&apos;t be undone.
            </p>
            {confirmCancel ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={cancel.isPending}
                  onClick={() =>
                    cancel.mutate(undefined, {
                      onError: (error) => toast.error(error.message),
                      onSuccess: () => {
                        setConfirmCancel(false);
                        toast.success("League cancelled");
                      },
                    })
                  }
                  type="button"
                  variant="destructive"
                >
                  {cancel.isPending ? "Cancelling…" : "Yes, cancel league"}
                </Button>
                <Button
                  onClick={() => setConfirmCancel(false)}
                  type="button"
                  variant="outline"
                >
                  Keep it
                </Button>
              </div>
            ) : (
              <Button
                onClick={() => setConfirmCancel(true)}
                type="button"
                variant="destructive"
              >
                Cancel league
              </Button>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

export const OrganizerLeagueSettings = ({ id }: { id: string }) => {
  const { data } = useLeague(id);
  if (!data) {
    return null;
  }
  return (
    <SettingsFormView
      key={`${data.league.id}:${data.league.updatedAt}`}
      league={data.league}
    />
  );
};
