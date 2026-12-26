/**
 * Wave 5 mobile parity helpers (phase-3 mobile parity plan section 3, spec Appendix A).
 * Pure functions and types only: no network, no env, so they unit-test cleanly.
 * Network calls live in `lib/league-wave5-api.ts`.
 */

export type PaymentStatus = "pending" | "paid" | "free";

export type QualifierMode = "overall" | "pool_top_n";

export const QUALIFIER_MODES: readonly QualifierMode[] = [
  "overall",
  "pool_top_n",
];

export const PER_POOL_OPTIONS = [1, 2, 3, 4] as const;

/** Wave 5 fields added on top of existing server payloads (Appendix A). */
export interface Wave5MatchupFields {
  joinCode: string | null;
  sessionId: string | null;
}

export interface Wave5ViewerFields {
  paymentStatus: PaymentStatus | null;
}

export interface Wave5WeekFields {
  viewerSkipped: boolean;
}

export interface Wave5CheckInLeagueFields {
  bestOf: number;
  containerType: "league" | "ladder";
  matchupType: "doubles" | "singles" | "team";
  pointTarget: number;
  sessionFormat: string | null;
  winBy: number;
}

export interface QualifierPreviewRow {
  avgPointDiff: number;
  displayName: string;
  eligible: boolean;
  losses: number;
  pointsFor: number;
  qualifying: boolean;
  rankInPool: number;
  subjectId: string;
  winPct: number;
  wins: number;
}

export interface QualifierPreviewPool {
  poolLabel: string;
  rows: QualifierPreviewRow[];
}

export interface QualifierPreviewQualifier {
  displayName: string;
  poolLabel: string | null;
  rankInPool: number | null;
  representativeUserId: string | null;
  subjectId: string;
  teamId: string | null;
}

export interface QualifiersPreviewResponse {
  pools: QualifierPreviewPool[];
  perPool: number;
  qualifierMode: QualifierMode;
  qualifiers: QualifierPreviewQualifier[];
  session: {
    id: string;
    poolCount: number;
    scheduledAt: string;
    weekNumber: number;
  } | null;
  totalQualifiers: number;
}

export interface QualifierPreviewInput {
  divisionId: string;
  includeIneligible: boolean;
  perPool: number;
  qualifierMode: QualifierMode;
}

/** Match detail route. The invite code keeps a private league viewable. */
export const buildMatchDetailPath = (
  leagueId: string,
  matchupId: string,
  joinCode?: string | null
): string => {
  const base = `/leagues/${leagueId}/matches/${matchupId}`;
  return joinCode ? `${base}?code=${encodeURIComponent(joinCode)}` : base;
};

/** Return URL for the Stripe checkout so the user lands back on the same invite. */
export const buildCheckoutReturnTo = (
  leagueId: string,
  joinCode?: string | null
): string =>
  `rallycaststv://leagues/${leagueId}${
    joinCode ? `?code=${encodeURIComponent(joinCode)}` : ""
  }`;

/** Staffed leagues run on Game Day, so the public card points players there. */
export const isStaffedLeague = (operationMode: string | null | undefined) =>
  operationMode === "staffed";

export const paymentStatusLabel = (
  status: PaymentStatus | null | undefined
): string | null => {
  if (status === "paid") {
    return "Paid";
  }
  if (status === "free") {
    return "Free";
  }
  if (status === "pending") {
    return "Payment pending";
  }
  return null;
};

/** Only show "Pay & Join" when the viewer has not paid yet. */
export const showPayAndJoin = (
  status: PaymentStatus | null | undefined,
  entryFeeCents: number
): boolean => entryFeeCents > 0 && status !== "paid" && status !== "free";

/**
 * Check-in matchups belong to a session by id. The old week-number match
 * can pull in another session's games when two sessions share a week.
 */
export const selectSessionMatchups = <T extends Wave5MatchupFields>(
  matchups: readonly T[],
  sessionId: string
): T[] => matchups.filter((matchup) => matchup.sessionId === sessionId);

/** Playoff seed body fields added in Appendix A.5 (sent only for pool mode). */
export interface Wave5SeedFields {
  perPool?: number;
  qualifierMode?: QualifierMode;
}

export const QUALIFIER_MODE_LABELS: Record<QualifierMode, string> = {
  overall: "Top overall",
  pool_top_n: "Top per pool",
};
