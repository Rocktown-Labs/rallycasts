import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  leagueDivision,
  leagueLadderStepHistory,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import { buildLeagueRosterCsv } from "../../lib/league/csv";
import {
  expirePendingLeaguePaymentForMember,
  leagueHasStarted,
  refundLeaguePaymentForMember,
} from "../../lib/league/payments";
import { asBatch } from "../../lib/league/persist-standings";
import { MAX_DOUBLES_STARTERS } from "../../lib/league/roster";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import {
  accessErrorBody,
  divisionNotFound,
  errorBody,
  findDivision,
  findRosterMember,
  findTeam,
  findUserById,
} from "./route-helpers";
import {
  countActiveRoster,
  findUserByUsername,
  listDivisions,
  listTeamRows,
  recomputeCurrentUnits,
  toRosterMemberRow,
  validationErrorBody,
  validationHook,
} from "./shared";
import type {
  Db,
  DivisionRow,
  LeagueRecord,
  RosterMemberRecord,
  RosterMemberRow,
  TeamRow,
  UserSummary,
} from "./shared";

type TeamRecord = typeof leagueTeam.$inferSelect;
type SquadLine = "STARTER" | "SUB";

const CREDITED_TEAM_STATUSES = ["completed", "forfeit"] as const;

const divisionFields = {
  ladderStepFloor: z.number().int().min(2).max(50).nullable(),
  maxUnits: z.number().int().min(4).max(512).nullable(),
  name: z.string().trim().min(1).max(60),
  skillMax: z.number().min(0).max(8).nullable(),
  skillMin: z.number().min(0).max(8).nullable(),
  sortOrder: z.number().int().min(0).max(1000),
};

const createDivisionSchema = z.object({
  ladderStepFloor: divisionFields.ladderStepFloor.optional(),
  maxUnits: divisionFields.maxUnits.optional(),
  name: divisionFields.name,
  skillMax: divisionFields.skillMax.optional(),
  skillMin: divisionFields.skillMin.optional(),
  sortOrder: divisionFields.sortOrder.optional(),
});

const updateDivisionSchema = createDivisionSchema.partial();

const userRefFields = {
  userId: z.string().trim().min(1).optional(),
  username: z.string().trim().min(1).max(80).optional(),
};

const hasUserRef = (value: { userId?: string; username?: string }) =>
  Boolean(value.userId ?? value.username);
const userRefMessage = { message: "Provide userId or username" };

const addRosterSchema = z
  .object({
    ...userRefFields,
    divisionId: z.string().min(1).nullable().optional(),
    partnerUserId: z.string().trim().min(1).optional(),
    partnerUsername: z.string().trim().min(1).max(80).optional(),
    rating: z.number().min(0).max(8).nullable().optional(),
    squadLine: z.enum(["STARTER", "SUB"]).optional(),
    subForUserId: z.string().min(1).nullable().optional(),
    teamId: z.string().min(1).nullable().optional(),
  })
  .refine(hasUserRef, userRefMessage);

const updateRosterSchema = z.object({
  active: z.boolean().optional(),
  divisionId: z.string().min(1).nullable().optional(),
  rating: z.number().min(0).max(8).nullable().optional(),
  squadLine: z.enum(["STARTER", "SUB"]).optional(),
  subForUserId: z.string().min(1).nullable().optional(),
  teamId: z.string().min(1).nullable().optional(),
});

const rosterQuerySchema = z.object({
  includeInactive: z.enum(["0", "1", "true", "false"]).optional(),
});

const createTeamSchema = z.object({
  captainUserId: z.string().trim().min(1),
  divisionId: z.string().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(80),
  partnerUserId: z.string().trim().min(1).optional(),
  skill: z.number().min(0).max(8).nullable().optional(),
});

const updateTeamSchema = z.object({
  active: z.boolean().optional(),
  divisionId: z.string().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  skill: z.number().min(0).max(8).nullable().optional(),
});

const deleteTeamQuerySchema = z.object({
  hard: z.enum(["0", "1", "true", "false"]).optional(),
});

const teamMemberSchema = z
  .object({
    ...userRefFields,
    rating: z.number().min(0).max(8).nullable().optional(),
  })
  .refine(hasUserRef, userRefMessage);

const teamSubSchema = z
  .object({
    ...userRefFields,
    subForUserId: z.string().min(1).nullable().optional(),
  })
  .refine(hasUserRef, userRefMessage);

const isTruthyFlag = (value: string | undefined) =>
  value === "1" || value === "true";

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

const toDivisionRow = (
  row: typeof leagueDivision.$inferSelect
): DivisionRow => ({
  id: row.id,
  ladderStepFloor: row.ladderStepFloor ?? null,
  leagueId: row.leagueId,
  maxUnits: row.maxUnits ?? null,
  name: row.name,
  skillMax: row.skillMax ?? null,
  skillMin: row.skillMin ?? null,
  sortOrder: row.sortOrder,
});

const resolveUser = (
  db: Db,
  ref: { userId?: string; username?: string }
): Promise<UserSummary | null> => {
  if (ref.userId) {
    return findUserById(db, ref.userId);
  }
  return ref.username
    ? findUserByUsername(db, ref.username)
    : Promise.resolve(null);
};

const userNotFound = () => errorBody("USER_NOT_FOUND", "Player not found");
const teamNotFound = () => errorBody("TEAM_NOT_FOUND", "Team not found");
const teamInactive = () =>
  errorBody("TEAM_INACTIVE", "That team is inactive and can't take players");

/** An explicit null clears the stored value; omitting the field keeps it. */
const keepUnlessSet = <T>(next: T | null | undefined, stored: T | null) =>
  next === undefined ? stored : next;
const memberNotFound = () =>
  errorBody("ROSTER_MEMBER_NOT_FOUND", "Roster member not found");
const singlesNoTeams = () =>
  errorBody("SINGLES_NO_TEAMS", "Singles leagues don't use teams");

