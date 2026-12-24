import { minimumEntrants } from "./presets";
import { fail, ok } from "./types";
import type {
  CheckInMethod,
  CheckInStatus,
  DomainResult,
  LeagueContainer,
  MatchupType,
  Participant,
  SessionStatus,
} from "./types";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** QR check-in links stop working this long after the session starts. */
export const CHECK_IN_TOKEN_TTL_MS = 24 * HOUR_MS;
const TOKEN_BYTES = 24;
/** Sorts missing ranks/steps last. */
const MISSING_RANK = 9999;

const defaultRandomBytes = (length: number) =>
  crypto.getRandomValues(new Uint8Array(length));

/** 24 random bytes as base64url: 32 URL-safe characters, 192 bits. */
export const generateCheckInToken = (
  randomBytes: (length: number) => Uint8Array = defaultRandomBytes
): string => {
  const bytes = randomBytes(TOKEN_BYTES);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

/**
 * Check-in opens `checkInWindowMinutes` before the session and the link
 * expires 24 hours after the start, or when the session ends if sooner (but
 * never before the scheduled start).
 */
export const checkInTokenWindow = (args: {
  scheduledAt: Date;
  checkInWindowMinutes: number;
  endedAt?: Date | null;
}): { opensAt: Date; expiresAt: Date } => {
  const start = args.scheduledAt.getTime();
  const baseExpiry = start + CHECK_IN_TOKEN_TTL_MS;
  const expiresAtMs = args.endedAt
    ? Math.min(baseExpiry, Math.max(start, args.endedAt.getTime()))
    : baseExpiry;
  return {
    expiresAt: new Date(expiresAtMs),
    opensAt: new Date(start - args.checkInWindowMinutes * MINUTE_MS),
  };
};

/**
 * Valid from `opensAt` (inclusive) until `expiresAt` (exclusive). A missing
 * token or expiry means the link was revoked. This checks only the window and
 * presence: the caller finds the session by token, so a match is implied.
 */
export const isCheckInTokenValid = (args: {
  token: string | null;
  expiresAt: Date | null;
  now: Date;
  opensAt?: Date | null;
}): DomainResult<{ valid: true }> => {
  if (!(args.token && args.expiresAt)) {
    return fail("CHECK_IN_TOKEN_INVALID", "This check-in link isn't valid.");
  }
  if (args.now.getTime() >= args.expiresAt.getTime()) {
    return fail("CHECK_IN_TOKEN_EXPIRED", "This check-in link has expired.", {
      expiresAt: args.expiresAt.toISOString(),
    });
  }
  if (args.opensAt && args.now.getTime() < args.opensAt.getTime()) {
    return fail("CHECK_IN_TOKEN_INVALID", "Check-in isn't open yet.", {
      opensAt: args.opensAt.toISOString(),
      reason: "NOT_OPEN",
    });
  }
  return ok({ valid: true });
};

export interface CheckInRecord {
  userId: string;
  status: CheckInStatus;
  method: CheckInMethod;
  late: boolean;
  availableFromRound: number;
  checkedInAt: Date;
  checkedInByUserId: string | null;
}

const OPEN_SESSION_STATUSES = new Set<SessionStatus>([
  "scheduled",
  "check_in",
  "active",
]);

/**
 * Builds a new check-in. Before round 1 a player is available right away;
 * once round 1 exists they're marked late and join the next round. A repeat
 * scan returns the existing record unchanged, so it never resets `late` or
 * `availableFromRound` (organizer overrides handle changes). A withdrawn
 * player checking in again gets a fresh record.
 */
export const buildCheckInRecord = (args: {
  userId: string;
  session: { status: SessionStatus; currentRound: number };
  method: CheckInMethod;
  checkedInByUserId: string | null;
  now: Date;
  explicitLate?: boolean;
  existing?: CheckInRecord | null;
}): DomainResult<CheckInRecord> => {
  if (!OPEN_SESSION_STATUSES.has(args.session.status)) {
    return fail("SESSION_NOT_ACTIVE", "Check-in is closed for this session.", {
      status: args.session.status,
    });
  }
  if (args.existing && args.existing.status !== "withdrawn") {
    return ok(args.existing);
  }
  const late =
    args.explicitLate === true ||
    (args.session.status === "active" && args.session.currentRound >= 1);
  return ok({
    availableFromRound: late ? args.session.currentRound + 1 : 0,
    checkedInAt: args.now,
    checkedInByUserId: args.checkedInByUserId,
    late,
    method: args.method,
    status: "checked_in",
    userId: args.userId,
  });
};

/** Organizer "Play now": the late player can join the current round. */
export const applyPlayNow = (
  record: CheckInRecord,
  currentRound: number
): CheckInRecord => ({
  ...record,
  availableFromRound: Math.max(0, currentRound),
  status: "checked_in",
});

/** Organizer "Sit out next round". */
export const applySitOut = (record: CheckInRecord): CheckInRecord => ({
  ...record,
  status: "sitting_out",
});

/** Organizer toggles a sitting-out player back in. */
export const applyBackIn = (record: CheckInRecord): CheckInRecord => ({
  ...record,
  status: "checked_in",
});

export const isAvailableForRound = (
  checkIn: Pick<CheckInRecord, "status" | "availableFromRound">,
  roundNumber: number
): boolean =>
  checkIn.status === "checked_in" &&
  (checkIn.availableFromRound === 0 ||
    checkIn.availableFromRound <= roundNumber);

export interface CheckInSummary {
  counts: {
    roster: number;
    checkedIn: number;
    playing: number;
    sittingOut: number;
    notCheckedIn: number;
  };
  /** Eligible for the next generated round. */
  availableUserIds: string[];
  /** Checked in late and not available until after the next round. */
  lateUserIds: string[];
}

const isEligibleForRound = (
  row: CheckInRecord | undefined,
  checkInMode: boolean,
  roundNumber: number
) =>
  checkInMode
    ? row !== undefined && isAvailableForRound(row, roundNumber)
    : row?.status !== "sitting_out" && row?.status !== "withdrawn";

/**
 * Counts for the check-in desk. With check-in off, every active roster
 * member plays unless explicitly sitting out.
 */
export const summarizeCheckIn = (args: {
  roster: { userId: string; active: boolean }[];
  checkIns: CheckInRecord[];
  checkInMode: boolean;
  nextRound: number;
}): CheckInSummary => {
  const active = args.roster.filter((member) => member.active);
  const byUser = new Map(args.checkIns.map((row) => [row.userId, row]));
  const availableUserIds: string[] = [];
  const lateUserIds: string[] = [];
  let checkedIn = 0;
  let sittingOut = 0;
  let notCheckedIn = 0;

  for (const member of active) {
    const row = byUser.get(member.userId);
    const present = row !== undefined && row.status !== "withdrawn";
    if (present) {
      checkedIn += 1;
    } else {
      notCheckedIn += 1;
    }
    if (row?.status === "sitting_out") {
      sittingOut += 1;
      continue;
    }
    if (args.checkInMode) {
      if (row && isAvailableForRound(row, args.nextRound)) {
        availableUserIds.push(member.userId);
      } else if (row?.status === "checked_in") {
        lateUserIds.push(member.userId);
      }
    } else if (isEligibleForRound(row, false, args.nextRound)) {
      availableUserIds.push(member.userId);
    }
  }

  return {
    availableUserIds,
    counts: {
      checkedIn,
      notCheckedIn,
      playing: availableUserIds.length,
      roster: active.length,
      sittingOut,
    },
    lateUserIds,
  };
};

export type CheckInSort = "standing" | "rating" | "name";

export type SortableParticipant = Pick<
  Participant,
  "displayName" | "ladderStep" | "rating" | "standingRank" | "userId"
>;

const compareNames = (a: SortableParticipant, b: SortableParticipant) =>
  a.displayName.localeCompare(b.displayName, undefined, {
    sensitivity: "base",
  }) || a.userId.localeCompare(b.userId);

/**
 * One-tap desk sort. Standing: ladder step (ladders) then standing rank;
 * rating: highest first; name: case-insensitive. Stable and non-mutating.
 */
export const sortParticipants = <T extends SortableParticipant>(
  rows: T[],
  sort: CheckInSort,
  containerType: LeagueContainer
): T[] =>
  rows.toSorted((a, b) => {
    if (sort === "rating") {
      return (
        (b.rating ?? Number.NEGATIVE_INFINITY) -
          (a.rating ?? Number.NEGATIVE_INFINITY) || compareNames(a, b)
      );
    }
    if (sort === "standing") {
      const stepDiff =
        containerType === "ladder"
          ? (a.ladderStep ?? MISSING_RANK) - (b.ladderStep ?? MISSING_RANK)
          : 0;
      return (
        stepDiff ||
        (a.standingRank ?? MISSING_RANK) - (b.standingRank ?? MISSING_RANK) ||
        compareNames(a, b)
      );
    }
    return compareNames(a, b);
  });

export interface EligibleRosterMember {
  userId: string;
  displayName: string;
  username?: string | null;
  active: boolean;
  rating?: number | null;
  teamId?: string | null;
  teamName?: string | null;
  divisionId?: string | null;
}

/**
 * Standing per user for seeding. Callers build it from `ComputedStanding`,
 * mapping `rank` to `standingRank`.
 */
export type StandingSnapshot = Map<
  string,
  { standingRank?: number | null; ladderStep?: number | null }
>;

const inDivisionScope = (
  member: EligibleRosterMember,
  divisionId: string | null | undefined
) =>
  divisionId === undefined ||
  divisionId === null ||
  member.divisionId === divisionId;

const toParticipant = (
  member: EligibleRosterMember,
  row: CheckInRecord | undefined,
  snapshot: StandingSnapshot | undefined
): Participant => {
  const standing = snapshot?.get(member.userId);
  return {
    availableFromRound: row?.availableFromRound ?? 0,
    checkedIn: row !== undefined && row.status !== "withdrawn",
    displayName: member.displayName,
    divisionId: member.divisionId ?? null,
    ladderStep: standing?.ladderStep ?? null,
    rating: member.rating ?? null,
    standingRank: standing?.standingRank ?? null,
    status: row?.status,
    teamId: member.teamId ?? null,
    teamName: member.teamName ?? null,
    userId: member.userId,
    username: member.username ?? null,
  };
};

/**
 * Joins the active roster with check-ins and standings into the participant
 * list for one round. With check-in on, a player needs a check-in that is
 * available for `roundNumber`; with it off, everyone active plays unless
 * sitting out or withdrawn.
 */
export const selectEligibleParticipants = (args: {
  roster: EligibleRosterMember[];
  checkIns: CheckInRecord[];
  checkInMode: boolean;
  roundNumber: number;
  matchupType: MatchupType;
  minimum?: number;
  divisionId?: string | null;
  snapshot?: StandingSnapshot;
}): DomainResult<Participant[]> => {
  const byUser = new Map(args.checkIns.map((row) => [row.userId, row]));
  const participants: Participant[] = [];
  let checkedIn = 0;

  for (const member of args.roster) {
    if (!(member.active && inDivisionScope(member, args.divisionId))) {
      continue;
    }
    const row = byUser.get(member.userId);
    if (row && row.status !== "withdrawn") {
      checkedIn += 1;
    }
    if (isEligibleForRound(row, args.checkInMode, args.roundNumber)) {
      participants.push(toParticipant(member, row, args.snapshot));
    }
  }

  const minimum = args.minimum ?? minimumEntrants(args.matchupType);
  if (participants.length < minimum) {
    return fail(
      "NOT_ENOUGH_CHECKED_IN",
      `At least ${minimum} available players are needed.`,
      { available: participants.length, checkedIn, minimum }
    );
  }
  return ok(participants);
};
