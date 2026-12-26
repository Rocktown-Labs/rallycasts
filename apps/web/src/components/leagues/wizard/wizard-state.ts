import {
  MATCH_WINDOW_DEFAULT,
  MATCH_WINDOW_MAX,
  MATCH_WINDOW_MIN,
  browserTimeZone,
  isValidTimeZone,
  parseMatchWindow,
} from "@/lib/game-day";
import type {
  CreateLeagueInput,
  LeagueMatchupType,
  LeagueVisibility,
} from "@/lib/hooks/use-leagues";
import type { LeaguePresetCopy } from "@/lib/league-labels";
import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  dollarsToCents,
  parseLeagueCapacity,
} from "@/lib/league-labels";
import { isRealDateKey, zonedDateTimeToIso } from "@/lib/league-ops";

/** Mirrors the server create schema limits so errors show inline. */
export const LEAGUE_NAME_MAX = 120;
export const LEAGUE_LOCATION_MAX = 160;
export const LEAGUE_ENTRY_FEE_MAX_CENTS = 1_000_000;
export const LEAGUE_COURTS_MAX = 50;
export const LEAGUE_WEEKS_MAX = 52;

export type LeagueOperationMode = "autonomous" | "staffed";
export type AutonomousStartTrigger = "on_full" | "scheduled";

export interface LeagueWizardState {
  courtCount: string;
  dayOfWeek: string;
  description: string;
  entryFee: string;
  locationLabel: string;
  matchWindowDays: string;
  matchupType: LeagueMatchupType;
  maxUnits: string;
  name: string;
  operationMode: LeagueOperationMode;
  organizationId: string;
  preset: LeaguePresetCopy | null;
  seasonStartDate: string;
  seasonWeeks: string;
  startTime: string;
  startTrigger: AutonomousStartTrigger;
  timeZone: string;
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
  matchWindowDays: "7",
  matchupType: "doubles",
  maxUnits: "",
  name: "",
  operationMode: "staffed",
  organizationId,
  preset: null,
  seasonStartDate: "",
  seasonWeeks: "8",
  startTime: "18:30",
  startTrigger: "on_full",
  timeZone: browserTimeZone(),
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
  return parsed >= 1 && parsed <= LEAGUE_COURTS_MAX ? parsed : null;
};

export const parseSeasonWeeks = (value: string) => {
  if (!/^\d+$/u.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= 1 && parsed <= LEAGUE_WEEKS_MAX ? parsed : null;
};

export interface OperationsErrors {
  matchWindowDays?: string;
  seasonStartDate?: string;
  timeZone?: string;
}

/** Hands-off and time zone checks, shared by the wizard and settings. */
export const operationsErrors = (fields: {
  matchWindowDays: string;
  operationMode: LeagueOperationMode;
  seasonStartDate: string;
  startTrigger: AutonomousStartTrigger;
  timeZone: string;
}): OperationsErrors => {
  const errors: OperationsErrors = {};
  if (!isValidTimeZone(fields.timeZone)) {
    errors.timeZone = "Use a time zone like America/Chicago.";
  }
  if (fields.operationMode !== "autonomous") {
    return errors;
  }
  if (parseMatchWindow(fields.matchWindowDays) === null) {
    errors.matchWindowDays = `Pick ${MATCH_WINDOW_MIN} to ${MATCH_WINDOW_MAX} days.`;
  }
  if (
    fields.startTrigger === "scheduled" &&
    !isRealDateKey(fields.seasonStartDate)
  ) {
    errors.seasonStartDate = "Pick a season start date to start on a schedule.";
  }
  return errors;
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
  const name = state.name.trim();
  if (name.length < 2) {
    errors.name = "Give the league a name (at least 2 letters).";
  } else if (name.length > LEAGUE_NAME_MAX) {
    errors.name = `Use ${LEAGUE_NAME_MAX} characters or fewer.`;
  }
  const location = state.locationLabel.trim();
  if (location.length === 0) {
    errors.locationLabel = "Add where you play.";
  } else if (location.length > LEAGUE_LOCATION_MAX) {
    errors.locationLabel = `Use ${LEAGUE_LOCATION_MAX} characters or fewer.`;
  }
  if (parseLeagueCapacity(state.maxUnits) === null) {
    errors.maxUnits = `Pick a number from ${LEAGUE_CAPACITY_MIN} to ${LEAGUE_CAPACITY_MAX}.`;
  }
  const cents = dollarsToCents(state.entryFee);
  if (cents === null) {
    errors.entryFee = "Use a dollar amount like 20 or 20.50.";
  } else if (cents > LEAGUE_ENTRY_FEE_MAX_CENTS) {
    errors.entryFee = `Entry fee can be at most $${LEAGUE_ENTRY_FEE_MAX_CENTS / 100}.`;
  }
  if (parseSeasonWeeks(state.seasonWeeks) === null) {
    errors.seasonWeeks = `Pick 1 to ${LEAGUE_WEEKS_MAX} weeks.`;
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
  const courts = parseCourtCount(state.courtCount);
  if (
    !preset ||
    !state.organizationId ||
    courts === null ||
    Object.keys(stepTwoErrors(state)).length > 0 ||
    Object.keys(operationsErrors(state)).length > 0 ||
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
    timeZone: state.timeZone.trim(),
    visibility: state.visibility,
  };
  if (state.operationMode === "autonomous") {
    payload.operationMode = "autonomous";
    payload.matchWindowDays =
      parseMatchWindow(state.matchWindowDays) ?? MATCH_WINDOW_DEFAULT;
    payload.startTrigger = state.startTrigger;
  }
  if (state.description.trim()) {
    payload.description = state.description.trim();
  }
  if (state.dayOfWeek !== "") {
    payload.dayOfWeek = Number(state.dayOfWeek);
  }
  if (/^\d{2}:\d{2}$/u.test(state.startTime)) {
    payload.startTime = state.startTime;
  }
  // Noon in the league's own zone, matching settings and schedule forms.
  const seasonStartIso = zonedDateTimeToIso(
    state.seasonStartDate,
    "12:00",
    state.timeZone.trim()
  );
  if (seasonStartIso) {
    payload.seasonStartAt = new Date(seasonStartIso);
  }
  return payload;
};