const alreadyOnRoster = (username: string | null) =>
  errorBody("ALREADY_ON_ROSTER", "That player is already on the roster", {
    username,
  });

const capacityReached = (
  record: LeagueRecord,
  activeCount: number,
  required: number
) =>
  errorBody("CAPACITY_REACHED", "This league is full", {
    activeCount,
    maxUnits: record.maxUnits,
    required,
  });

/** Null when `required` more active members still fit under `maxUnits`. */
const capacityError = async (
  db: Db,
  record: LeagueRecord,
  required: number
) => {
  if (required <= 0) {
    return null;
  }
  const activeCount = await countActiveRoster(db, record.id);
  return activeCount + required > record.maxUnits
    ? capacityReached(record, activeCount, required)
    : null;
};

const activeStarters = async (
  db: Db,
  teamId: string,
  excludeMemberId?: string
) => {
  const rows = await db
    .select({ id: leagueRosterMember.id, userId: leagueRosterMember.userId })
    .from(leagueRosterMember)
    .where(
      and(
        eq(leagueRosterMember.teamId, teamId),
        eq(leagueRosterMember.active, true),
        ne(leagueRosterMember.squadLine, "SUB")
      )
    );
  return excludeMemberId
    ? rows.filter((row) => row.id !== excludeMemberId)
    : rows;
};

const teamFull = (starters: number) =>
  errorBody(
    "TEAM_FULL",
    `A team can have at most ${MAX_DOUBLES_STARTERS} starters`,
    {
      maxStarters: MAX_DOUBLES_STARTERS,
      starters,
    }
  );

const alreadyOnTeam = (userId: string, teamId: string) =>
  errorBody("ALREADY_ON_TEAM", "That player is already on a team", {
    teamId,
    userId,
  });

/** The member's current active team, if it isn't `exceptTeamId`. */
const otherActiveTeam = async (
  db: Db,
  member: RosterMemberRecord | null,
  exceptTeamId: string | null
): Promise<string | null> => {
  if (!(member?.active && member.teamId) || member.teamId === exceptTeamId) {
    return null;
  }
  const [team] = await db
    .select({ active: leagueTeam.active })
    .from(leagueTeam)
    .where(eq(leagueTeam.id, member.teamId))
    .limit(1);
  return team?.active ? member.teamId : null;
};

const hasPaymentRecord = async (db: Db, rosterMemberId: string) => {
  const [row] = await db
    .select({ id: leaguePayment.id })
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId))
    .limit(1);
  return Boolean(row);
};

const hasMatchHistory = async (
  db: Db,
  leagueId: string,
  userId: string
): Promise<boolean> => {
  const [row] = await db
    .select({ id: leagueSessionMatchupPlayer.id })
    .from(leagueSessionMatchupPlayer)
    .innerJoin(
      leagueSessionMatchup,
      eq(leagueSessionMatchupPlayer.matchupId, leagueSessionMatchup.id)
    )
    .where(
      and(
        eq(leagueSessionMatchup.leagueId, leagueId),
        eq(leagueSessionMatchupPlayer.userId, userId),
        ne(leagueSessionMatchup.status, "void")
      )
    )
    .limit(1);
  return Boolean(row);
};

const teamHasCompletedMatches = async (
  db: Db,
  teamId: string
): Promise<boolean> => {
  const [row] = await db
    .select({ id: leagueSessionMatchup.id })
    .from(leagueSessionMatchup)
    .where(
      and(
        or(
          eq(leagueSessionMatchup.sideATeamId, teamId),
          eq(leagueSessionMatchup.sideBTeamId, teamId)
        ),
        inArray(leagueSessionMatchup.status, [...CREDITED_TEAM_STATUSES])
      )
    )
    .limit(1);
  return Boolean(row);
};

const teamRow = async (
  db: Db,
  leagueId: string,
  teamId: string
): Promise<TeamRow | null> => {
  const rows = await listTeamRows(db, leagueId);
  return rows.find((team) => team.id === teamId) ?? null;
};

const memberRow = async (
  db: Db,
  member: RosterMemberRecord
): Promise<RosterMemberRow> => {
  const [memberUser, team] = await Promise.all([
    findUserById(db, member.userId),
    member.teamId
      ? db
          .select({ name: leagueTeam.name })
          .from(leagueTeam)
          .where(eq(leagueTeam.id, member.teamId))
          .limit(1)
      : Promise.resolve([]),
  ]);
  return toRosterMemberRow(
    member,
    memberUser ?? {
      id: member.userId,
      image: null,
      name: member.displayName,
      username: null,
    },
    team[0]?.name ?? null
  );
};

interface MemberWrite {
  divisionId: string | null;
  existing: RosterMemberRecord | null;
  leagueId: string;
  memberUser: UserSummary;
  now: Date;
  paymentStatus: "free" | "pending";
  rating: number | null;
  squadLine: SquadLine;
  subForUserId: string | null;
  teamId: string | null;
}

/** Insert a new roster row or reactivate/update the existing one. */
const buildMemberWrite = (db: Db, args: MemberWrite) => {
  if (args.existing) {
    return db
      .update(leagueRosterMember)
      .set({
        active: true,
        displayName: args.existing.displayName || args.memberUser.name,
        divisionId: args.divisionId,
        ...(args.existing.active ? {} : { paymentStatus: args.paymentStatus }),
        rating: args.rating,
        squadLine: args.squadLine,
        subForUserId: args.subForUserId,
        teamId: args.teamId,
        updatedAt: args.now,
      })
      .where(eq(leagueRosterMember.id, args.existing.id))
      .returning();
  }
  return db
    .insert(leagueRosterMember)
    .values({
      active: true,
      createdAt: args.now,
      displayName: args.memberUser.name,
      divisionId: args.divisionId,
      id: createId(),
      leagueId: args.leagueId,
      paymentStatus: args.paymentStatus,
      rating: args.rating,
      squadLine: args.squadLine,
      subForUserId: args.subForUserId,
      teamId: args.teamId,
      updatedAt: args.now,
      userId: args.memberUser.id,
    })
    .returning();
};

