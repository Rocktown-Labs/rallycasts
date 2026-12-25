import { platformFeeCents } from "@rallycaststv/env/platform-fees";

export type WizardEventType = "clinic" | "league" | "open_play" | "tournament";
export type WizardBracketType = "round_robin" | "single_elimination";
export type WizardStep = 1 | 2 | 3;

export const DEFAULT_CAPACITY = 16;
export const MAX_COURTS = 50;
export const MAX_COURT_LABEL_LENGTH = 40;
export const MAX_ENTRY_FEE_CENTS = 1_000_000;
export const MIN_CAPACITY = 2;
export const CAPACITY_PRESETS = [8, 16, 32, 64, 128] as const;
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

export const supportsUnlimitedCapacity = (eventType: WizardEventType) =>
  eventType === "open_play" || eventType === "clinic";

export const nextPowerOfTwo = (value: number) => {
  let size = 1;
  while (size < value) {
    size *= 2;
  }
  return size;
};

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
  const clamped = Math.max(players, MIN_CAPACITY);
  const bracketSize = nextPowerOfTwo(clamped);
  const rounds = Math.log2(bracketSize);
  const roundNames: string[] = [];
  for (let size = bracketSize; size >= 2; size /= 2) {
    roundNames.push(roundName(size));
  }
  return {
    bracketSize,
    byes: bracketSize - clamped,
    format: "single_elimination",
    matches: clamped - 1,
    roundNames,
    rounds,
  };
};

export const roundRobinMath = (players: number): RoundRobinMath => {
  const clamped = Math.max(players, MIN_CAPACITY);
  return {
    advisory: clamped > ROUND_ROBIN_ADVISORY_THRESHOLD,
    format: "round_robin",
    matches: (clamped * (clamped - 1)) / 2,
    matchesPerPlayer: clamped - 1,
    rounds: clamped % 2 === 0 ? clamped - 1 : clamped,
  };
};

export const bracketMath = (bracketType: WizardBracketType, players: number) =>
  bracketType === "round_robin"
    ? roundRobinMath(players)
    : singleEliminationMath(players);

const formatInteger = (value: number) => value.toLocaleString("en-US");

const plural = (value: number, singular: string, pluralForm: string) =>
  `${formatInteger(value)} ${value === 1 ? singular : pluralForm}`;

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
    math.roundNames.length <= 6 ? ` (${math.roundNames.join(" -> ")})` : "";
  return `${formatInteger(players)}-player Single Elimination · ${plural(math.rounds, "round", "rounds")}${path} · ${plural(math.matches, "match", "matches")} · ${plural(math.byes, "first-round bye", "first-round byes")}`;
};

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

export const normalizeCourtLabels = (labels: readonly string[]) => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const label of labels) {
    const trimmed = label.trim().slice(0, MAX_COURT_LABEL_LENGTH);
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result.slice(0, MAX_COURTS);
};
