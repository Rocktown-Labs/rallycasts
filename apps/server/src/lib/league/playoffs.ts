import { buildSingleEliminationMatches } from "../bracket";
import type { GeneratedMatch } from "../bracket";
import type { ComputedStanding, SubjectType } from "./standings";
import { fail, ok } from "./types";
import type { DomainResult } from "./types";

/**
 * Season playoffs reuse the tournament bracket. A bracket slot holds one
 * user id, so a team enters through a representative (its captain) and the
 * team name is stored as the side label.
 */

export interface PlayoffEntrant {
  /** 1 = top seed. */
  seed: number;
  subjectType: ComputedStanding["subjectType"];
  subjectId: string;
  /** The user id placed in the bracket slot. */
  representativeUserId: string;
  teamId: string | null;
  label: string;
}

export interface PlayoffTeamInfo {
  name: string;
  captainUserId: string | null;
}

export const MIN_PLAYOFF_QUALIFIERS = 2;

export interface PlayoffCandidate {
  subjectType: SubjectType;
  subjectId: string;
  displayName: string;
}

/**
 * Maps an already-ordered list of qualifiers to bracket entrants: teams enter
 * through their captain, the team name becomes the label, and the same player
 * may not represent two spots.
 */
export const buildPlayoffEntrants = (args: {
  candidates: PlayoffCandidate[];
  /** Team subjects: name and captain. */
  resolveTeam?: (teamId: string) => PlayoffTeamInfo | null;
  displayNameBySubject?: Map<string, string>;
}): DomainResult<PlayoffEntrant[]> => {
  const entrants: PlayoffEntrant[] = [];
  const used = new Set<string>();
  for (const [index, row] of args.candidates.entries()) {
    const label =
      args.displayNameBySubject?.get(row.subjectId) ?? row.displayName;
    let representativeUserId = row.subjectId;
    let teamId: string | null = null;
    let teamLabel = label;
    if (row.subjectType === "team") {
      const team = args.resolveTeam?.(row.subjectId) ?? null;
      if (!team?.captainUserId) {
        return fail(
          "SEED_CONFLICT",
          `${label} needs a captain before it can be seeded.`,
          { teamId: row.subjectId }
        );
      }
      representativeUserId = team.captainUserId;
      teamId = row.subjectId;
      teamLabel = team.name || label;
    }
    if (used.has(representativeUserId)) {
      return fail(
        "SEED_CONFLICT",
        "The same player would represent two playoff spots.",
        { userId: representativeUserId }
      );
    }
    used.add(representativeUserId);
    entrants.push({
      label: teamLabel,
      representativeUserId,
      seed: index + 1,
      subjectId: row.subjectId,
      subjectType: row.subjectType,
      teamId,
    });
  }
  return ok(entrants);
};

/**
 * Picks the top `qualifiers` from one division's standings (already sorted
 * by `computeSeasonStandings`). Ineligible rows are skipped unless the
 * organizer includes them.
 */
export const selectPlayoffField = (args: {
  standings: ComputedStanding[];
  qualifiers: number;
  includeIneligible?: boolean;
  divisionId?: string | null;
  /** Team subjects: name and captain. */
  resolveTeam?: (teamId: string) => PlayoffTeamInfo | null;
  displayNameBySubject?: Map<string, string>;
}): DomainResult<PlayoffEntrant[]> => {
  const divisions = new Set(args.standings.map((row) => row.divisionId));
  if (divisions.size > 1 && (args.divisionId ?? null) === null) {
    return fail(
      "DIVISION_REQUIRED",
      "This league has divisions. Pick one to seed its playoffs."
    );
  }
  if (
    !Number.isInteger(args.qualifiers) ||
    args.qualifiers < MIN_PLAYOFF_QUALIFIERS
  ) {
    return fail("VALIDATION_ERROR", "Playoffs need at least 2 qualifiers.", {
      qualifiers: args.qualifiers,
    });
  }
  const rows = args.standings
    .filter((row) => !args.divisionId || row.divisionId === args.divisionId)
    .filter((row) => args.includeIneligible === true || row.eligible)
    .toSorted((a, b) => a.rank - b.rank);
  if (rows.length < args.qualifiers) {
    return fail(
      "NOT_ENOUGH_ELIGIBLE",
      `Only ${rows.length} eligible for ${args.qualifiers} playoff spots.`,
      { eligible: rows.length, requested: args.qualifiers }
    );
  }
  return buildPlayoffEntrants({
    candidates: rows.slice(0, args.qualifiers).map((row) => ({
      displayName: row.displayName,
      subjectId: row.subjectId,
      subjectType: row.subjectType,
    })),
    displayNameBySubject: args.displayNameBySubject,
    resolveTeam: args.resolveTeam,
  });
};

export interface GeneratedPlayoffMatch extends GeneratedMatch {
  sideOneLabel: string | null;
  sideTwoLabel: string | null;
  sideOneTeamId: string | null;
  sideTwoTeamId: string | null;
}

/**
 * Seeded single-elimination bracket (1 v N, 2 v N-1, byes to top seeds)
 * built by the shared tournament helper, with side labels attached.
 */
export const buildSeededPlayoffBracket = (args: {
  entrants: PlayoffEntrant[];
  eventId: string;
  courtLabels: string[];
  createId: () => string;
  startAt?: Date;
  now?: Date;
}): GeneratedPlayoffMatch[] => {
  const byUser = new Map(
    args.entrants.map((entrant) => [entrant.representativeUserId, entrant])
  );
  const matches = buildSingleEliminationMatches({
    courtLabels: args.courtLabels,
    createId: args.createId,
    eventId: args.eventId,
    now: args.now,
    playerIds: args.entrants
      .toSorted((a, b) => a.seed - b.seed)
      .map((entrant) => entrant.representativeUserId),
    startAt: args.startAt,
  });
  const side = (userId: string | null) => {
    const entrant = userId ? byUser.get(userId) : undefined;
    return {
      label: entrant?.label ?? null,
      teamId: entrant?.teamId ?? null,
    };
  };
  return matches.map((match) => {
    const one = side(match.playerOneUserId);
    const two = side(match.playerTwoUserId);
    return {
      ...match,
      sideOneLabel: one.label,
      sideOneTeamId: one.teamId,
      sideTwoLabel: two.label,
      sideTwoTeamId: two.teamId,
    };
  });
};
