import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  notification,
  organization,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { LEAGUE_START_BLOCKED_TITLE } from "../lib/event-activity";
import { computeWeekWindowStart } from "../lib/league/autonomous";
import type { MaintenanceEnv } from "./maintenance";
import {
  MAX_RECONCILED_LEAGUES,
  reconcileAutonomousLeagues,
  runMaintenance,
} from "./maintenance";

const db = createDb(env.DB);
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const makeCoordinatorEnv = (
  onSync?: (leagueId: string) => Promise<void> | void
) => {
  const synced: string[] = [];
  const namespace = {
    getByName: (_leagueId: string) => ({
      sync: async (syncId: string) => {
        if (onSync) {
          await onSync(syncId);
        }
        synced.push(syncId);
        return { steps: [] };
      },
    }),
  };
  return {
    maintenanceEnv: {
      DB: env.DB,
      LEAGUE_COORDINATOR: namespace,
    } as unknown as MaintenanceEnv,
    synced,
  };
};

const seedAutonomousLeague = async (
  id: string,
  overrides: Partial<typeof league.$inferInsert> = {}
) => {
  const now = new Date();
  await db.insert(league).values({
    containerType: "league",
    format: "doubles_fixed",
    id,
    locationLabel: "Kanis Park",
    matchWindowDays: 7,
    matchupType: "doubles",
    maxUnits: 4,
    name: `League ${id}`,

    operationMode: "autonomous",
    roundsPerNight: 2,
    seasonWeeks: 4,
    sessionFormat: "social_rotate",
    status: "recruiting",
    timeZone: "America/Chicago",
    updatedAt: now,
    ...overrides,
  });
};

const insertUser = async (id: string, email: string) => {
  await db.insert(user).values({
    email,
    emailVerified: true,
    id,
    name: id,
  });
};

interface SeedEventInput {
  endsAt?: Date | null;
  id: string;
  matchStatus?: "completed" | "scheduled";
  organizerId: string;
  startsAt: Date;
  status: "cancelled" | "completed" | "draft" | "published";
}

const insertEvent = async (input: SeedEventInput) => {
  await db.insert(event).values({
    endsAt: input.endsAt ?? null,
    id: input.id,
    name: `Event ${input.id}`,
    organizerUserId: input.organizerId,
    startsAt: input.startsAt,
    status: input.status,
  });
  if (input.matchStatus) {
    await db.insert(eventMatch).values({
      eventId: input.id,
      id: `match-${input.id}`,
      round: 1,
      scheduledAt: input.startsAt,
      status: input.matchStatus,
    });
  }
};

const insertRegistration = async (eventId: string, userId: string) => {
  await db.insert(eventRegistration).values({
    eventId,
    id: `reg-${eventId}-${userId}`,
    userId,
  });
};

