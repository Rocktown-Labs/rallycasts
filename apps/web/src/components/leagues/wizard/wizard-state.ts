import type {
  CreateLeagueInput,
  LeagueMatchupType,
  LeagueVisibility,
} from "@/lib/hooks/use-leagues";
import type { LeaguePresetCopy } from "@/lib/league-labels";
import { dollarsToCents, parseLeagueCapacity } from "@/lib/league-labels";

export interface LeagueWizardState {
  courtCount: string;
  dayOfWeek: string;
  description: string;
  entryFee: string;
  locationLabel: string;
  matchupType: LeagueMatchupType;
  maxUnits: string;
  name: string;
  organizationId: string;
  preset: LeaguePresetCopy | null;
  seasonStartDate: string;
  seasonWeeks: string;
  startTime: string;
  visibility: LeagueVisibility;
}

export type WizardPatch = Partial<LeagueWizardState>;

export const initialWizardState = (
  organizationId: string
): LeagueWizardState => ({
  courtCount: "4",
  dayOfWeek: "",
  description: "",
  entryFee: "",
  locationLabel: "",
  matchupType: "doubles",
  maxUnits: "",
  name: "",
  organizationId,
  preset: null,
  seasonStartDate: "",
  seasonWeeks: "8",
  startTime: "18:30",
  visibility: "public",
});

/** Choosing a preset resets the format-driven defaults, nothing else. */
export const applyPreset = (
  state: LeagueWizardState,
  preset: LeaguePresetCopy
): LeagueWizardState => ({
  ...state,
  matchupType: preset.matchupTypes.includes(state.matchupType)
    ? state.matchupType
    : (preset.matchupTypes[0] ?? "doubles"),
  maxUnits: String(preset.defaultMaxUnits),
  preset,
  seasonWeeks: String(preset.defaultSeasonWeeks),
});

export const parseCourtCount = (value: string) => {
  if (!/^\d+$/u.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 50 ? parsed : null;
};

export const parseSeasonWeeks = (value: string) => {
  if (!/^\d+$/u.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 52 ? parsed : null;
};

export interface StepTwoErrors {
  entryFee?: string;
  locationLabel?: string;
  maxUnits?: string;
  name?: string;
  seasonWeeks?: string;
}

export const stepTwoErrors = (state: LeagueWizardState): StepTwoErrors => {
  const errors: StepTwoErrors = {};
  if (state.name.trim().length < 2) {
    errors.name = "Give the league a name (at least 2 letters).";
  }
  if (state.locationLabel.trim().length === 0) {
    errors.locationLabel = "Add where you play.";
  }
  if (parseLeagueCapacity(state.maxUnits) === null) {
    errors.maxUnits = "Pick a number from 4 to 512.";
  }
  if (dollarsToCents(state.entryFee) === null) {
    errors.entryFee = "Use a dollar amount like 20 or 20.50.";
  }
  if (parseSeasonWeeks(state.seasonWeeks) === null) {
    errors.seasonWeeks = "Pick 1 to 52 weeks.";
  }
  return errors;
};

export const courtLabelsFor = (count: number) =>
  Array.from({ length: count }, (_, index) => `Court ${index + 1}`);

export const buildCreatePayload = (
  state: LeagueWizardState
): CreateLeagueInput | null => {
  const { preset } = state;
  const maxUnits = parseLeagueCapacity(state.maxUnits);
  const entryFeeCents = dollarsToCents(state.entryFee);
  const seasonWeeks = parseSeasonWeeks(state.seasonWeeks);
  const courts = parseCourtCount(state.courtCount) ?? 1;
  if (
    !preset ||
    !state.organizationId ||
    maxUnits === null ||
    entryFeeCents === null ||
    seasonWeeks === null
  ) {
    return null;
  }
  const payload: CreateLeagueInput = {
    containerType: preset.containerType,
    courtLabels: courtLabelsFor(courts),
    entryFeeCents,
    locationLabel: state.locationLabel.trim(),
    matchupType: state.matchupType,
    maxUnits,
    name: state.name.trim(),
    organizationId: state.organizationId,
    seasonWeeks,
    sessionFormat: preset.sessionFormat,
    visibility: state.visibility,
  };
  if (state.description.trim()) {
    payload.description = state.description.trim();
  }
  if (state.dayOfWeek !== "") {
    payload.dayOfWeek = Number(state.dayOfWeek);
  }
  if (/^\d{2}:\d{2}$/u.test(state.startTime)) {
    payload.startTime = state.startTime;
  }
  if (/^\d{4}-\d{2}-\d{2}$/u.test(state.seasonStartDate)) {
    payload.seasonStartAt = new Date(`${state.seasonStartDate}T12:00:00`);
  }
  return payload;
};
