import { createDb } from "@rallycaststv/db";
import { user as userTable } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  eventScoreSubmission,
  organizationMember,
} from "@rallycaststv/db/schema/domain";
import { league } from "@rallycaststv/db/schema/leagues";
import { DurableObject } from "cloudflare:workers";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";

import { planSingleEliminationAdvancement } from "../lib/bracket";
import { enqueueEventActivity } from "../lib/event-activity";
import type { EventActivityMessage } from "../lib/event-activity";
import { insertEventMatches } from "../lib/event-matches";
import { createId } from "../lib/ids";
import { D1_SAFE_BIND_LIMIT } from "../lib/league/chunks";
import {
  createSideLabelResolver,
  loadLeagueSideLabels,
} from "../lib/league/labels";
import type { SideUserSummary } from "../lib/league/labels";

interface EventCoordinatorEnv {
  DB: D1Database;
  EVENT_ACTIVITY_QUEUE?: Queue<EventActivityMessage>;
}

interface JoinEventInput {
  eventId: string;
  userId: string;
}

interface SubmitScoreInput {
  eventId: string;
  matchId: string;
  note?: string;
  playerOneScore: number;
  playerTwoScore: number;
  submittedByUserId: string;
  winnerUserId: string;
}

const isMatchingSubmission = (
  left: typeof eventScoreSubmission.$inferSelect,
  right: SubmitScoreInput
) =>
  left.playerOneScore === right.playerOneScore &&
  left.playerTwoScore === right.playerTwoScore &&
  left.winnerUserId === right.winnerUserId;

const runBackground = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    console.error("Event coordinator background task failed:", error);
  }
};

const markEventCompleted = async (
  db: ReturnType<typeof createDb>,
  eventId: string
) => {
  await db
    .update(event)
    .set({ status: "completed", updatedAt: new Date() })
    .where(and(eq(event.id, eventId), ne(event.status, "completed")));
};

/**
 * Advances the bracket after any confirmed result. Single elimination moves
 * the winner into the next-round slot immediately (no waiting for the rest
 * of the round); round robin completes the event once every match is played.
 */
const advanceBracket = async (
  db: ReturnType<typeof createDb>,
  env: EventCoordinatorEnv,
  record: typeof event.$inferSelect
) => {
  const matches = await db
    .select()
    .from(eventMatch)
    .where(eq(eventMatch.eventId, record.id))
    .orderBy(asc(eventMatch.round), asc(eventMatch.createdAt));

  if (record.bracketType === "round_robin") {
    const active = matches.filter((match) => match.status !== "cancelled");
    if (
      active.length > 0 &&
      active.every((match) => match.status === "completed")
    ) {
      await markEventCompleted(db, record.id);
    }
    return;
  }

  const plan = planSingleEliminationAdvancement(matches);
  const courtLabels = JSON.parse(record.courtLabelsJson ?? "[]") as string[];
  const readyMatchIds = [...plan.readyMatchIds];

  for (const update of plan.updates) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- bracket advancement updates matches in order
    await db
      .update(eventMatch)
      .set({
        playerOneUserId: update.playerOneUserId,
        playerTwoUserId: update.playerTwoUserId,
        updatedAt: new Date(),
      })
      .where(
        and(eq(eventMatch.id, update.id), eq(eventMatch.status, "scheduled"))
      );
  }

  if (plan.creates.length > 0) {
    const base = Date.now();
    const created = plan.creates.map((create, index) => ({
      courtLabel:
        courtLabels.length > 0
          ? (courtLabels[create.slot % courtLabels.length] ?? null)
          : null,
      createdAt: new Date(base + index),
      eventId: record.id,
      id: createId(),
      playerOneUserId: create.playerOneUserId,
      playerTwoUserId: create.playerTwoUserId,
      round: create.round,
      status: "scheduled" as const,
    }));
    await insertEventMatches(db, created);
    for (const match of created) {
      if (match.playerOneUserId && match.playerTwoUserId) {
        readyMatchIds.push(match.id);
      }
    }
  }

  for (const matchId of readyMatchIds) {
    runBackground(
      enqueueEventActivity(env.EVENT_ACTIVITY_QUEUE, {
        eventId: record.id,
        matchId,
        type: "event.match.assigned",
      })
    );
  }

  if (plan.championUserId) {
    await markEventCompleted(db, record.id);
  }
};

