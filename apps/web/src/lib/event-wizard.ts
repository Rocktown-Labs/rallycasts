/**
 * Pure helpers behind the 3-step "Host an event" wizard
 * (`/u/organizer/tournaments/new`). Everything here is framework-free so it
 * can be unit tested and reused by the preview rail.
 */

import { platformFeeCents } from "@rallycaststv/env/platform-fees";

export type WizardEventType = "clinic" | "league" | "open_play" | "tournament";
export type WizardBracketType = "round_robin" | "single_elimination";
export type WizardStep = 1 | 2 | 3;

export const DEFAULT_CAPACITY = 16;
/** Server limits for `courtLabels` in `POST /api/v1/events`. */
export const MAX_COURTS = 50;
export const MAX_COURT_LABEL_LENGTH = 40;
/** Server cap for `entryFeeCents` in `POST /api/v1/events` ($10,000). */
export const MAX_ENTRY_FEE_CENTS = 1_000_000;
export const MIN_CAPACITY = 2;
export const CAPACITY_PRESETS = [8, 16, 32, 64, 128] as const;
export const DEMO_SEED_MAX_PLAYERS = 64;
export const ROUND_ROBIN_ADVISORY_THRESHOLD = 16;

export const eventTypeLabels: Record<WizardEventType, string> = {
  clinic: "Clinic",
  league: "League",
  open_play: "Open play",
  tournament: "Tournament",
};

export const bracketTypeLabels: Record<WizardBracketType, string> = {
  round_robin: "Round robin",
  single_elimination: "Single elimination",
};

/** Open play and clinics can run without a player cap. */
export const supportsUnlimitedCapacity = (eventType: WizardEventType) =>
  eventType === "open_play" || eventType === "clinic";

export const eventNamePlaceholder = (
  eventType: WizardEventType,
  bracketType: WizardBracketType
) => {
  switch (eventType) {
    case "clinic": {
      return "Third-Shot Drop Clinic";
    }
    case "league": {
      return "Spring Ladder Season";
    }
    case "open_play": {
      return "Friday Night Drop-in";
    }
    default: {
      return bracketType === "round_robin"
        ? "Sunday Round Robin"
        : "Saturday Open";
    }
  }
};

export const publishLabel = (eventType: WizardEventType) =>
  `Publish ${eventType === "open_play" ? "open play" : eventType}`;

export interface WizardPreset {
  bracketType: WizardBracketType;
  capacity: number | null;
  courtLabels: string[];
  description: string;
  entryFee: "free" | "keep";
  eventType: WizardEventType;
  id: "club-drop-in" | "round-robin-8" | "saturday-knockout";
  label: string;
}

export const wizardPresets: readonly WizardPreset[] = [
  {
    bracketType: "single_elimination",
    capacity: 16,
    courtLabels: ["Court 1", "Court 2", "Center Court"],
    description: "16P · Single Elim · 3 Courts",
    entryFee: "keep",
    eventType: "tournament",
    id: "saturday-knockout",
    label: "Saturday Knockout",
  },
  {
    bracketType: "round_robin",
    capacity: 8,
    courtLabels: ["Court 1", "Court 2"],
    description: "8P · Round Robin · 2 Courts",
    entryFee: "keep",
    eventType: "tournament",
    id: "round-robin-8",
    label: "8-Player Round Robin",
  },
  {
    bracketType: "single_elimination",
    capacity: 24,
    courtLabels: ["Court 1", "Court 2", "Court 3", "Court 4"],
    description: "24P · Open Play · Free",
    entryFee: "free",
    eventType: "open_play",
    id: "club-drop-in",
    label: "Club Drop-in",
  },
];

export const nextPowerOfTwo = (value: number) => {
  let size = 1;
  while (size < value) {
    size *= 2;
  }
  return size;
};

/**
 * Parses the capacity input. Any whole number >= 2 is valid (no upper cap);
 * everything else returns null so the UI can show a hint.
 */