const paymentStatusFor = (record: LeagueRecord) =>
  record.entryFeeCents > 0 ? ("pending" as const) : ("free" as const);

interface Failure {
  body: ReturnType<typeof errorBody>;
  status: 400 | 404 | 409 | 422;
}

/** Validates a team/sub assignment for one member. */
const checkTeamAssignment = async (
  db: Db,
  args: {
    record: LeagueRecord;
    teamId: string | null;
    squadLine: SquadLine;
    subForUserId: string | null;
    member: RosterMemberRecord | null;
    userId: string;
  }
): Promise<Failure | null> => {
  if (!args.teamId) {
    if (args.squadLine === "SUB") {
      return {
        body: validationErrorBody("A sub must belong to a team"),
        status: 422,
      };
    }
    return null;
  }
  if (args.record.matchupType === "singles") {
    return { body: singlesNoTeams(), status: 400 };
  }
  const team = await findTeam(db, args.record.id, args.teamId);
  if (!team) {
    return { body: teamNotFound(), status: 404 };
  }
  if (!team.active) {
    return { body: teamInactive(), status: 409 };
  }
  const starters = await activeStarters(db, args.teamId, args.member?.id);
  if (args.squadLine === "STARTER") {
    if (starters.length >= MAX_DOUBLES_STARTERS) {
      return { body: teamFull(starters.length), status: 409 };
    }
    return null;
  }
  if (
    args.subForUserId &&
    !starters.some((starter) => starter.userId === args.subForUserId)
  ) {
    return {
      body: validationErrorBody("subForUserId must be a current starter", {
        subForUserId: args.subForUserId,
      }),
      status: 422,
    };
  }
  if (args.subForUserId === args.userId) {
    return {
      body: validationErrorBody("A player can't sub for themselves"),
      status: 422,
    };
  }
  return null;
};

const resolveDivisionId = async (
  db: Db,
  leagueId: string,
  divisionId: string | null | undefined
): Promise<{ ok: true; divisionId: string | null | undefined } | Failure> => {
  if (!divisionId) {
    return { divisionId, ok: true };
  }
  const division = await findDivision(db, leagueId, divisionId);
  return division
    ? { divisionId: division.id, ok: true }
    : { body: divisionNotFound(), status: 404 };
};

// ---------------------------------------------------------------------------
// Roster add (manager)
// ---------------------------------------------------------------------------

type AddRosterInput = z.infer<typeof addRosterSchema>;

const addSolo = async (
  db: Db,
  args: {
    record: LeagueRecord;
    input: AddRosterInput;
    memberUser: UserSummary;
    existing: RosterMemberRecord | null;
    divisionId: string | null;
  }
): Promise<
  | Failure
  | {
      body: {
        member: RosterMemberRow;
        reactivated: boolean;
        team?: TeamRow;
      };
      status: 201;
    }
> => {
  const { record, input, memberUser, existing, divisionId } = args;
  const teamId = input.teamId ?? null;
  const squadLine: SquadLine = input.squadLine ?? "STARTER";
  const subForUserId =
    squadLine === "SUB" ? (input.subForUserId ?? null) : null;
  const assignment = await checkTeamAssignment(db, {
    member: existing,
    record,
    squadLine,
    subForUserId,
    teamId,
    userId: memberUser.id,
  });
  if (assignment) {
    return assignment;
  }
  const full = await capacityError(db, record, 1);
  if (full) {
    return { body: full, status: 409 };
  }
  const [written] = await buildMemberWrite(db, {
    divisionId,
    existing,
    leagueId: record.id,
    memberUser,
    now: new Date(),
    paymentStatus: paymentStatusFor(record),
    rating: keepUnlessSet(input.rating, existing?.rating ?? null),
    squadLine,
    subForUserId,
    teamId,
  });
  if (!written) {
    throw new Error("Roster write returned no row");
  }
  await recomputeCurrentUnits(db, record.id);
  const team = teamId ? await teamRow(db, record.id, teamId) : null;
  return {
    body: {
      member: toRosterMemberRow(written, memberUser, team?.name ?? null),
      reactivated: existing !== null,
      ...(team ? { team } : {}),
    },
    status: 201,
  };
};

const normalizedSquadLine = (value: string | null): SquadLine =>
  value === "SUB" ? "SUB" : "STARTER";

type UpdateRosterInput = z.infer<typeof updateRosterSchema>;

/** Merges a roster PATCH body over the stored member placement. */
const nextPlacement = (
  member: RosterMemberRecord,
  input: UpdateRosterInput
) => {
  const active = input.active ?? member.active;
  const teamId =
    (input.teamId === undefined ? member.teamId : input.teamId) ?? null;
  const squadLine = input.squadLine ?? normalizedSquadLine(member.squadLine);
  let subForUserId: string | null = null;
  if (squadLine === "SUB") {
    subForUserId =
      input.subForUserId === undefined
        ? member.subForUserId
        : input.subForUserId;
  }
  const reactivating = active && !member.active;
  const placementChanged =
    teamId !== member.teamId ||
    squadLine !== normalizedSquadLine(member.squadLine) ||
    subForUserId !== member.subForUserId ||
    reactivating;
  // A starter who leaves their team (or the roster) no longer has subs.
  const leftStarterSpot =
    member.teamId !== null &&
    member.squadLine !== "SUB" &&
    (!active || teamId !== member.teamId || squadLine === "SUB");
  return {
    active,
    leftStarterSpot,
    placementChanged,
    reactivating,
    squadLine,
    subForUserId,
    teamId,
  };
};

