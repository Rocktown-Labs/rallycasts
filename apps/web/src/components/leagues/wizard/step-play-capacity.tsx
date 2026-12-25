import { Input } from "@rallycaststv/ui/components/input";
import type { ComponentType } from "react";

import { leagueMatchupLabels, WEEKDAY_NAMES } from "@/lib/league-labels";

import { WizardField, WizardSection, selectClassName } from "./field";
import { LeagueCapacityPicker } from "./league-capacity-picker";
import type {
  LeagueWizardState,
  StepTwoErrors,
  WizardPatch,
} from "./wizard-state";

export interface StepTwoSectionProps {
  errors: StepTwoErrors;
  onChange: (patch: WizardPatch) => void;
  showErrors: boolean;
  state: LeagueWizardState;
}

const visibleError = (props: StepTwoSectionProps, key: keyof StepTwoErrors) =>
  props.showErrors ? props.errors[key] : undefined;

export const BasicsSection = (props: StepTwoSectionProps) => (
  <WizardSection title="Name & place">
    <WizardField
      error={visibleError(props, "name")}
      htmlFor="league-name"
      label="League name"
    >
      <Input
        id="league-name"
        onChange={(event) => props.onChange({ name: event.target.value })}
        placeholder="Tuesday Night Ladder"
        value={props.state.name}
      />
    </WizardField>
    <WizardField
      error={visibleError(props, "locationLabel")}
      hint="Park, club or venue name players will recognize."
      htmlFor="league-location"
      label="Where you play"
    >
      <Input
        id="league-location"
        onChange={(event) =>
          props.onChange({ locationLabel: event.target.value })
        }
        placeholder="Kanis Park courts"
        value={props.state.locationLabel}
      />
    </WizardField>
  </WizardSection>
);

export const ScheduleSection = (props: StepTwoSectionProps) => {
  const isLadder = props.state.preset?.containerType === "ladder";
  return (
    <WizardSection title="Weekly rhythm">
      <div className="grid gap-4 sm:grid-cols-2">
        <WizardField htmlFor="league-day" label="Play day">
          <select
            className={selectClassName}
            id="league-day"
            onChange={(event) =>
              props.onChange({ dayOfWeek: event.target.value })
            }
            value={props.state.dayOfWeek}
          >
            <option value="">Decide later</option>
            {WEEKDAY_NAMES.map((day, index) => (
              <option key={day} value={String(index)}>
                {day}s
              </option>
            ))}
          </select>
        </WizardField>
        <WizardField htmlFor="league-time" label="Start time">
          <Input
            id="league-time"
            onChange={(event) =>
              props.onChange({ startTime: event.target.value })
            }
            type="time"
            value={props.state.startTime}
          />
        </WizardField>
        <WizardField htmlFor="league-start" label="First night">
          <Input
            id="league-start"
            onChange={(event) =>
              props.onChange({ seasonStartDate: event.target.value })
            }
            type="date"
            value={props.state.seasonStartDate}
          />
        </WizardField>
        <WizardField
          error={visibleError(props, "seasonWeeks")}
          hint={
            isLadder
              ? "Ladders keep going; 52 weeks is a full year."
              : "Most leagues run 6 to 10 weeks."
          }
          htmlFor="league-weeks"
          label="Season length (weeks)"
        >
          <Input
            id="league-weeks"
            inputMode="numeric"
            onChange={(event) =>
              props.onChange({
                seasonWeeks: event.target.value.replaceAll(/\D/gu, ""),
              })
            }
            value={props.state.seasonWeeks}
          />
        </WizardField>
      </div>
    </WizardSection>
  );
};

export const CapacitySection = (props: StepTwoSectionProps) => {
  const matchupTypes = props.state.preset?.matchupTypes ?? ["doubles"];
  return (
    <WizardSection title="Who plays">
      {matchupTypes.length > 1 ? (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-sm font-semibold">Match type</legend>
          {matchupTypes.map((type) => {
            const active = props.state.matchupType === type;
            return (
              <button
                aria-pressed={active}
                className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors ${
                  active
                    ? "border-primary text-primary"
                    : "border-border hover:border-primary"
                }`}
                key={type}
                onClick={() => props.onChange({ matchupType: type })}
                type="button"
              >
                {leagueMatchupLabels[type]}
              </button>
            );
          })}
        </fieldset>
      ) : null}
      <LeagueCapacityPicker
        error={visibleError(props, "maxUnits")}
        matchupType={props.state.matchupType}
        onChange={(maxUnits) => props.onChange({ maxUnits })}
        sessionFormat={props.state.preset?.sessionFormat}
        value={props.state.maxUnits}
      />
    </WizardSection>
  );
};

export const FeeSection = (props: StepTwoSectionProps) => (
  <WizardSection title="Entry fee">
    <WizardField
      error={visibleError(props, "entryFee")}
      hint="Leave empty for a free league."
      htmlFor="league-fee"
      label="Entry fee (USD)"
    >
      <div className="relative">
        <span className="text-muted-foreground absolute top-1/2 left-3 -translate-y-1/2 text-sm">
          $
        </span>
        <Input
          className="pl-6"
          id="league-fee"
          inputMode="decimal"
          onChange={(event) => props.onChange({ entryFee: event.target.value })}
          placeholder="0"
          value={props.state.entryFee}
        />
      </div>
    </WizardField>
  </WizardSection>
);

/**
 * Step 2 is a list of independent sections so later work (P-6 autonomous
 * mode toggle and the time-zone picker) can add a section without touching
 * the others.
 */
export const STEP_TWO_SECTIONS: {
  Component: ComponentType<StepTwoSectionProps>;
  id: string;
}[] = [
  { Component: BasicsSection, id: "basics" },
  { Component: ScheduleSection, id: "schedule" },
  { Component: CapacitySection, id: "capacity" },
  { Component: FeeSection, id: "fee" },
];

export const StepPlayCapacity = (props: StepTwoSectionProps) => (
  <div className="space-y-4">
    {STEP_TWO_SECTIONS.map(({ Component, id }) => (
      <Component key={id} {...props} />
    ))}
  </div>
);
