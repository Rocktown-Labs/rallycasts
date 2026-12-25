import { user } from "@rallycaststv/db/schema/auth";
import {
  leagueDivision,
  leagueRosterMember,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, desc, eq } from "drizzle-orm";

import type { AccessFailure } from "../../lib/league/access";
import type { Db, RosterMemberRecord, UserSummary } from "./shared";

/** Error body shape shared by every league route (spec 5.8). */
export const errorBody = (
  code: string,
  message: string,
  details?: Record<string, unknown>
) => ({
  code,
  ...(details === undefined ? {} : { details }),
  message,
});

export const accessErrorBody = (failure: AccessFailure) => ({
  code: failure.code,
  message: failure.message,
});

/**
 * Bare POSTs (no body) and `{}` are both common for action routes, so parse
 * leniently: anything that isn't valid JSON is treated as an empty object.
 */
export const readJsonBody = async (request: {
  json: () => Promise<unknown>;
}): Promise<unknown> => {
  try {
    const parsed = await request.json();
    return parsed ?? {};
  } catch {
    return {};
  }
};

export const findUserById = async (
  db: Db,
  userId: string
): Promise<UserSummary | null> => {
  const [row] = await db
    .select({
      id: user.id,
      image: user.image,
      name: user.name,
      username: user.username,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row ?? null;
};

/**
 * The roster has no unique (league, user) index, so prefer the active row and
 * then the newest one. The routes never create a second row for a user.
 */
export const findRosterMember = async (
  db: Db,
  leagueId: string,
  userId: string
): Promise<RosterMemberRecord | null> => {
  const [row] = await db
    .select()
    .from(leagueRosterMember)
    .where(
      and(
        eq(leagueRosterMember.leagueId, leagueId),
        eq(leagueRosterMember.userId, userId)
      )
    )
    .orderBy(
      desc(leagueRosterMember.active),
      desc(leagueRosterMember.createdAt)
    )
    .limit(1);
  return row ?? null;
};

export const findDivision = async (
  db: Db,
  leagueId: string,
  divisionId: string
) => {
  const [row] = await db
    .select()
    .from(leagueDivision)
    .where(
      and(
        eq(leagueDivision.id, divisionId),
        eq(leagueDivision.leagueId, leagueId)
      )
    )
    .limit(1);
  return row ?? null;
};

export const findTeam = async (db: Db, leagueId: string, teamId: string) => {
  const [row] = await db
    .select()
    .from(leagueTeam)
    .where(and(eq(leagueTeam.id, teamId), eq(leagueTeam.leagueId, leagueId)))
    .limit(1);
  return row ?? null;
};

export const divisionNotFound = () =>
  errorBody("DIVISION_NOT_FOUND", "Division not found");
