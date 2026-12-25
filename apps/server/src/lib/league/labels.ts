import type { createDb } from "@rallycaststv/db";
import {
  leagueRosterMember,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { eq } from "drizzle-orm";

import type { MatchupType, SideSlot } from "./types";

type Db = ReturnType<typeof createDb>;

export interface LeagueSideLabels {
  teamNameById: Map<string, string>;
  teamNameByUser: Map<string, string>;
}

/**
 * Loads team and player -> team label maps for a league. Captains are mapped
 * first, then active members with starters preferred over subs (and earlier
 * joiners breaking ties) so read paths agree on the label for a user.
 */
export const loadLeagueSideLabels = async (
  db: Db,
  leagueId: string
): Promise<LeagueSideLabels> => {
  const [teams, members] = await Promise.all([
    db
      .select({
        captainUserId: leagueTeam.captainUserId,
        id: leagueTeam.id,
        name: leagueTeam.name,
      })
      .from(leagueTeam)
      .where(eq(leagueTeam.leagueId, leagueId)),
    db
      .select({
        active: leagueRosterMember.active,
        createdAt: leagueRosterMember.createdAt,
        squadLine: leagueRosterMember.squadLine,
        teamId: leagueRosterMember.teamId,
        userId: leagueRosterMember.userId,
      })
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.leagueId, leagueId)),
  ]);
  const teamNameById = new Map<string, string>();
  const teamNameByUser = new Map<string, string>();
  for (const team of teams) {
    teamNameById.set(team.id, team.name);
    if (!teamNameByUser.has(team.captainUserId)) {
      teamNameByUser.set(team.captainUserId, team.name);
    }
  }
  const activeMembers = members
    .filter((member) => member.active && member.teamId)
    .toSorted(
      (left, right) =>
        Number(right.squadLine !== "SUB") - Number(left.squadLine !== "SUB") ||
        (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0)
    );
  for (const member of activeMembers) {
    const teamName = member.teamId
      ? teamNameById.get(member.teamId)
      : undefined;
    if (teamName && !teamNameByUser.has(member.userId)) {
      teamNameByUser.set(member.userId, teamName);
    }
  }
  return { teamNameById, teamNameByUser };
};

/**
 * Display label for one side of a generated matchup: the team name for team
 * sides, "Alex / Sam" for doubles, "Alex" for singles.
 */
export const sideLabel = (
  slots: SideSlot[],
  matchupType: MatchupType,
  teamName?: string | null
): string => {
  const name = teamName ?? slots.find((slot) => slot.teamName)?.teamName;
  if (name) {
    return name;
  }
  if (matchupType === "singles") {
    return slots[0]?.displayName ?? "";
  }
  return slots.map((slot) => slot.displayName).join(" / ");
};

export interface SideUserSummary {
  displayName?: string | null;
  name?: string | null;
  username?: string | null;
}

/**
 * Resolves the label shown for a bracket side (playoff handoff, Match Desk,
 * bracket GET). Order: the label stored at seed time, then the team by id,
 * then the team the user plays for, then the user's own name. Returns null
 * when the slot is still waiting on an earlier result.
 */
export const resolveSideLabel = (args: {
  explicitLabel?: string | null;
  teamId?: string | null;
  userId?: string | null;
  teamNameById?: Map<string, string>;
  teamNameByUser?: Map<string, string>;
  userSummary?: SideUserSummary | null;
}): string | null => {
  if (args.explicitLabel) {
    return args.explicitLabel;
  }
  const byTeam = args.teamId ? args.teamNameById?.get(args.teamId) : undefined;
  if (byTeam) {
    return byTeam;
  }
  if (!args.userId) {
    return null;
  }
  const byUser = args.teamNameByUser?.get(args.userId);
  if (byUser) {
    return byUser;
  }
  const summary = args.userSummary;
  return summary?.displayName || summary?.name || summary?.username || null;
};

/** Binds league label maps + user summaries into a per-side resolver. */
export const createSideLabelResolver =
  (lookup: {
    teamNameById: Map<string, string>;
    teamNameByUser: Map<string, string>;
    userSummaryById?: ReadonlyMap<string, SideUserSummary>;
  }): ((side: {
    explicitLabel: string | null;
    teamId: string | null;
    userId: string | null;
  }) => string | null) =>
  (side) =>
    resolveSideLabel({
      explicitLabel: side.explicitLabel,
      teamId: side.teamId,
      teamNameById: lookup.teamNameById,
      teamNameByUser: lookup.teamNameByUser,
      userId: side.userId,
      userSummary: side.userId
        ? (lookup.userSummaryById?.get(side.userId) ?? null)
        : null,
    });