export const parseCapacity = (raw: string) => {
  const trimmed = raw.trim();
  if (!/^\d+$/u.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= MIN_CAPACITY ? value : null;
};

const roundName = (playersInRound: number) => {
  switch (playersInRound) {
    case 2: {
      return "Final";
    }
    case 4: {
      return "SF";
    }
    case 8: {
      return "QF";
    }
    default: {
      return `R${playersInRound}`;
    }
  }
};

export interface SingleEliminationMath {
  bracketSize: number;
  byes: number;
  format: "single_elimination";
  matches: number;
  roundNames: string[];
  rounds: number;
}

export interface RoundRobinMath {
  advisory: boolean;
  format: "round_robin";
  matches: number;
  matchesPerPlayer: number;
  rounds: number;
}

export const singleEliminationMath = (
  players: number
): SingleEliminationMath => {
  const bracketSize = nextPowerOfTwo(Math.max(players, MIN_CAPACITY));
  const rounds = Math.log2(bracketSize);
  const roundNames: string[] = [];
  for (let size = bracketSize; size >= 2; size /= 2) {
    roundNames.push(roundName(size));
  }
  return {
    bracketSize,
    byes: bracketSize - players,
    format: "single_elimination",
    matches: players - 1,
    roundNames,
    rounds,
  };
};

export const roundRobinMath = (players: number): RoundRobinMath => ({
  advisory: players > ROUND_ROBIN_ADVISORY_THRESHOLD,
  format: "round_robin",
  matches: (players * (players - 1)) / 2,
  matchesPerPlayer: players - 1,
  rounds: players % 2 === 0 ? players - 1 : players,
});

export const bracketMath = (bracketType: WizardBracketType, players: number) =>
  bracketType === "round_robin"
    ? roundRobinMath(players)
    : singleEliminationMath(players);

/** Short summary used on bracket-format cards and capacity pills. */
export const bracketSummary = (
  bracketType: WizardBracketType,
  players: number
) => {
  const math = bracketMath(bracketType, players);
  const rounds = `${math.rounds} round${math.rounds === 1 ? "" : "s"}`;
  return `${rounds} · ${math.matches} match${math.matches === 1 ? "" : "es"}`;
};

const formatInteger = (value: number) => value.toLocaleString("en-US");

const plural = (value: number, singular: string, pluralForm: string) =>
  `${formatInteger(value)} ${value === 1 ? singular : pluralForm}`;

/** One-line live bracket preview for Step 3. */
export const bracketPreviewText = (
  bracketType: WizardBracketType,
  players: number
) => {
  if (bracketType === "round_robin") {
    const math = roundRobinMath(players);
    return `${formatInteger(players)}-player Round Robin · ${plural(math.rounds, "round", "rounds")} · ${plural(math.matches, "match", "matches")} · ${plural(math.matchesPerPlayer, "game", "games")} each`;
  }
  const math = singleEliminationMath(players);
  const path =
    math.roundNames.length <= 6 ? ` (${math.roundNames.join(" → ")})` : "";
  return `${formatInteger(players)}-player Single Elimination · ${plural(math.rounds, "round", "rounds")}${path} · ${plural(math.matches, "match", "matches")} · ${plural(math.byes, "first-round bye", "first-round byes")}`;
};

/**
 * Parses a dollar amount into whole cents. Returns null for anything that is
 * not a non-negative amount with at most 2 decimals, or that exceeds the
 * server's $10,000 cap.
 */
export const parseEntryFeeCents = (raw: string) => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 0;
  }
  if (!/^\d+(?:\.\d{0,2})?$/u.test(trimmed)) {
    return null;
  }
  const cents = Math.round(Number(trimmed) * 100);
  return cents > MAX_ENTRY_FEE_CENTS ? null : cents;
};

export interface FeeBreakdown {
  feeCents: number;
  grossCents: number | null;
  netPerPlayerCents: number;
  projectedNetCents: number | null;
  projectedPlatformFeeCents: number | null;
}

export const feeBreakdown = (
  entryFeeCents: number,
  capacity: number | null
): FeeBreakdown => {
  const feeCents = platformFeeCents(entryFeeCents);
  const netPerPlayerCents = entryFeeCents - feeCents;
  if (capacity === null) {
    return {
      feeCents,
      grossCents: null,
      netPerPlayerCents,
      projectedNetCents: null,
      projectedPlatformFeeCents: null,
    };
  }
  return {
    feeCents,
    grossCents: entryFeeCents * capacity,
    netPerPlayerCents,
    projectedNetCents: netPerPlayerCents * capacity,
    projectedPlatformFeeCents: feeCents * capacity,
  };
};