describe("runMaintenance", () => {
  it("archives stale published events by their match history", async () => {
    const organizerId = "organizer-1";
    await insertUser(organizerId, "organizer-1@example.com");
    const longAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);

    await insertEvent({
      endsAt: new Date(longAgo.getTime() + 2 * 60 * 60 * 1000),
      id: "stale-with-matches",
      matchStatus: "completed",
      organizerId,
      startsAt: longAgo,
      status: "published",
    });
    await insertEvent({
      id: "stale-without-matches",
      matchStatus: "scheduled",
      organizerId,
      startsAt: longAgo,
      status: "published",
    });
    await insertEvent({
      id: "fresh-upcoming",
      organizerId,
      startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      status: "published",
    });

    const result = await runMaintenance(db);

    expect(result.archivedAsCompleted).toBe(1);
    expect(result.archivedAsCancelled).toBe(1);

    const statuses = await db
      .select({ id: event.id, status: event.status })
      .from(event);
    const statusById = new Map(statuses.map((row) => [row.id, row.status]));
    expect(statusById.get("stale-with-matches")).toBe("completed");
    expect(statusById.get("stale-without-matches")).toBe("cancelled");
    expect(statusById.get("fresh-upcoming")).toBe("published");
  });

  it("leaves recently started events alone", async () => {
    const organizerId = "organizer-2";
    await insertUser(organizerId, "organizer-2@example.com");
    await insertEvent({
      id: "just-started",
      organizerId,
      startsAt: new Date(Date.now() - 1 * 60 * 60 * 1000),
      status: "published",
    });

    await runMaintenance(db);

    const [record] = await db
      .select({ status: event.status })
      .from(event)
      .where(eq(event.id, "just-started"));
    expect(record?.status).toBe("published");
  });

  it("purges demo data once the host event is no longer published", async () => {
    const organizerId = "organizer-3";
    await insertUser(organizerId, "organizer-3@example.com");
    await insertUser("demo-vance_pickle", "vance_pickle@rallycasts.demo");
    await insertUser("demo-sarah_smash", "sarah_smash@rallycasts.demo");
    await insertUser("demo-elena_drive", "elena_drive@rallycasts.demo");

    // Cancelled event with demo rows: everything demo gets purged.
    await insertEvent({
      id: "cancelled-test",
      organizerId,
      startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      status: "cancelled",
    });
    await insertRegistration("cancelled-test", "demo-vance_pickle");
    await db.insert(eventMatch).values({
      eventId: "cancelled-test",
      id: "match-cancelled-demo",
      playerOneUserId: "demo-vance_pickle",
      playerTwoUserId: "demo-sarah_smash",
      round: 1,
      status: "completed",
      winnerUserId: "demo-sarah_smash",
    });

    // Published event with demo rows: untouched until it is archived.
    await insertEvent({
      id: "live-test",
      organizerId,
      startsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      status: "published",
    });
    await insertRegistration("live-test", "demo-elena_drive");

    const result = await runMaintenance(db);

    expect(result.deletedDemoMatches).toBe(1);
    expect(result.deletedDemoRegistrations).toBe(1);
    // vance and smash lost their last references; elena is still registered
    // on a published event, so her account stays.
    expect(result.deletedDemoUsers).toBe(2);

    const allUsers = await db.select({ id: user.id }).from(user);
    const userIds = allUsers.map((row) => row.id);
    expect(userIds).not.toContain("demo-vance_pickle");
    expect(userIds).not.toContain("demo-sarah_smash");
    expect(userIds).toContain("demo-elena_drive");

    const liveRegistrations = await db
      .select({ id: eventRegistration.id })
      .from(eventRegistration)
      .where(eq(eventRegistration.eventId, "live-test"));
    expect(liveRegistrations).toHaveLength(1);
  });

  it("keeps the demo identity that shares the organizer's account shape", async () => {
    // The seed-demo fallback creates a "demo-cgstewart" user with a real
    // email domain; the purge targets @rallycasts.demo accounts only.
    await insertUser("demo-cgstewart", "cgstewart@rallycasts.com");
    await insertUser("organizer-4", "organizer-4@example.com");
    await insertEvent({
      id: "cancelled-legacy",
      organizerId: "organizer-4",
      startsAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
      status: "cancelled",
    });
    await insertRegistration("cancelled-legacy", "demo-cgstewart");

    const result = await runMaintenance(db);

    expect(result.deletedDemoRegistrations).toBe(1);
    expect(result.deletedDemoUsers).toBe(0);
    const allUsers = await db.select({ id: user.id }).from(user);
    const userIds = allUsers.map((row) => row.id);
    expect(userIds).toContain("demo-cgstewart");
  });

  it("purges demo rows across every terminal event in a single run", async () => {
    // Regression guard: the purge must not be a capped window over a
    // non-shrinking candidate set — demo data on ANY terminal event is
    // reached on the first run.
    const organizerId = "organizer-5";
    await insertUser(organizerId, "organizer-5@example.com");
    const batch = [0, 1, 2, 3, 4];
    await db.insert(user).values(
      batch.map((index) => ({
        email: `batch_${index}@rallycasts.demo`,
        emailVerified: true,
        id: `demo-batch_${index}`,
        name: `demo-batch_${index}`,
      }))
    );
    await db.insert(event).values(
      batch.map((index) => ({
        id: `cancelled-batch-${index}`,
        name: `Event cancelled-batch-${index}`,
        organizerUserId: organizerId,
        startsAt: new Date(Date.now() - (index + 1) * 24 * 60 * 60 * 1000),
        status: "cancelled" as const,
      }))
    );
    await db.insert(eventRegistration).values(
      batch.map((index) => ({
        eventId: `cancelled-batch-${index}`,
        id: `reg-batch-${index}`,
        userId: `demo-batch_${index}`,
      }))
    );

    const result = await runMaintenance(db);

    expect(result.deletedDemoRegistrations).toBe(5);
    expect(result.deletedDemoUsers).toBe(5);
    const remaining = await db
      .select({ id: eventRegistration.id })
      .from(eventRegistration);
    expect(remaining).toHaveLength(0);
  });
});