const checkRosterUpdate = async (
  db: Db,
  record: LeagueRecord,
  member: RosterMemberRecord,
  placement: ReturnType<typeof nextPlacement>
): Promise<Failure | null> => {
  if (!placement.active) {
    return null;
  }
  if (placement.placementChanged) {
    const assignment = await checkTeamAssignment(db, {
      member,
      record,
      squadLine: placement.squadLine,
      subForUserId: placement.subForUserId,
      teamId: placement.teamId,
      userId: member.userId,
    });
    if (assignment) {
      return assignment;
    }
  }
  if (!placement.reactivating) {
    return null;
  }
  const existingActive = await findRosterMember(db, record.id, member.userId);
  if (existingActive?.active && existingActive.id !== member.id) {
    return { body: alreadyOnRoster(null), status: 409 };
  }
  const full = await capacityError(db, record, 1);
  return full ? { body: full, status: 409 } : null;
};

const addWithPartner = async (
  db: Db,
  args: {
    record: LeagueRecord;
    input: AddRosterInput;
    memberUser: UserSummary;
    existing: RosterMemberRecord | null;
    divisionId: string | null;
  }
): Promise<
  | Failure
  | {
      body: {
        member: RosterMemberRow;
        members: RosterMemberRow[];
        team: TeamRow;
      };
      status: 201;
    }