export const formatCents = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })}`;

/** Trims, drops blanks and de-duplicates court names (case-insensitive). */
export const normalizeCourtLabels = (labels: readonly string[]) => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const label of labels) {
    const trimmed = label.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
};

/** Next unused "Court N" name for the `+ Add court` button. */
export const nextCourtLabel = (labels: readonly string[]) => {
  const taken = new Set(labels.map((label) => label.trim().toLowerCase()));
  let index = labels.length + 1;
  while (taken.has(`court ${index}`)) {
    index += 1;
  }
  for (let candidate = 1; candidate < index; candidate += 1) {
    if (!taken.has(`court ${candidate}`)) {
      return `Court ${candidate}`;
    }
  }
  return `Court ${index}`;
};

/** Resizes the court list for the stepper, keeping existing names. */
export const resizeCourtLabels = (labels: readonly string[], count: number) => {
  const target = Math.min(Math.max(0, Math.floor(count)), MAX_COURTS);
  if (target <= labels.length) {
    return labels.slice(0, target);
  }
  const next = [...labels];
  while (next.length < target) {
    next.push(nextCourtLabel(next));
  }
  return next;
};

export type StartPresetId = "custom" | "next-sat" | "sun" | "this-sat";

export interface StartPreset {
  date: Date;
  id: Exclude<StartPresetId, "custom">;
  label: string;
}

const atTime = (base: Date, daysAhead: number, hour: number) => {
  const date = new Date(base);
  date.setHours(hour, 0, 0, 0);
  date.setDate(date.getDate() + daysAhead);
  return date;
};

/**
 * Quick start-date chips: the coming Saturday 9:00 AM (always in the future),
 * the Saturday after, and the coming Sunday 10:00 AM.
 */
export const startDatePresets = (now: Date): StartPreset[] => {
  const day = now.getDay();
  let daysToSaturday = (6 - day + 7) % 7;
  if (atTime(now, daysToSaturday, 9) <= now) {
    daysToSaturday += 7;
  }
  let daysToSunday = (7 - day) % 7;
  if (atTime(now, daysToSunday, 10) <= now) {
    daysToSunday += 7;
  }
  return [
    {
      date: atTime(now, daysToSaturday, 9),
      id: "this-sat",
      label: "This Sat · 9:00 AM",
    },
    {
      date: atTime(now, daysToSaturday + 7, 9),
      id: "next-sat",
      label: "Next Sat · 9:00 AM",
    },
    {
      date: atTime(now, daysToSunday, 10),
      id: "sun",
      label: "Sun · 10:00 AM",
    },
  ];
};

export interface HostableMembership {
  organization: {
    city?: string | null;
    id: string;
    name: string;
    state?: string | null;
    stripeOnboardingStatus?: string | null;
  };
  role: string;
}

/** Owners and admins can host for a club; editors only post content. */
export const hostableMemberships = <T extends HostableMembership>(
  memberships: readonly T[]
) => memberships.filter((membership) => membership.role !== "editor");

/**
 * Picks the default "Hosted by" club: the `?orgId` club when the user can
 * host for it, otherwise their first hostable club.
 */
export const pickDefaultOrganizationId = (
  memberships: readonly HostableMembership[],
  requestedOrgId?: string
) => {
  const hostable = hostableMemberships(memberships);
  const requested = requestedOrgId
    ? hostable.find(({ organization }) => organization.id === requestedOrgId)
    : undefined;
  return (requested ?? hostable[0])?.organization.id ?? "";
};

export const payoutStatusLabel = (status?: string | null) => {
  switch (status) {
    case "complete": {
      return { label: "Payouts ready", ready: true };
    }
    case "pending": {
      return { label: "Payout setup in progress", ready: false };
    }
    case "restricted": {
      return { label: "Payouts need attention", ready: false };
    }
    default: {
      return { label: "Payouts not set up yet", ready: false };
    }
  }
};

/** Seed count for the admin-only demo bracket: capacity capped at 64. */
export const demoSeedPlayerCount = (capacity: number | null) =>
  Math.min(capacity ?? DEMO_SEED_MAX_PLAYERS, DEMO_SEED_MAX_PLAYERS);
