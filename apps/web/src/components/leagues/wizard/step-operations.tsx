import { Input } from "@rallycaststv/ui/components/input";

import type { LeagueVisibility } from "@/lib/hooks/use-leagues";
import { leagueVisibilityCopy } from "@/lib/league-labels";

import { WizardField, WizardSection } from "./field";
import type { LeagueWizardState, WizardPatch } from "./wizard-state";
import { LEAGUE_COURTS_MAX, parseCourtCount } from "./wizard-state";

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
