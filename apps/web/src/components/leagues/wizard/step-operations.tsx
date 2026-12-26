import { Checkbox } from "@rallycaststv/ui/components/checkbox";
import { Input } from "@rallycaststv/ui/components/input";

import type { LeagueVisibility } from "@/lib/hooks/use-leagues";
import { leagueVisibilityCopy } from "@/lib/league-labels";

import { WizardField, WizardSection } from "./field";
import type {
  AutonomousStartTrigger,
  LeagueOperationMode,
  LeagueWizardState,
  OperationsErrors,
  WizardPatch,
} from "./wizard-state";
import {
  LEAGUE_COURTS_MAX,
  operationsErrors,
  parseCourtCount,
} from "./wizard-state";

const VISIBILITIES: LeagueVisibility[] = ["public", "private", "hidden"];

export const VisibilityPicker = ({
  onChange,
  value,
}: {
  onChange: (value: LeagueVisibility) => void;
  value: LeagueVisibility;
}) => (
  <fieldset className="grid gap-2 sm:grid-cols-3">
    <legend className="sr-only">Who can find it</legend>
    {VISIBILITIES.map((visibility) => {
      const copy = leagueVisibilityCopy[visibility];
      const active = value === visibility;
      return (
        <button
          aria-pressed={active}
          className={`flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors ${
            active ? "border-primary" : "border-border hover:border-primary"
          }`}
          key={visibility}
          onClick={() => onChange(visibility)}
          type="button"
        >
          <span className={`text-sm font-bold ${active ? "text-primary" : ""}`}>
            {copy.label}
          </span>
          <span className="text-muted-foreground text-xs">
            {copy.description}
          </span>
        </button>
      );
    })}
  </fieldset>
);

export interface HandsOffValues {
  matchWindowDays: string;
  operationMode: LeagueOperationMode;
  startTrigger: AutonomousStartTrigger;
  timeZone: string;
}

const START_TRIGGERS: {
  description: string;
  label: string;
  value: AutonomousStartTrigger;
}[] = [
  {
    description: "Week 1 opens as soon as the league fills up.",
    label: "When it fills",
    value: "on_full",
  },
  {
    description: "Week 1 opens on the season start date.",
    label: "On the start date",
    value: "scheduled",
  },
];

/** Hands-off (autonomous) mode, time zone, match window and start trigger. */
export const HandsOffFields = ({
  errors,
  idPrefix,
  lockedReason,
  onChange,
  startDate,
  values,
}: {
  errors: OperationsErrors;
  idPrefix: string;
  lockedReason?: string;
  onChange: (patch: Partial<HandsOffValues>) => void;
  /** When set, a scheduled start shows its date input right here. */
  startDate?: { onChange: (value: string) => void; value: string };
  values: HandsOffValues;
}) => {
  const handsOff = values.operationMode === "autonomous";
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Checkbox
          aria-describedby={`${idPrefix}-hands-off-hint`}
          checked={handsOff}
          disabled={Boolean(lockedReason)}
          id={`${idPrefix}-hands-off`}
          onCheckedChange={(checked) =>
            onChange({
              operationMode: checked === true ? "autonomous" : "staffed",
            })
          }
        />
        <div className="space-y-1">
          <label
            className="text-sm font-semibold"
            htmlFor={`${idPrefix}-hands-off`}
          >
            Hands-off park league
          </label>
          <p
            className="text-muted-foreground text-xs"
            id={`${idPrefix}-hands-off-hint`}
          >
            {lockedReason ??
              "No check-in desk. Each week players get their matches, set a time with their opponent and report the score themselves."}
          </p>
        </div>
      </div>
      <WizardField
        error={errors.timeZone}
        hint="Match times and deadlines use this zone."
        htmlFor={`${idPrefix}-time-zone`}
        label="Time zone"
      >
        <Input
          className="max-w-xs"
          id={`${idPrefix}-time-zone`}
          onChange={(event) => onChange({ timeZone: event.target.value })}
          placeholder="America/Chicago"
          value={values.timeZone}
        />
      </WizardField>
      {handsOff ? (
        <>
          <WizardField
            error={errors.matchWindowDays}
            hint="How long players have to play each week's match."
            htmlFor={`${idPrefix}-match-window`}
            label="Days to play each match"
          >
            <Input
              className="w-24"
              id={`${idPrefix}-match-window`}
              inputMode="numeric"
              onChange={(event) =>
                onChange({
                  matchWindowDays: event.target.value.replaceAll(/\D/gu, ""),
                })
              }
              value={values.matchWindowDays}
            />
          </WizardField>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Season starts</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {START_TRIGGERS.map((trigger) => {
                const active = values.startTrigger === trigger.value;
                return (
                  <button
                    aria-pressed={active}
                    className={`flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? "border-primary"
                        : "border-border hover:border-primary"
                    }`}
                    key={trigger.value}
                    onClick={() => onChange({ startTrigger: trigger.value })}
                    type="button"
                  >
                    <span
                      className={`text-sm font-bold ${active ? "text-primary" : ""}`}
                    >
                      {trigger.label}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {trigger.description}
                    </span>
                  </button>
                );
              })}
            </div>
            {startDate && values.startTrigger === "scheduled" ? (
              <WizardField
                error={errors.seasonStartDate}
                hint="Week 1 opens on this date. Same as First night."
                htmlFor={`${idPrefix}-season-start`}
                label="Season start date"
              >
                <Input
                  className="max-w-xs"
                  id={`${idPrefix}-season-start`}
                  onChange={(event) => startDate.onChange(event.target.value)}
                  type="date"
                  value={startDate.value}
                />
              </WizardField>
            ) : null}
            {errors.seasonStartDate && !startDate ? (
              <p className="text-destructive text-xs" role="alert">
                {errors.seasonStartDate}
              </p>
            ) : null}
          </fieldset>
        </>
      ) : null}
    </div>
  );
};

export const StepOperations = ({
  onChange,
  state,
}: {
  onChange: (patch: WizardPatch) => void;
  state: LeagueWizardState;
}) => (
  <div className="space-y-4">
    <WizardSection title="Who can find it">
      <VisibilityPicker
        onChange={(visibility) => onChange({ visibility })}
        value={state.visibility}
      />
    </WizardSection>
    <WizardSection title="How it runs">
      <HandsOffFields
        errors={operationsErrors(state)}
        idPrefix="league"
        onChange={onChange}
        startDate={{
          onChange: (seasonStartDate) => onChange({ seasonStartDate }),
          value: state.seasonStartDate,
        }}
        values={state}
      />
    </WizardSection>
    <WizardSection title="Courts & details">
      <WizardField
        error={
          parseCourtCount(state.courtCount) === null
            ? `Pick 1 to ${LEAGUE_COURTS_MAX} courts.`
            : undefined
        }
        hint="We'll label them Court 1, Court 2, and so on."
        htmlFor="league-courts"
        label="Number of courts"
      >
        <Input
          className="w-24"
          id="league-courts"
          inputMode="numeric"
          onChange={(event) =>
            onChange({
              courtCount: event.target.value.replaceAll(/\D/gu, ""),
            })
          }
          value={state.courtCount}
        />
      </WizardField>
      <WizardField
        hint="Optional. Skill level, what to bring, parking tips."
        htmlFor="league-description"
        label="Note for players"
      >
        <textarea
          className="border-input bg-background min-h-24 w-full rounded-lg border px-3 py-2 text-sm"
          id="league-description"
          maxLength={2000}
          onChange={(event) => onChange({ description: event.target.value })}
          value={state.description}
        />
      </WizardField>
    </WizardSection>
  </div>
);