export class EventCoordinator extends DurableObject<EventCoordinatorEnv> {
  async getSnapshot(eventId: string) {
    const db = createDb(this.env.DB);
    const [registrationCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(eventRegistration)
      .where(
        and(
          eq(eventRegistration.eventId, eventId),
          ne(eventRegistration.status, "cancelled")
        )
      )
      .limit(1);
    const matchRows = await db
      .select()
      .from(eventMatch)
      .where(eq(eventMatch.eventId, eventId))
      .orderBy(asc(eventMatch.round), asc(eventMatch.createdAt));
    const scoreSubmissions = await db
      .select()
      .from(eventScoreSubmission)
      .where(eq(eventScoreSubmission.eventId, eventId))
      .orderBy(asc(eventScoreSubmission.createdAt));

    // League playoff sides prefer the stored team label; later rounds fill
    // in on advancement. Non-playoff events keep their stored labels.
    const [playoffLeague] = await db
      .select({ id: league.id })
      .from(league)
      .where(eq(league.playoffEventId, eventId))
      .limit(1);
    let matches = matchRows;
    if (playoffLeague) {
      const playerIds = [
        ...new Set(
          matchRows.flatMap((match) =>
            [match.playerOneUserId, match.playerTwoUserId].filter(
              (value): value is string => Boolean(value)
            )
          )
        ),
      ];
      const userIdChunks: string[][] = [];
      for (
        let index = 0;
        index < playerIds.length;
        index += D1_SAFE_BIND_LIMIT
      ) {
        userIdChunks.push(playerIds.slice(index, index + D1_SAFE_BIND_LIMIT));
      }
      const userRowChunks = await Promise.all(
        userIdChunks.map((chunk) =>
          db
            .select({
              displayUsername: userTable.displayUsername,
              id: userTable.id,
              name: userTable.name,
              username: userTable.username,
            })
            .from(userTable)
            .where(inArray(userTable.id, chunk))
        )
      );
      const userSummaryById = new Map<string, SideUserSummary>();
      for (const row of userRowChunks.flat()) {
        userSummaryById.set(row.id, {
          displayName: row.displayUsername ?? row.name,
          name: row.name,
          username: row.username,
        });
      }
      const { teamNameById, teamNameByUser } = await loadLeagueSideLabels(
        db,
        playoffLeague.id
      );
      const resolve = createSideLabelResolver({
        teamNameById,
        teamNameByUser,
        userSummaryById,
      });
      matches = matchRows.map((match) => ({
        ...match,
        sideOneLabel:
          resolve({
            explicitLabel: match.sideOneLabel,
            teamId: match.sideOneTeamId,
            userId: match.playerOneUserId,
          }) ?? match.sideOneLabel,
        sideTwoLabel:
          resolve({
            explicitLabel: match.sideTwoLabel,
            teamId: match.sideTwoTeamId,
            userId: match.playerTwoUserId,
          }) ?? match.sideTwoLabel,
      }));
    }

    return {
      matches,
      registrationCount: registrationCount?.count ?? 0,
      scoreSubmissions,
    };
  }

  async joinEvent({ eventId, userId }: JoinEventInput) {
    const db = createDb(this.env.DB);
    const [record] = await db
      .select()
      .from(event)
      .where(eq(event.id, eventId))
      .limit(1);

    if (!record || record.status === "cancelled") {
      return { error: "Event not found" as const };
    }

    const [countRow] = await db
      .select({ count: sql<number>`count(*)` })
      .from(eventRegistration)
      .where(
        and(
          eq(eventRegistration.eventId, eventId),
          ne(eventRegistration.status, "cancelled")
        )
      )
      .limit(1);
    const activeRegistrationCount = countRow?.count ?? 0;
    const status: "registered" | "waitlisted" =
      record.capacity && activeRegistrationCount >= record.capacity
        ? "waitlisted"
        : "registered";
    const registration = {
      eventId,
      id: createId(),
      status,
      userId,
    };

    await db
      .insert(eventRegistration)
      .values(registration)
      .onConflictDoUpdate({
        set: {
          status,
          updatedAt: new Date(),
        },
        target: [eventRegistration.eventId, eventRegistration.userId],
      });

    const [updatedRegistration] = await db
      .select()
      .from(eventRegistration)
      .where(
        and(
          eq(eventRegistration.eventId, eventId),
          eq(eventRegistration.userId, userId)
        )
      )
      .limit(1);

    await this.ctx.storage.put(
      "registrationCount",
      activeRegistrationCount + 1
    );
    runBackground(
      enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
        eventId,
        type: "event.registration.updated",
        userId,
      })
    );