describe("reconcileAutonomousLeagues", () => {
  it("pings only overdue autonomous leagues and isolates sync failures", async () => {
    const now = Date.now();
    const past = new Date(now - DAY);
    const future = new Date(now + 5 * DAY);

    await seedAutonomousLeague("overdue-scheduled", {
      seasonStartAt: past,
      startTrigger: "scheduled",
    });
    await seedAutonomousLeague("overdue-on-full", {
      maxUnits: 2,
      startTrigger: "on_full",
    });
    await insertUser("u1", "u1@example.com");
    await insertUser("u2", "u2@example.com");
    await insertUser("u3", "u3@example.com");
    await insertUser("u4", "u4@example.com");
    await insertUser("payer", "payer@example.com");
    for (const [index, userId] of ["u1", "u2"].entries()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await db.insert(leagueRosterMember).values({
        displayName: userId,
        id: `roster-full-${index}`,
        leagueId: "overdue-on-full",
        paymentStatus: index === 0 ? "free" : "paid",
        userId,
      });
    }
    for (const [index, userId] of ["u1", "u2", "u3", "u4"].entries()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await db.insert(leagueRosterMember).values({
        displayName: userId,
        id: `roster-scheduled-${index}`,
        leagueId: "overdue-scheduled",
        paymentStatus: "free",
        userId,
      });
    }
    await seedAutonomousLeague("pending-hold", {
      entryFeeCents: 2500,
      seasonStartAt: future,
      startTrigger: "scheduled",
    });
    await db.insert(organization).values({
      createdByUserId: "payer",
      id: "org-hold",
      name: "Hold Club",
      slug: "hold-club",
    });
    await db.insert(leagueRosterMember).values({
      displayName: "payer",
      id: "roster-payer",
      leagueId: "pending-hold",
      paymentStatus: "pending",
      userId: "payer",
    });
    await db.insert(leaguePayment).values({
      amountCents: 2500,
      createdAt: new Date(now - 40 * MINUTE),
      expiresAt: null,
      id: "payment-hold",
      leagueId: "pending-hold",
      organizationId: "org-hold",
      rosterMemberId: "roster-payer",
      status: "pending",
      userId: "payer",
    });
    await seedAutonomousLeague("overdue-matchup", {
      currentWeek: 1,
      seasonStartAt: past,
      startedAt: past,
      status: "active",
    });
    await db.insert(leagueSession).values({
      id: "session-overdue",
      leagueId: "overdue-matchup",
      scheduledAt: past,
      sessionFormat: "social_rotate",
      sessionNumber: 1,
      status: "active",
      weekNumber: 1,
    });
    await db.insert(leagueSessionMatchup).values({
      dueAt: new Date(now - 10 * MINUTE),
      id: "matchup-overdue",
      leagueId: "overdue-matchup",
      roundNumber: 1,
      sessionId: "session-overdue",
      status: "scheduled",
    });
    await seedAutonomousLeague("overdue-session", {
      currentWeek: 1,
      seasonStartAt: past,
      startedAt: past,
      status: "active",
    });
    await db.insert(leagueSession).values({
      id: "session-empty-overdue",
      leagueId: "overdue-session",
      scheduledAt: new Date(now - 8 * DAY),
      sessionFormat: "social_rotate",
      sessionNumber: 1,
      status: "active",
      weekNumber: 1,
    });
    await seedAutonomousLeague("overdue-next-week", {
      currentWeek: 1,
      seasonStartAt: past,
      startedAt: new Date(now - 8 * DAY),
      status: "active",
    });
    await seedAutonomousLeague("ready-complete", {
      currentWeek: 4,
      seasonStartAt: past,
      seasonWeeks: 4,
      startedAt: past,
      status: "active",
    });
    await db.insert(leagueSession).values({
      id: "session-final",
      leagueId: "ready-complete",
      scheduledAt: past,
      sessionFormat: "social_rotate",
      sessionNumber: 4,
      status: "completed",
      weekNumber: 4,
    });
    await seedAutonomousLeague("healthy-active", {
      currentWeek: 1,
      seasonStartAt: past,
      startedAt: new Date(now - MINUTE),
      status: "active",
    });
    await seedAutonomousLeague("staffed-overdue", {
      operationMode: "staffed",
      seasonStartAt: past,
      startTrigger: "scheduled",
    });
    await seedAutonomousLeague("completed-overdue", {
      seasonStartAt: past,
      startTrigger: "scheduled",
      status: "completed",
    });
    await seedAutonomousLeague("cancelled-overdue", {
      seasonStartAt: past,
      startTrigger: "scheduled",
      status: "cancelled",
    });

    const { maintenanceEnv, synced } = makeCoordinatorEnv((syncId) => {
      if (syncId === "overdue-on-full") {
        throw new Error("coordinator unavailable");
      }
    });
    const syncedIds = await reconcileAutonomousLeagues(db, maintenanceEnv, now);
    expect(syncedIds).toBe(6);
    expect(synced.toSorted()).toEqual(
      [
        "overdue-matchup",
        "overdue-next-week",
        "overdue-scheduled",
        "overdue-session",
        "pending-hold",
        "ready-complete",
      ].toSorted()
    );

    // Missing namespace binding is a quiet no-op.
    expect(await reconcileAutonomousLeagues(db, { DB: env.DB }, now)).toBe(0);
  });

  it("flags resolved active sessions and un-notified blocked starts once", async () => {
    const now = Date.now();
    const past = new Date(now - DAY);
    await insertUser("blocked-admin", "blocked-admin@example.com");
    await seedAutonomousLeague("resolved-session", {
      currentWeek: 1,
      seasonStartAt: past,
      startedAt: past,
      status: "active",
    });
    await db.insert(leagueSession).values({
      id: "session-resolved",
      leagueId: "resolved-session",
      scheduledAt: past,
      sessionFormat: "social_rotate",
      sessionNumber: 1,
      status: "active",
      weekNumber: 1,
    });
    await db.insert(leagueSessionMatchup).values({
      dueAt: new Date(now + 2 * DAY),
      id: "matchup-resolved",
      leagueId: "resolved-session",
      roundNumber: 1,
      sessionId: "session-resolved",
      status: "completed",
    });
    await seedAutonomousLeague("blocked-start-below-minimum", {
      hostUserId: "blocked-admin",
      seasonStartAt: past,
      startTrigger: "scheduled",
    });
    await seedAutonomousLeague("blocked-start-no-recipient", {
      organizationId: null,
      seasonStartAt: past,
      startTrigger: "scheduled",
    });

    const { maintenanceEnv, synced } = makeCoordinatorEnv();
    expect(await reconcileAutonomousLeagues(db, maintenanceEnv, now)).toBe(2);
    expect(synced.toSorted()).toEqual([
      "blocked-start-below-minimum",
      "resolved-session",
    ]);

    await db.insert(notification).values({
      entityId: "blocked-start-below-minimum",
      entityType: "league",
      href: "/leagues/blocked-start-below-minimum",
      id: "blocked-start-notification",
      title: LEAGUE_START_BLOCKED_TITLE,
      type: "league",
      userId: "blocked-admin",
    });
    synced.length = 0;
    expect(await reconcileAutonomousLeagues(db, maintenanceEnv, now)).toBe(1);
    expect(synced).toEqual(["resolved-session"]);
  });

  it("reconciles unarmed reminder deadlines and ignores stale completed-session matchups", async () => {
    const now = Date.now();
    await seedAutonomousLeague("due-soon", {
      currentWeek: 1,
      startedAt: new Date(now),
      status: "active",
    });
    await seedAutonomousLeague("stale-completed-session", {
      currentWeek: 1,
      startedAt: new Date(now),
      status: "active",
    });
    await db.insert(leagueSession).values([
      {
        id: "session-due-soon",
        leagueId: "due-soon",
        scheduledAt: new Date(now),
        sessionFormat: "social_rotate",
        sessionNumber: 1,
        status: "active",
        weekNumber: 1,
      },
      {
        id: "session-stale",
        leagueId: "stale-completed-session",
        scheduledAt: new Date(now - 8 * DAY),
        sessionFormat: "social_rotate",
        sessionNumber: 1,
        status: "completed",
        weekNumber: 1,
      },
    ]);
    await db.insert(leagueSessionMatchup).values([
      {
        dueAt: new Date(now + 24 * MINUTE * 60),
        id: "matchup-due-soon",
        leagueId: "due-soon",
        reminderStage: 1,
        roundNumber: 1,
        sessionId: "session-due-soon",
        status: "scheduled",
      },
      {
        dueAt: new Date(now - DAY),
        id: "matchup-stale",
        leagueId: "stale-completed-session",
        reminderStage: 2,
        roundNumber: 1,
        sessionId: "session-stale",
        status: "scheduled",
      },
    ]);

    const { maintenanceEnv, synced } = makeCoordinatorEnv();
    expect(await reconcileAutonomousLeagues(db, maintenanceEnv, now)).toBe(1);
    expect(synced).toEqual(["due-soon"]);
  });

  it("uses the DST-aware snapped week start instead of linear window math", async () => {
    const startedAt = new Date("2026-01-07T12:00:00.000Z");
    const dayOfWeek = 5;
    const startTime = "18:00";
    const timeZone = "America/Chicago";
    const snapInput = {
      dayOfWeek,
      id: "snapped-week",
      matchWindowDays: 7,
      startTime,
      startedAt: startedAt.getTime(),
      timeZone,
    };
    const weekTwoStart = computeWeekWindowStart(snapInput, 2);
    expect(weekTwoStart).not.toBeNull();
    const earlyNow = new Date(weekTwoStart ?? 0).getTime() - MINUTE;
    await seedAutonomousLeague("snapped-week", {
      currentWeek: 1,
      dayOfWeek,
      seasonStartAt: startedAt,
      startTime,
      startedAt,
      status: "active",
      timeZone,
    });

    const { maintenanceEnv, synced } = makeCoordinatorEnv();
    expect(await reconcileAutonomousLeagues(db, maintenanceEnv, earlyNow)).toBe(
      0
    );
    expect(synced).toEqual([]);
    expect(
      await reconcileAutonomousLeagues(db, maintenanceEnv, weekTwoStart ?? 0)
    ).toBe(1);
    expect(synced).toEqual(["snapped-week"]);
  });

  it("caps each run at 50 leagues and reports the count from runMaintenance", async () => {
    const now = Date.now();
    const ids = Array.from(
      { length: MAX_RECONCILED_LEAGUES + 5 },
      (_, index) => `bulk-overdue-${index}`
    );
    for (let index = 0; index < ids.length; index += 2) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 binds deterministic
      await db.insert(league).values(
        ids.slice(index, index + 2).map((id) => ({
          containerType: "league" as const,
          currentWeek: 1,
          format: "doubles_fixed",
          id,
          locationLabel: "Kanis Park",
          matchWindowDays: 7,
          matchupType: "doubles" as const,
          maxUnits: 4,
          name: `League ${id}`,
          operationMode: "autonomous" as const,
          roundsPerNight: 2,
          seasonStartAt: new Date(now - DAY),
          seasonWeeks: 4,
          sessionFormat: "social_rotate" as const,
          startTrigger: "on_full" as const,
          startedAt: new Date(now - 8 * DAY),
          status: "active" as const,
          timeZone: "America/Chicago",
          updatedAt: new Date(),
        }))
      );
    }

    const { maintenanceEnv, synced } = makeCoordinatorEnv();
    expect(await reconcileAutonomousLeagues(db, maintenanceEnv, now)).toBe(
      MAX_RECONCILED_LEAGUES
    );
    expect(synced).toHaveLength(MAX_RECONCILED_LEAGUES);

    const result = await runMaintenance(db, maintenanceEnv);
    expect(result.reconciledAutonomousLeagues).toBe(MAX_RECONCILED_LEAGUES);
  });
});
