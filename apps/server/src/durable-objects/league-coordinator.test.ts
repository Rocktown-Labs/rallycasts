import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import { organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { CHECKOUT_HOLD_GRACE_MS } from "../lib/league/autonomous";
import { LEAGUE_COORDINATOR_RETRY_DELAYS_MS } from "./league-coordinator";

const db = () => createDb(env.DB);
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

let counter = 0;
const id = (prefix: string) => `${prefix}-${(counter += 1)}`;

const seedLeague = async (
  overrides: Partial<typeof league.$inferInsert> = {}
) => {
  const leagueId = overrides.id ?? id("league");
  await db()
    .insert(league)
    .values({
      containerType: "league",
      format: "doubles_fixed",
      id: leagueId,
      locationLabel: "Kanis Park",
      matchupType: "doubles",
      maxUnits: 4,
      name: "Coordinator Flex",

      operationMode: "autonomous",
      roundsPerNight: 2,
      seasonWeeks: 4,
      sessionFormat: "social_rotate",
      timeZone: "America/Chicago",
      ...overrides,
    });
  return leagueId;
};

const seedUser = async () => {
  const userId = id("user");
  await db()
    .insert(user)
    .values({
      email: `${userId}@example.com`,
      id: userId,
      name: userId,
    });
  return userId;
};

const readDoState = (stub: DurableObjectStub) =>
  runInDurableObject(stub, async (_instance, state) => ({
    alarm: await state.storage.getAlarm(),
    leagueId: await state.storage.get<string>("leagueId"),
    retryCount: await state.storage.get<number>("retryCount"),
  }));

describe("LeagueCoordinator Durable Object", () => {
  it("persists leagueId first and arms an exact alarm for a scheduled start", async () => {
    const seasonStartAt = Date.now() + 2 * DAY;
    const leagueId = await seedLeague({
      seasonStartAt: new Date(seasonStartAt),
      startTrigger: "scheduled",
      status: "recruiting",
    });
    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    const result = await stub.sync(leagueId);
    expect(result.steps).toEqual([]);
    expect(result.nextAlarmAt).toBe(seasonStartAt);

    const doState = await readDoState(stub);
    expect(doState).toEqual({
      alarm: result.nextAlarmAt,
      leagueId,
      retryCount: undefined,
    });
  });

  it("deletes the alarm for terminal and staffed leagues", async () => {
    const completedId = await seedLeague({ status: "completed" });
    const completedStub = env.LEAGUE_COORDINATOR.getByName(completedId);
    const completed = await completedStub.sync(completedId);
    expect(completed.nextAlarmAt).toBeNull();
    const completedState = await readDoState(completedStub);
    expect(completedState.alarm).toBeNull();

    const staffedId = await seedLeague({
      operationMode: "staffed",
      status: "recruiting",
    });
    const staffedStub = env.LEAGUE_COORDINATOR.getByName(staffedId);
    const staffed = await staffedStub.sync(staffedId);
    expect(staffed.nextAlarmAt).toBeNull();
    const staffedState = await readDoState(staffedStub);
    expect(staffedState.alarm).toBeNull();
  });

  it("runs the engine and reminder CAS on sync, arms the next threshold, and re-arms on alarm", async () => {
    const owner = await seedUser();
    const orgId = id("org");
    await db()
      .insert(organization)
      .values({
        createdByUserId: owner,
        id: orgId,
        name: "Northside Pickle",
        slug: `north-${orgId}`,
      });
    const leagueId = await seedLeague({
      currentWeek: 1,
      maxUnits: 4,
      organizationId: orgId,
      seasonStartAt: new Date(Date.now() - DAY),
      seasonWeeks: 4,
      startTrigger: "scheduled",
      startedAt: new Date(Date.now() - DAY),
      status: "active",
    });
    const players = await Promise.all([
      seedUser(),
      seedUser(),
      seedUser(),
      seedUser(),
    ]);
    for (const userId of players) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await db()
        .insert(leagueRosterMember)
        .values({
          displayName: userId,
          id: id("roster"),
          leagueId,
          paymentStatus: "free",
          userId,
        });
    }
    const sessionId = id("session");
    await db()
      .insert(leagueSession)
      .values({
        endedAt: null,
        id: sessionId,
        leagueId,
        scheduledAt: new Date(Date.now() - DAY),
        sessionFormat: "social_rotate",
        sessionNumber: 1,
        startedAt: new Date(Date.now() - DAY),
        status: "active",
        title: "Week 1",
        weekNumber: 1,
      });
    const dueAt = Date.now() + 5 * 60 * MINUTE;
    const matchupId = id("matchup");
    await db()
      .insert(leagueSessionMatchup)
      .values({
        dueAt: new Date(dueAt),
        id: matchupId,
        leagueId,
        reminderStage: 1,
        roundNumber: 1,
        sessionId,
        status: "scheduled",
      });
    await db()
      .insert(leagueSessionMatchupPlayer)
      .values(
        players.map((userId, index) => ({
          id: id("player"),
          matchupId,
          side: index < 2 ? ("a" as const) : ("b" as const),
          slot: index % 2,
          userId,
        }))
      );

    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    const result = await stub.sync(leagueId);
    // Stage 2 reminder CAS happened (due inside 48h) and queued fan-out.
    expect(result.reminders).toBe(1);
    expect(result.enqueued).toBeGreaterThanOrEqual(1);
    expect(result.steps).toEqual([]);
    expect(result.nextAlarmAt).toBe(dueAt - 2 * 60 * MINUTE);

    const [updated] = await db()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchupId));
    expect(updated?.reminderStage).toBe(2);

    const armed = await readDoState(stub);
    expect(armed).toEqual({
      alarm: dueAt - 2 * 60 * MINUTE,
      leagueId,
      retryCount: undefined,
    });

    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);
    const rearmed = await readDoState(stub);
    expect(rearmed.alarm).toBe(dueAt - 2 * 60 * MINUTE);
    expect(rearmed.retryCount).toBeUndefined();
  });

  it("arms a short follow-up alarm when catch-up truncates at the step cap", async () => {
    const startedAt = new Date(Date.now() - 30 * DAY);
    const leagueId = await seedLeague({
      currentWeek: 0,
      matchWindowDays: 7,
      maxUnits: 4,
      seasonWeeks: 6,
      startedAt,
      status: "active",
    });
    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    const before = Date.now();
    const result = await stub.sync(leagueId);
    const after = Date.now();
    expect(result.steps).toHaveLength(3);
    expect(result.nextAlarmAt).not.toBeNull();
    expect(result.nextAlarmAt as number).toBeGreaterThanOrEqual(before + 1000);
    expect(result.nextAlarmAt as number).toBeLessThanOrEqual(after + 1000);
    const state = await readDoState(stub);
    expect(state.alarm).toBe(result.nextAlarmAt);
  });

  it("expires stale checkout holds on sync and recomputes currentUnits", async () => {
    const owner = await seedUser();
    const orgId = id("org");
    await db()
      .insert(organization)
      .values({
        createdByUserId: owner,
        id: orgId,
        name: "Hold Club",
        slug: `hold-${orgId}`,
      });
    const leagueId = await seedLeague({
      currentUnits: 1,
      entryFeeCents: 2500,
      maxUnits: 4,
      organizationId: orgId,
      status: "recruiting",
    });
    const heldUser = await seedUser();
    const rosterId = id("roster");
    await db().insert(leagueRosterMember).values({
      displayName: heldUser,
      id: rosterId,
      leagueId,
      paymentStatus: "pending",
      userId: heldUser,
    });
    const { leaguePayment } = await import("@rallycaststv/db/schema/leagues");
    const paymentId = id("payment");
    await db()
      .insert(leaguePayment)
      .values({
        amountCents: 2500,
        createdAt: new Date(Date.now() - CHECKOUT_HOLD_GRACE_MS - MINUTE),
        expiresAt: new Date(Date.now() + 20 * MINUTE),
        id: paymentId,
        leagueId,
        organizationId: orgId,
        rosterMemberId: rosterId,
        status: "pending",
        userId: heldUser,
      });

    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    const result = await stub.sync(leagueId);
    expect(result.expiredHolds).toBe(1);
    // No eligible badges remain, so there is no future deadline to arm.
    expect(result.nextAlarmAt).toBeNull();
    const expiredState = await readDoState(stub);
    expect(expiredState.alarm).toBeNull();

    const [payment] = await db()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, paymentId));
    expect(payment?.status).toBe("expired");
    const [rosterRow] = await db()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, rosterId));
    expect(rosterRow?.active).toBe(false);
    const [leagueRow] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(leagueRow?.currentUnits).toBe(0);
  });

  it("caps transient failures with +5m, +15m, +60m retry alarms and resets on success", async () => {
    // Seed a healthy league first to prove a successful pass clears retry
    // state, then break the schema to force transient failures.
    const successId = await seedLeague({ status: "completed" });
    const successStub = env.LEAGUE_COORDINATOR.getByName(successId);
    await successStub.sync(successId);
    const successState = await readDoState(successStub);
    expect(successState.retryCount).toBeUndefined();

    const leagueId = "retry-league";
    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    await env.DB.prepare("DROP TABLE league").run();

    const expectedDelays = LEAGUE_COORDINATOR_RETRY_DELAYS_MS;
    expect(expectedDelays).toEqual([5 * MINUTE, 15 * MINUTE, 60 * MINUTE]);

    for (let attempt = 1; attempt <= expectedDelays.length + 1; attempt += 1) {
      const before = Date.now();
      // oxlint-disable-next-line eslint/no-await-in-loop -- retry attempts must run in order
      const threw = await runInDurableObject(stub, async (instance) => {
        try {
          await instance.sync(leagueId);
          return false;
        } catch {
          return true;
        }
      });
      expect(threw).toBe(true);
      const after = Date.now();
      // oxlint-disable-next-line eslint/no-await-in-loop -- retry attempts must run in order
      const state = await readDoState(stub);
      const expectedDelay =
        expectedDelays[Math.min(attempt, expectedDelays.length) - 1];
      expect(state.retryCount).toBe(Math.min(attempt, expectedDelays.length));
      expect(state.alarm).not.toBeNull();
      expect(state.alarm as number).toBeGreaterThanOrEqual(
        before + (expectedDelay as number)
      );
      expect(state.alarm as number).toBeLessThanOrEqual(
        after + (expectedDelay as number)
      );
    }
  });

  it("alarm() swallows transient failure and schedules the capped retry without throwing", async () => {
    const leagueId = "alarm-error-league";
    const stub = env.LEAGUE_COORDINATOR.getByName(leagueId);
    // Prime storage as if a previous sync had registered the league.
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("leagueId", leagueId);
    });
    await env.DB.prepare("DROP TABLE league").run();

    const before = Date.now();
    await runInDurableObject(stub, async (instance) => {
      await instance.alarm();
    });
    const after = Date.now();
    const state = await readDoState(stub);
    expect(state.leagueId).toBe(leagueId);
    expect(state.retryCount).toBe(1);
    expect(state.alarm as number).toBeGreaterThanOrEqual(before + 5 * MINUTE);
    expect(state.alarm as number).toBeLessThanOrEqual(after + 5 * MINUTE);
  });
});
