import {
  dollarsToCents,
  formatEntryFee,
  formatLeagueRhythm,
  leagueCapacityCopy,
  leagueMatchupLabels,
  leagueVisibilityCopy,
} from "@/lib/league-labels";

import type { ManagedClub } from "./step-club-format";
import type { LeagueWizardState } from "./wizard-state";
import { parseCourtCount } from "./wizard-state";

export const WizardSummary = ({
  clubs,
  state,
}: {
  clubs: ManagedClub[];
  state: LeagueWizardState;
}) => {
  const club = clubs.find((item) => item.id === state.organizationId);
  const capacity = leagueCapacityCopy({
    matchupType: state.matchupType,
    sessionFormat: state.preset?.sessionFormat,
  });
  const cents = dollarsToCents(state.entryFee);
  const courts = parseCourtCount(state.courtCount);
  const rows: [string, string][] = [
    ["Club", club?.name ?? "Pick a club"],
    ["Format", state.preset?.name ?? "Pick a format"],
    ["Name", state.name.trim() || "Not set"],
    ["Where", state.locationLabel.trim() || "Not set"],
    [
      "When",
      formatLeagueRhythm({
        dayOfWeek: state.dayOfWeek === "" ? null : Number(state.dayOfWeek),
        startTime: state.startTime,
      }),
    ],
    [
      "Size",
      state.maxUnits
        ? `Up to ${state.maxUnits} ${capacity.plural} · ${leagueMatchupLabels[state.matchupType]}`
        : "Not set",
    ],
    ["Season", state.seasonWeeks ? `${state.seasonWeeks} weeks` : "Not set"],
    ["Entry", cents === null ? "Check the fee" : formatEntryFee(cents)],
    ["Visibility", leagueVisibilityCopy[state.visibility].label],
    ["Courts", courts ? String(courts) : "Not set"],
  ];

  return (
    <aside
      aria-label="League summary"
      className="border-border bg-card space-y-3 rounded-lg border p-5"
    >
      <h2 className="text-sm font-bold">Summary</h2>
      <dl className="space-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div className="flex justify-between gap-3" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
};