> => {
  const { record, input, memberUser, existing, divisionId } = args;
  if (record.matchupType === "singles") {
    return { body: singlesNoTeams(), status: 400 };
  }
  const partner = await resolveUser(db, {
    userId: input.partnerUserId,
    username: input.partnerUsername,
  });
  if (!partner) {
    return { body: userNotFound(), status: 404 };
  }
  if (partner.id === memberUser.id) {
    return {
      body: validationErrorBody("A player can't partner with themselves"),
      status: 422,
    };
  }
  const existingPartner = await findRosterMember(db, record.id, partner.id);
  if (existingPartner?.active) {
    return { body: alreadyOnRoster(partner.username), status: 409 };
  }
  const full = await capacityError(db, record, 2);
  if (full) {
    return { body: full, status: 409 };
  }
  const now = new Date();
  const teamId = createId();
  const teamName = `${memberUser.name} / ${partner.name}`;
  const paymentStatus = paymentStatusFor(record);
  const shared = {
    divisionId,
    leagueId: record.id,
    now,
    paymentStatus,
    squadLine: "STARTER" as const,
    subForUserId: null,
    teamId,
  };
  // Team plus both roster rows in one D1 batch; each statement is one row.
  await db.batch(
    asBatch([
      db.insert(leagueTeam).values({
        active: true,
        captainUserId: memberUser.id,
        createdAt: now,
        divisionId,
        id: teamId,
        leagueId: record.id,
        name: teamName,
        updatedAt: now,
      }),
      buildMemberWrite(db, {
        ...shared,
        existing,
        memberUser,
        rating: keepUnlessSet(input.rating, existing?.rating ?? null),
      }),
      buildMemberWrite(db, {
        ...shared,
        existing: existingPartner,
        memberUser: partner,
        rating: existingPartner?.rating ?? null,
      }),
    ])
  );
  await recomputeCurrentUnits(db, record.id);
  const [callerRecord, partnerRecord, team] = await Promise.all([
    findRosterMember(db, record.id, memberUser.id),
    findRosterMember(db, record.id, partner.id),
    teamRow(db, record.id, teamId),
  ]);
  if (!(callerRecord && partnerRecord && team)) {
    throw new Error("Team write did not persist");
  }
  const callerRow = toRosterMemberRow(callerRecord, memberUser, teamName);
  const partnerRow = toRosterMemberRow(partnerRecord, partner, teamName);
  return {
    body: { member: callerRow, members: [callerRow, partnerRow], team },
    status: 201,
  };
};

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export const rosterRouter = new Hono<AppEnv>()
  // ---- Divisions ---------------------------------------------------------
  .get("/:id/divisions", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    return c.json(
      { divisions: await listDivisions(db, access.league.id) },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/divisions",
    requireAuth,
    zValidator("json", createDivisionSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const input = c.req.valid("json");
      if (
        input.skillMin !== undefined &&
        input.skillMin !== null &&
        input.skillMax !== undefined &&
        input.skillMax !== null &&
        input.skillMin > input.skillMax
      ) {
        return c.json(
          validationErrorBody("skillMin can't be above skillMax"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const now = new Date();
      const [division] = await db
        .insert(leagueDivision)
        .values({
          createdAt: now,
          id: createId(),
          ladderStepFloor: input.ladderStepFloor ?? null,
          leagueId: access.league.id,
          maxUnits: input.maxUnits ?? null,
          name: input.name,
          skillMax: input.skillMax ?? null,
          skillMin: input.skillMin ?? null,
          sortOrder: input.sortOrder ?? 0,
          updatedAt: now,
        })
        .returning();
      if (!division) {
        throw new Error("Division insert returned no row");
      }
      return c.json(
        { division: toDivisionRow(division) },
        HttpStatusCodes.CREATED
      );
    }
  )
  .patch(
    "/:id/divisions/:divisionId",
    requireAuth,
    zValidator("json", updateDivisionSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const existing = await findDivision(
        db,
        access.league.id,
        c.req.param("divisionId")
      );
      if (!existing) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const input = c.req.valid("json");
      const skillMin =
        input.skillMin === undefined ? existing.skillMin : input.skillMin;
      const skillMax =
        input.skillMax === undefined ? existing.skillMax : input.skillMax;
      if (skillMin !== null && skillMax !== null && skillMin > skillMax) {
        return c.json(
          validationErrorBody("skillMin can't be above skillMax"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const [division] = await db
        .update(leagueDivision)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(leagueDivision.id, existing.id))
        .returning();
      return c.json(
        { division: toDivisionRow(division ?? existing) },
        HttpStatusCodes.OK
      );
    }
  )
  .delete("/:id/divisions/:divisionId", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const division = await findDivision(
      db,
      access.league.id,
      c.req.param("divisionId")
    );
    if (!division) {
      return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    const now = new Date();
    // Null every reference explicitly (spec 5.6) before the delete, all in
    // one D1 transaction.
    await db.batch(
      asBatch([
        db
          .update(leagueTeam)
          .set({ divisionId: null, updatedAt: now })
          .where(eq(leagueTeam.divisionId, division.id)),
        db
          .update(leagueRosterMember)
          .set({ divisionId: null, updatedAt: now })
          .where(eq(leagueRosterMember.divisionId, division.id)),
        db
          .update(leagueSession)
          .set({ divisionId: null, updatedAt: now })
          .where(eq(leagueSession.divisionId, division.id)),
        db
          .update(leagueSessionMatchup)
          .set({ divisionId: null, updatedAt: now })
          .where(eq(leagueSessionMatchup.divisionId, division.id)),
        db
          .update(leagueStanding)
          .set({ divisionId: null, updatedAt: now })
          .where(eq(leagueStanding.divisionId, division.id)),
        db
          .update(leagueLadderStepHistory)
          .set({ divisionId: null })
          .where(eq(leagueLadderStepHistory.divisionId, division.id)),
        db.delete(leagueDivision).where(eq(leagueDivision.id, division.id)),
      ])
    );
    return c.json({ deleted: true }, HttpStatusCodes.OK);
  })

  // ---- Roster ------------------------------------------------------------
  .get(
    "/:id/roster.csv",
    requireAuth,
    zValidator("query", rosterQuerySchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const includeInactive = isTruthyFlag(
        c.req.valid("query").includeInactive
      );
      const rows = await db
        .select({
          active: leagueRosterMember.active,
          createdAt: leagueRosterMember.createdAt,
          displayName: user.name,
          divisionName: leagueDivision.name,
          paymentStatus: leagueRosterMember.paymentStatus,
          rating: leagueRosterMember.rating,
          squadLine: leagueRosterMember.squadLine,
          teamName: leagueTeam.name,
          username: user.username,
        })
        .from(leagueRosterMember)
        .innerJoin(user, eq(leagueRosterMember.userId, user.id))
        .leftJoin(leagueTeam, eq(leagueRosterMember.teamId, leagueTeam.id))
        .leftJoin(
          leagueDivision,
          eq(leagueRosterMember.divisionId, leagueDivision.id)
        )
        .where(
          includeInactive
            ? eq(leagueRosterMember.leagueId, access.league.id)
            : and(
                eq(leagueRosterMember.leagueId, access.league.id),
                eq(leagueRosterMember.active, true)
              )
        )
        .orderBy(asc(leagueRosterMember.createdAt), asc(user.name));
      const csv = buildLeagueRosterCsv(
        rows.map((row) => ({
          active: row.active,
          createdAt: row.createdAt,
          displayName: row.displayName,
          divisionName: row.divisionName ?? null,
          isSub: row.squadLine === "SUB",
          paymentStatus: row.paymentStatus,
          rating: row.rating ?? null,
          squadLine: row.squadLine,
          teamName: row.teamName ?? null,
          username: row.username ?? null,
        }))
      );
      const safeLeagueId = access.league.id.replaceAll(/[^A-Za-z0-9_-]/gu, "_");
      return c.body(csv, HttpStatusCodes.OK, {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="league-${safeLeagueId}-roster.csv"`,
        "Content-Type": "text/csv; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
    }
  )
  .get(
    "/:id/roster",
    requireAuth,
    zValidator("query", rosterQuerySchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const includeInactive = isTruthyFlag(
        c.req.valid("query").includeInactive
      );
      const [rows, teams] = await Promise.all([
        db
          .select({
            member: leagueRosterMember,
            teamName: leagueTeam.name,
            user: {
              id: user.id,
              image: user.image,
              name: user.name,
              username: user.username,
            },
          })
          .from(leagueRosterMember)
          .innerJoin(user, eq(leagueRosterMember.userId, user.id))
          .leftJoin(leagueTeam, eq(leagueRosterMember.teamId, leagueTeam.id))
          .where(
            includeInactive
              ? eq(leagueRosterMember.leagueId, access.league.id)
              : and(
                  eq(leagueRosterMember.leagueId, access.league.id),
                  eq(leagueRosterMember.active, true)
                )
          )
          .orderBy(asc(leagueRosterMember.createdAt), asc(user.name)),
        listTeamRows(db, access.league.id),
      ]);
      const members = rows.map((row) =>
        toRosterMemberRow(row.member, row.user, row.teamName ?? null)
      );
      const active = members.filter((member) => member.active);
      return c.json(
        {
          counts: {
            activeMembers: active.length,
            activeTeams: teams.filter((team) => team.active).length,
            subs: active.filter((member) => member.isSub).length,
          },
          members,
          teams,
        },
        HttpStatusCodes.OK
      );
    }
  )
  .post(
    "/:id/roster",
    requireAuth,
    zValidator("json", addRosterSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      const input = c.req.valid("json");
      const memberUser = await resolveUser(db, input);
      if (!memberUser) {
        return c.json(userNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const division = await resolveDivisionId(db, record.id, input.divisionId);
      if (!("ok" in division)) {
        return c.json(division.body, division.status);
      }
      const existing = await findRosterMember(db, record.id, memberUser.id);
      if (existing?.active) {
        return c.json(
          alreadyOnRoster(memberUser.username),
          HttpStatusCodes.CONFLICT
        );
      }
      const divisionId = keepUnlessSet(
        division.divisionId,
        existing?.divisionId ?? null
      );

      if (input.partnerUserId ?? input.partnerUsername) {
        const result = await addWithPartner(db, {
          divisionId,
          existing,
          input,
          memberUser,
          record,
        });
        return c.json(result.body, result.status);
      }

      const result = await addSolo(db, {
        divisionId,
        existing,
        input,
        memberUser,
        record,
      });
      return c.json(result.body, result.status);
    }
  )
  .patch(
    "/:id/roster/:memberId",
    requireAuth,
    zValidator("json", updateRosterSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      const [member] = await db
        .select()
        .from(leagueRosterMember)
        .where(
          and(
            eq(leagueRosterMember.id, c.req.param("memberId")),
            eq(leagueRosterMember.leagueId, record.id)
          )
        )
        .limit(1);
      if (!member) {
        return c.json(memberNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const input = c.req.valid("json");
      const division = await resolveDivisionId(db, record.id, input.divisionId);
      if (!("ok" in division)) {
        return c.json(division.body, division.status);
      }
      const placement = nextPlacement(member, input);
      const { active, squadLine, subForUserId, teamId } = placement;
      const blocked = await checkRosterUpdate(db, record, member, placement);
      if (blocked) {
        return c.json(blocked.body, blocked.status);
      }
      const now = new Date();
      const statements: unknown[] = [
        db
          .update(leagueRosterMember)
          .set({
            active,
            ...(division.divisionId === undefined
              ? {}
              : { divisionId: division.divisionId }),
            ...(input.rating === undefined ? {} : { rating: input.rating }),
            squadLine,
            subForUserId,
            teamId,
            updatedAt: now,
          })
          .where(eq(leagueRosterMember.id, member.id))
          .returning(),
      ];
      if (placement.leftStarterSpot && member.teamId) {
        statements.push(
          db
            .update(leagueRosterMember)
            .set({ subForUserId: null, updatedAt: now })
            .where(
              and(
                eq(leagueRosterMember.teamId, member.teamId),
                eq(leagueRosterMember.subForUserId, member.userId)
              )
            )
        );
      }
      const [[updated]] = (await db.batch(asBatch(statements))) as unknown as [
        RosterMemberRecord[],
      ];
      if (active !== member.active) {
        await recomputeCurrentUnits(db, record.id);
      }
      return c.json(
        { member: await memberRow(db, updated ?? member) },
        HttpStatusCodes.OK
      );
    }
  )
  .delete("/:id/roster/:memberId", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const record = access.league;
    const [member] = await db
      .select()
      .from(leagueRosterMember)
      .where(
        and(
          eq(leagueRosterMember.id, c.req.param("memberId")),
          eq(leagueRosterMember.leagueId, record.id)
        )
      )
      .limit(1);
    if (!member) {
      return c.json(memberNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    const row = await memberRow(db, member);
    const now = new Date();
    const clearSubs = member.teamId
      ? db
          .update(leagueRosterMember)
          .set({ subForUserId: null, updatedAt: now })
          .where(
            and(
              eq(leagueRosterMember.teamId, member.teamId),
              eq(leagueRosterMember.subForUserId, member.userId)
            )
          )
      : null;
    // Played matches or any payment row (payments cascade on delete) keep the
    // member as an inactive row instead of a hard delete.
    const [played, paid] = await Promise.all([
      hasMatchHistory(db, record.id, member.userId),
      hasPaymentRecord(db, member.id),
    ]);
    const deactivate = played || paid;
    const write = deactivate
      ? db
          .update(leagueRosterMember)
          .set({
            active: false,
            squadLine: "STARTER",
            subForUserId: null,
            teamId: null,
            updatedAt: now,
          })
          .where(eq(leagueRosterMember.id, member.id))
      : db
          .delete(leagueRosterMember)
          .where(eq(leagueRosterMember.id, member.id));
    await db.batch(asBatch(clearSubs ? [clearSubs, write] : [write]));
    // An unpaid hold can always be closed. Only a started league keeps the
    // entry fee (refunds are offered before play begins).
    const refund = leagueHasStarted(record)
      ? { failed: false, refunded: false }
      : await refundLeaguePaymentForMember(db, c.env, member.id);
    await expirePendingLeaguePaymentForMember(db, c.env, member.id);
    await recomputeCurrentUnits(db, record.id);
    return c.json(
      {
        deactivated: deactivate,
        deleted: !deactivate,
        member: deactivate
          ? {
              ...row,
              active: false,
              isSub: false,
              squadLine: "STARTER",
              subForUserId: null,
              teamId: null,
              teamName: null,
            }
          : row,
        refundFailed: refund.failed,
        refunded: refund.refunded,
      },
      HttpStatusCodes.OK
    );
  })

  // ---- Teams -------------------------------------------------------------
  .get("/:id/teams", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    if (access.league.matchupType === "singles") {
      return c.json(singlesNoTeams(), HttpStatusCodes.BAD_REQUEST);
    }
    return c.json(
      { teams: await listTeamRows(db, access.league.id) },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/teams",
    requireAuth,
    zValidator("json", createTeamSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      if (record.matchupType === "singles") {
        return c.json(singlesNoTeams(), HttpStatusCodes.BAD_REQUEST);
      }
      const input = c.req.valid("json");
      if (input.partnerUserId === input.captainUserId) {
        return c.json(
          validationErrorBody("Captain and partner must be different players"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const division = await resolveDivisionId(db, record.id, input.divisionId);
      if (!("ok" in division)) {
        return c.json(division.body, division.status);
      }
      const userIds = [input.captainUserId, input.partnerUserId].filter(
        (id): id is string => Boolean(id)
      );
      const players = await Promise.all(
        userIds.map(async (userId) => {
          const [summary, member] = await Promise.all([
            findUserById(db, userId),
            findRosterMember(db, record.id, userId),
          ]);
          return { member, summary, userId };
        })
      );
      if (players.some((player) => !player.summary)) {
        return c.json(userNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const otherTeams = await Promise.all(
        players.map((player) => otherActiveTeam(db, player.member, null))
      );
      const conflict = otherTeams.findIndex((team) => team !== null);
      const conflictTeam = otherTeams[conflict];
      const conflictPlayer = players[conflict];
      if (conflictTeam && conflictPlayer) {
        return c.json(
          alreadyOnTeam(conflictPlayer.userId, conflictTeam),
          HttpStatusCodes.CONFLICT
        );
      }
      const newMembers = players.filter((player) => !player.member?.active);
      const full = await capacityError(db, record, newMembers.length);
      if (full) {
        return c.json(full, HttpStatusCodes.CONFLICT);
      }
      const now = new Date();
      const teamId = createId();
      const divisionId = division.divisionId ?? null;
      await db.batch(
        asBatch([
          db.insert(leagueTeam).values({
            active: true,
            captainUserId: input.captainUserId,
            createdAt: now,
            divisionId,
            id: teamId,
            leagueId: record.id,
            name: input.name,
            skill: input.skill ?? null,
            updatedAt: now,
          }),
          ...players.map((player) =>
            buildMemberWrite(db, {
              divisionId: divisionId ?? player.member?.divisionId ?? null,
              existing: player.member,
              leagueId: record.id,
              memberUser: player.summary as UserSummary,
              now,
              paymentStatus: paymentStatusFor(record),
              rating: player.member?.rating ?? null,
              squadLine: "STARTER",
              subForUserId: null,
              teamId,
            })
          ),
        ])
      );
      await recomputeCurrentUnits(db, record.id);
      return c.json(
        { team: await teamRow(db, record.id, teamId) },
        HttpStatusCodes.CREATED
      );
    }
  )
  .patch(
    "/:id/teams/:teamId",
    requireAuth,
    zValidator("json", updateTeamSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      if (record.matchupType === "singles") {
        return c.json(singlesNoTeams(), HttpStatusCodes.BAD_REQUEST);
      }
      const team = await findTeam(db, record.id, c.req.param("teamId"));
      if (!team) {
        return c.json(teamNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const input = c.req.valid("json");
      const division = await resolveDivisionId(db, record.id, input.divisionId);
      if (!("ok" in division)) {
        return c.json(division.body, division.status);
      }
      const now = new Date();
      const statements: unknown[] = [
        db
          .update(leagueTeam)
          .set({
            ...(input.active === undefined ? {} : { active: input.active }),
            ...(division.divisionId === undefined
              ? {}
              : { divisionId: division.divisionId }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.skill === undefined ? {} : { skill: input.skill }),
            updatedAt: now,
          })
          .where(eq(leagueTeam.id, team.id)),
      ];
      if (division.divisionId !== undefined) {
        // Members follow their team's division.
        statements.push(
          db
            .update(leagueRosterMember)
            .set({ divisionId: division.divisionId, updatedAt: now })
            .where(eq(leagueRosterMember.teamId, team.id))
        );
      }
      await db.batch(asBatch(statements));
      return c.json(
        { team: await teamRow(db, record.id, team.id) },
        HttpStatusCodes.OK
      );
    }
  )
  .delete(
    "/:id/teams/:teamId",
    requireAuth,
    zValidator("query", deleteTeamQuerySchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      if (record.matchupType === "singles") {
        return c.json(singlesNoTeams(), HttpStatusCodes.BAD_REQUEST);
      }
      const team = await findTeam(db, record.id, c.req.param("teamId"));
      if (!team) {
        return c.json(teamNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const hard = isTruthyFlag(c.req.valid("query").hard);
      const history = await teamHasCompletedMatches(db, team.id);
      if (history && hard) {
        return c.json(
          errorBody(
            "TEAM_HAS_COMPLETED_MATCHES",
            "This team has completed matches; deactivate it instead"
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const now = new Date();
      if (history) {
        await db
          .update(leagueTeam)
          .set({ active: false, updatedAt: now })
          .where(eq(leagueTeam.id, team.id));
        return c.json(
          { deactivated: true, deleted: false },
          HttpStatusCodes.OK
        );
      }
      await db.batch(
        asBatch([
          db
            .update(leagueRosterMember)
            .set({
              squadLine: "STARTER",
              subForUserId: null,
              teamId: null,
              updatedAt: now,
            })
            .where(eq(leagueRosterMember.teamId, team.id)),
          db.delete(leagueTeam).where(eq(leagueTeam.id, team.id)),
        ])
      );
      return c.json({ deactivated: false, deleted: true }, HttpStatusCodes.OK);
    }
  )
  .post(
    "/:id/teams/:teamId/members",
    requireAuth,
    zValidator("json", teamMemberSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const input = c.req.valid("json");
      const result = await assignToTeam(db, {
        input,
        record: access.league,
        squadLine: "STARTER",
        subForUserId: null,
        teamId: c.req.param("teamId"),
      });
      return c.json(result.body, result.status);
    }
  )
  .delete("/:id/teams/:teamId/members/:userId", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const result = await removeFromTeam(db, {
      record: access.league,
      squadLine: "STARTER",
      teamId: c.req.param("teamId"),
      userId: c.req.param("userId"),
    });
    return c.json(result.body, result.status);
  })
  .post(
    "/:id/teams/:teamId/subs",
    requireAuth,
    zValidator("json", teamSubSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const input = c.req.valid("json");
      const result = await assignToTeam(db, {
        input,
        record: access.league,
        squadLine: "SUB",
        subForUserId: input.subForUserId ?? null,
        teamId: c.req.param("teamId"),
      });
      return c.json(result.body, result.status);
    }
  )
  .delete("/:id/teams/:teamId/subs/:userId", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const result = await removeFromTeam(db, {
      record: access.league,
      squadLine: "SUB",
      teamId: c.req.param("teamId"),
      userId: c.req.param("userId"),
    });
    return c.json(result.body, result.status);
  });

// ---------------------------------------------------------------------------
// Team membership helpers (hoisted function declarations keep the router
// readable top to bottom).
// ---------------------------------------------------------------------------

interface TeamAssignee {
  team: TeamRecord;
  memberUser: UserSummary;
  existing: RosterMemberRecord | null;
}

async function loadTeamAssignee(
  db: Db,
  record: LeagueRecord,
  teamId: string,
  input: { userId?: string; username?: string }
): Promise<Failure | TeamAssignee> {
  const team: TeamRecord | null = await findTeam(db, record.id, teamId);
  if (!team) {
    return { body: teamNotFound(), status: 404 };
  }
  if (!team.active) {
    return { body: teamInactive(), status: 409 };
  }
  const memberUser = await resolveUser(db, input);
  if (!memberUser) {
    return { body: userNotFound(), status: 404 };
  }
  const existing = await findRosterMember(db, record.id, memberUser.id);
  const otherTeam = await otherActiveTeam(db, existing, team.id);
  if (otherTeam) {
    return { body: alreadyOnTeam(memberUser.id, otherTeam), status: 409 };
  }
  return { existing, memberUser, team };
}

/** The line this member already holds on `teamId`, if any. */
const lineOnTeam = (
  member: RosterMemberRecord | null,
  teamId: string
): SquadLine | null =>
  member?.active && member.teamId === teamId
    ? normalizedSquadLine(member.squadLine)
    : null;

async function writeTeamAssignment(
  db: Db,
  args: TeamAssignee & {
    record: LeagueRecord;
    squadLine: SquadLine;
    subForUserId: string | null;
    rating: number | null | undefined;
    demotingStarter: boolean;
  }
): Promise<RosterMemberRecord> {
  const { record, team, memberUser, existing, squadLine, subForUserId } = args;
  const now = new Date();
  const statements: unknown[] = [
    buildMemberWrite(db, {
      divisionId: team.divisionId ?? existing?.divisionId ?? null,
      existing,
      leagueId: record.id,
      memberUser,
      now,
      paymentStatus: paymentStatusFor(record),
      rating: keepUnlessSet(args.rating, existing?.rating ?? null),
      squadLine,
      subForUserId,
      teamId: team.id,
    }),
  ];
  if (args.demotingStarter) {
    statements.push(
      db
        .update(leagueRosterMember)
        .set({ subForUserId: null, updatedAt: now })
        .where(
          and(
            eq(leagueRosterMember.teamId, team.id),
            eq(leagueRosterMember.subForUserId, memberUser.id)
          )
        )
    );
  }
  const [[written]] = (await db.batch(asBatch(statements))) as unknown as [
    RosterMemberRecord[],
  ];
  if (!written) {
    throw new Error("Team assignment returned no row");
  }
  return written;
}

async function assignToTeam(
  db: Db,
  args: {
    record: LeagueRecord;
    teamId: string;
    squadLine: SquadLine;
    subForUserId: string | null;
    input: { userId?: string; username?: string; rating?: number | null };
  }
): Promise<
  | Failure
  | {
      body: { member: RosterMemberRow; team: TeamRow | null };
      status: 200 | 201;
    }
> {
  const { record, squadLine, subForUserId } = args;
  if (record.matchupType === "singles") {
    return { body: singlesNoTeams(), status: 400 };
  }
  const loaded = await loadTeamAssignee(db, record, args.teamId, args.input);
  if ("body" in loaded) {
    return loaded;
  }
  const { team, memberUser, existing } = loaded;
  const currentLine = lineOnTeam(existing, team.id);
  const unchanged =
    existing !== null &&
    currentLine === squadLine &&
    (args.input.rating === undefined ||
      args.input.rating === existing.rating) &&
    (squadLine === "STARTER" || existing.subForUserId === subForUserId);
  if (unchanged) {
    return {
      body: {
        member: toRosterMemberRow(existing, memberUser, team.name),
        team: await teamRow(db, record.id, team.id),
      },
      status: 200,
    };
  }
  const assignment = await checkTeamAssignment(db, {
    member: existing,
    record,
    squadLine,
    subForUserId,
    teamId: team.id,
    userId: memberUser.id,
  });
  if (assignment) {
    return assignment;
  }
  const full = await capacityError(db, record, existing?.active ? 0 : 1);
  if (full) {
    return { body: full, status: 409 };
  }
  const written = await writeTeamAssignment(db, {
    ...loaded,
    demotingStarter: currentLine === "STARTER" && squadLine === "SUB",
    rating: args.input.rating,
    record,
    squadLine,
    subForUserId,
  });
  if (!existing?.active) {
    await recomputeCurrentUnits(db, record.id);
  }
  return {
    body: {
      member: toRosterMemberRow(written, memberUser, team.name),
      team: await teamRow(db, record.id, team.id),
    },
    status: 201,
  };
}

async function removeFromTeam(
  db: Db,
  args: {
    record: LeagueRecord;
    teamId: string;
    userId: string;
    squadLine: SquadLine;
  }
): Promise<
  | Failure
  | { body: { member: RosterMemberRow; team: TeamRow | null }; status: 200 }
> {
  const { record } = args;
  if (record.matchupType === "singles") {
    return { body: singlesNoTeams(), status: 400 };
  }
  const team = await findTeam(db, record.id, args.teamId);
  if (!team) {
    return { body: teamNotFound(), status: 404 };
  }
  const member = await findRosterMember(db, record.id, args.userId);
  const onLine =
    member?.active &&
    member.teamId === team.id &&
    (args.squadLine === "SUB"
      ? member.squadLine === "SUB"
      : member.squadLine !== "SUB");
  if (!(member && onLine)) {
    return { body: memberNotFound(), status: 404 };
  }
  const now = new Date();
  const statements: unknown[] = [
    db
      .update(leagueRosterMember)
      .set({
        squadLine: "STARTER",
        subForUserId: null,
        teamId: null,
        updatedAt: now,
      })
      .where(eq(leagueRosterMember.id, member.id))
      .returning(),
  ];
  if (args.squadLine === "STARTER") {
    statements.push(
      db
        .update(leagueRosterMember)
        .set({ subForUserId: null, updatedAt: now })
        .where(
          and(
            eq(leagueRosterMember.teamId, team.id),
            eq(leagueRosterMember.subForUserId, member.userId)
          )
        )
    );
  }
  const [[updated]] = (await db.batch(asBatch(statements))) as unknown as [
    RosterMemberRecord[],
  ];
  return {
    body: {
      member: await memberRow(db, updated ?? member),
      team: await teamRow(db, record.id, team.id),
    },
    status: 200,
  };
}