    return { registration: updatedRegistration ?? registration };
  }

  async submitScore(input: SubmitScoreInput) {
    const db = createDb(this.env.DB);
    const [match] = await db
      .select()
      .from(eventMatch)
      .where(
        and(
          eq(eventMatch.id, input.matchId),
          eq(eventMatch.eventId, input.eventId)
        )
      )
      .limit(1);

    if (!match) {
      return { error: "Match not found" as const };
    }

    // A finished or cancelled match is closed: re-scoring it would overwrite a
    // result that may already have advanced. Organizers correct results with
    // the match PATCH endpoint instead.
    if (match.status === "completed" || match.status === "cancelled") {
      return { error: "Match is already closed" as const };
    }

    const [record] = await db
      .select()
      .from(event)
      .where(eq(event.id, input.eventId))
      .limit(1);
    if (!record) {
      return { error: "Event not found" as const };
    }
    const [organizationMembership] = record?.organizationId
      ? await db
          .select({ role: organizationMember.role })
          .from(organizationMember)
          .where(
            and(
              eq(organizationMember.organizationId, record.organizationId),
              eq(organizationMember.userId, input.submittedByUserId)
            )
          )
          .limit(1)
      : [];
    const isOrganizer =
      record?.organizerUserId === input.submittedByUserId ||
      Boolean(
        organizationMembership && organizationMembership.role !== "editor"
      );
    const isMatchPlayer =
      match.playerOneUserId === input.submittedByUserId ||
      match.playerTwoUserId === input.submittedByUserId;

    if (!isOrganizer && !isMatchPlayer) {
      return { error: "Not allowed to submit this score" as const };
    }

    if (!(match.playerOneUserId && match.playerTwoUserId)) {
      return { error: "Both players must be set before scoring" as const };
    }

    if (
      input.winnerUserId !== match.playerOneUserId &&
      input.winnerUserId !== match.playerTwoUserId
    ) {
      return { error: "Winner must be one of the match players" as const };
    }

    const submission = {
      eventId: input.eventId,
      id: createId(),
      matchId: input.matchId,
      note: input.note,
      playerOneScore: input.playerOneScore,
      playerTwoScore: input.playerTwoScore,
      submittedByUserId: input.submittedByUserId,
      winnerUserId: input.winnerUserId,
    };

    await db.insert(eventScoreSubmission).values(submission);

    if (isOrganizer) {
      await db
        .update(eventMatch)
        .set({
          playerOneScore: input.playerOneScore,
          playerTwoScore: input.playerTwoScore,
          status: "completed",
          updatedAt: new Date(),
          winnerUserId: input.winnerUserId,
        })
        .where(eq(eventMatch.id, input.matchId));
      await db
        .update(eventScoreSubmission)
        .set({ status: "confirmed" })
        .where(eq(eventScoreSubmission.id, submission.id));
      await advanceBracket(db, this.env, record);
      runBackground(
        enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
          eventId: input.eventId,
          matchId: input.matchId,
          type: "event.score.confirmed",
        })
      );

      return { status: "confirmed" as const, submission };
    }

    const existingSubmissions = await db
      .select()
      .from(eventScoreSubmission)
      .where(
        and(
          eq(eventScoreSubmission.matchId, input.matchId),
          eq(eventScoreSubmission.status, "pending")
        )
      )
      .orderBy(asc(eventScoreSubmission.createdAt));
    const matchingSubmission = existingSubmissions.find(
      (candidate) =>
        candidate.submittedByUserId !== input.submittedByUserId &&
        isMatchingSubmission(candidate, input)
    );

    if (matchingSubmission) {
      await db
        .update(eventScoreSubmission)
        .set({ status: "confirmed" })
        .where(eq(eventScoreSubmission.matchId, input.matchId));
      await db
        .update(eventMatch)
        .set({
          playerOneScore: input.playerOneScore,
          playerTwoScore: input.playerTwoScore,
          status: "completed",
          updatedAt: new Date(),
          winnerUserId: input.winnerUserId,
        })
        .where(eq(eventMatch.id, input.matchId));
      await advanceBracket(db, this.env, record);
      runBackground(
        enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
          eventId: input.eventId,
          matchId: input.matchId,
          type: "event.score.confirmed",
        })
      );

      return { status: "confirmed" as const, submission };
    }

    const hasOpponentSubmission = existingSubmissions.some(
      (candidate) => candidate.submittedByUserId !== input.submittedByUserId
    );
    if (hasOpponentSubmission) {
      await db
        .update(eventScoreSubmission)
        .set({ status: "disputed" })
        .where(eq(eventScoreSubmission.matchId, input.matchId));
      runBackground(
        enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
          eventId: input.eventId,
          matchId: input.matchId,
          type: "event.score.disputed",
        })
      );

      return { status: "disputed" as const, submission };
    }

    // Ask the other side to confirm, so a score sent from the court does
    // not sit unseen until the organizer checks the match list.
    runBackground(
      enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
        eventId: input.eventId,
        matchId: input.matchId,
        submissionId: submission.id,
        submittedByUserId: input.submittedByUserId,
        type: "event.score.submitted",
      })
    );

    return { status: "pending" as const, submission };
  }
}
