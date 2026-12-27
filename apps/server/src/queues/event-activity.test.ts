import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  eventScoreSubmission,
  notification,
  organization,
  organizationMember,
  userProfile,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import {
  createExecutionContext,
  createMessageBatch,
  getQueueResult,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { EventActivityMessage } from "../lib/event-activity";
import { LEAGUE_START_BLOCKED_TITLE } from "../lib/event-activity";
import {
  LEAGUE_EMAIL_SETTINGS_URL,
  LEAGUE_UNSUBSCRIBE_HEADERS,
} from "../lib/league-email";
import worker from "./event-activity";
import type { Env } from "./event-activity";

const db = () => createDb(env.DB);

interface CapturedEmail {
  from: unknown;
  headers?: Record<string, string>;
  html: string;
  subject: string;
  text: string;
  to: string[];
}

const makeEnv = () => {
  const sent: CapturedEmail[] = [];
  const email = {
    send: (message: CapturedEmail) => {
      sent.push(message);
      return Promise.resolve({ messageId: `mock-${sent.length}` });
    },
  };
  const workerEnv = {
    DB: env.DB,
    EMAIL: email,
  } as unknown as Env;
  return { sent, workerEnv };
};

const runQueue = async (messages: EventActivityMessage[], workerEnv: Env) => {
  const batch = createMessageBatch<EventActivityMessage>(
    "event-activity",
    messages.map((body, index) => ({
      attempts: 1,
      body,
      id: `msg-${index}`,
      timestamp: new Date(),
    }))
  );
  const ctx = createExecutionContext();
  await worker.queue(batch, workerEnv);
  return getQueueResult(batch, ctx);
};

let counter = 0;
const id = (prefix: string) => `${prefix}-${(counter += 1)}`;

const seedUser = async (args: { email?: string; name?: string } = {}) => {
  const userId = id("user");
  const email = args.email ?? `${userId}@example.com`;
  const name = args.name ?? `Player ${userId}`;
  await db().insert(user).values({ email, id: userId, name });
  return { email, id: userId, name };
};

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
      name: "Friday Flex",

      operationMode: "autonomous",
      roundsPerNight: 2,
      seasonWeeks: 4,
      sessionFormat: "social_rotate",
      timeZone: "America/Chicago",
      ...overrides,
    });
  return leagueId;
};

const seedMatchup = async (args: {
  dueAt: Date;
  leagueId: string;
  players: { side: "a" | "b"; slot: number; userId: string }[];
  status?: "completed" | "in_progress" | "scheduled" | "void";
}) => {
  const matchupId = id("matchup");
  const sessionId = id("session");
  counter += 1;
  const sessionNumber = counter;
  await db()
    .insert(leagueSession)
    .values({
      id: sessionId,
      leagueId: args.leagueId,
      scheduledAt: new Date("2026-06-14T12:00:00.000Z"),
      sessionFormat: "social_rotate",
      sessionNumber,
      status: "active",
      title: `Week ${sessionNumber}`,
      weekNumber: sessionNumber,
    });
  await db()
    .insert(leagueSessionMatchup)
    .values({
      dueAt: args.dueAt,
      id: matchupId,
      leagueId: args.leagueId,
      reminderStage: 1,
      roundNumber: 1,
      sessionId,
      status: args.status ?? "scheduled",
    });
  await db()
    .insert(leagueSessionMatchupPlayer)
    .values(
      args.players.map((player) => ({
        id: id("player"),
        matchupId,
        side: player.side,
        slot: player.slot,
        userId: player.userId,
      }))
    );
  return { matchupId, sessionId };
};

describe("rallycasts-event-activity league fan-out", () => {
  it("week ready notifies in-app and emails each player with unsubscribe headers and flat dark styling", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser({ name: "Alice Ace" });
    const bob = await seedUser({ name: "Bob Block" });
    const cara = await seedUser({ name: "Cara Cross" });
    const dan = await seedUser({ name: "Dan Drive" });
    const { matchupId, sessionId } = await seedMatchup({
      dueAt: new Date("2026-06-21T12:00:00.000Z"),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: alice.id },
        { side: "a", slot: 1, userId: bob.id },
        { side: "b", slot: 0, userId: cara.id },
        { side: "b", slot: 1, userId: dan.id },
      ],
    });
    const { sent, workerEnv } = makeEnv();
    const result = await runQueue(
      [
        {
          leagueId,
          matchupIds: [matchupId],
          sessionId,
          sessionNumber: 1,
          type: "league.week.ready",
          weekNumber: 1,
        },
      ],
      workerEnv
    );
    expect(result.outcome).toBe("ok");
    expect(result.explicitAcks).toEqual(["msg-0"]);
    expect(result.retryMessages).toEqual([]);

    const notifications = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(notifications).toHaveLength(4);
    for (const row of notifications) {
      expect(row).toMatchObject({
        entityType: "league",
        href: `/leagues/${leagueId}`,
        title: "Your week 1 match is ready",
        type: "league",
      });
    }
    const aliceNotification = notifications.find(
      (row) => row.userId === alice.id
    );
    expect(aliceNotification?.body).toBe(
      "Cara Cross & Dan Drive. Pick a time and play by Sun, Jun 21."
    );

    expect(sent).toHaveLength(4);
    for (const email of sent) {
      expect(email.from).toMatchObject({
        email: "noreply@mail.rallycasts.com",
      });
      expect(email.subject).toBe("Your week 1 match is ready");
      expect(email.text).toContain("Pick a time and play by Sun, Jun 21.");
      expect(email.text).toContain(
        `https://rallycasts.com/leagues/${leagueId}`
      );
      expect(email.html).toContain("#005c23");
      expect(email.html).not.toContain("gradient");
      expect(email.html).not.toContain("#bcdf21");
      expect(email.headers).toEqual({ ...LEAGUE_UNSUBSCRIBE_HEADERS });
      expect(email.headers?.["List-Unsubscribe"]).toBe(
        `<${LEAGUE_EMAIL_SETTINGS_URL}>`
      );
      expect(email.headers?.["List-Unsubscribe-Post"]).toBe(
        "List-Unsubscribe=One-Click"
      );
    }
  });

  it("week ready ignores matchups that were voided before delivery", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser();
    const bob = await seedUser();
    const { matchupId, sessionId } = await seedMatchup({
      dueAt: new Date("2026-06-21T12:00:00.000Z"),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: alice.id },
        { side: "b", slot: 0, userId: bob.id },
      ],
      status: "void",
    });
    const { sent, workerEnv } = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupIds: [matchupId],
          sessionId,
          sessionNumber: 1,
          type: "league.week.ready",
          weekNumber: 1,
        },
      ],
      workerEnv
    );
    expect(
      await db()
        .select()
        .from(notification)
        .where(eq(notification.entityId, leagueId))
    ).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("skips email when the player opted out or uses .demo/.invalid address", async () => {
    const leagueId = await seedLeague();
    const optedOut = await seedUser();
    await db().insert(userProfile).values({
      emailNotificationsEnabled: false,
      userId: optedOut.id,
    });
    const demo = await seedUser({ email: "guest@rallycasts.demo" });
    const invalid = await seedUser({ email: "walkin@example.invalid" });
    const emailOk = await seedUser();
    const { matchupId, sessionId } = await seedMatchup({
      dueAt: new Date("2026-06-21T12:00:00.000Z"),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: optedOut.id },
        { side: "a", slot: 1, userId: demo.id },
        { side: "b", slot: 0, userId: invalid.id },
        { side: "b", slot: 1, userId: emailOk.id },
      ],
    });
    const { sent, workerEnv } = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupIds: [matchupId],
          sessionId,
          sessionNumber: 1,
          type: "league.week.ready",
          weekNumber: 1,
        },
      ],
      workerEnv
    );
    const notifications = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(notifications).toHaveLength(4);
    expect(sent.map((email) => email.to)).toEqual([[emailOk.email]]);
  });

  it("emits a skipped-week in-app notice when there were not enough players", async () => {
    const leagueId = await seedLeague({ name: "Small Crew" });
    const p1 = await seedUser();
    const p2 = await seedUser();
    await db()
      .insert(leagueRosterMember)
      .values([
        {
          displayName: p1.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "free",
          userId: p1.id,
        },
        {
          displayName: p2.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "paid",
          userId: p2.id,
        },
      ]);
    const { sent, workerEnv } = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupIds: [],
          reason: "not_enough_players",
          sessionId: id("session"),
          sessionNumber: 2,
          type: "league.week.ready",
          weekNumber: 2,
        },
      ],
      workerEnv
    );
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "Not enough players this week",
      type: "league",
    });
    expect(sent).toEqual([]);
  });

  it("stage 2 reminders stay in-app only while stage 3 also emails", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser();
    const bob = await seedUser();
    const players = [
      { side: "a" as const, slot: 0, userId: alice.id },
      { side: "b" as const, slot: 0, userId: bob.id },
    ];
    const first = await seedMatchup({
      dueAt: new Date(Date.now() + 48 * 60 * 60 * 1000 + 30_000),
      leagueId,
      players,
    });
    const firstEnv = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupId: first.matchupId,
          stage: 2,
          type: "league.matchup.reminder",
        },
      ],
      firstEnv.workerEnv
    );
    const stage2 = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(stage2).toHaveLength(2);
    for (const row of stage2) {
      expect(row).toMatchObject({
        href: `/leagues/${leagueId}`,
        title: "Match due in 2 days",
        type: "league",
      });
      expect(row.body).toMatch(/^Play and post your score by .+\.$/u);
    }
    expect(firstEnv.sent).toEqual([]);

    const second = await seedMatchup({
      dueAt: new Date(Date.now() + 2 * 60 * 60 * 1000 + 30_000),
      leagueId,
      players,
    });
    const secondEnv = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupId: second.matchupId,
          stage: 3,
          type: "league.matchup.reminder",
        },
      ],
      secondEnv.workerEnv
    );
    const allNotifications = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    const stage3 = allNotifications.filter(
      (row) => row.title === "Last call for your match"
    );
    expect(stage3).toHaveLength(2);
    for (const row of stage3) {
      expect(row).toMatchObject({
        body: "Post a score in the next 2 hours or the match won't count.",
        title: "Last call for your match",
        type: "league",
      });
    }
    expect(secondEnv.sent).toHaveLength(2);
    for (const email of secondEnv.sent) {
      expect(email.subject).toBe("Last call for your match");
      expect(email.html).toContain("#005c23");
      expect(email.headers).toEqual({ ...LEAGUE_UNSUBSCRIBE_HEADERS });
    }
  });

  it("dedupes notifications when a week-ready message is redelivered", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser();
    const bob = await seedUser();
    const { matchupId, sessionId } = await seedMatchup({
      dueAt: new Date("2026-06-21T12:00:00.000Z"),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: alice.id },
        { side: "b", slot: 0, userId: bob.id },
      ],
    });
    const { sent, workerEnv } = makeEnv();
    const message: EventActivityMessage = {
      leagueId,
      matchupIds: [matchupId],
      sessionId,
      sessionNumber: 1,
      type: "league.week.ready",
      weekNumber: 1,
    };
    await runQueue([message], workerEnv);
    await runQueue([message], workerEnv);
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows).toHaveLength(2);
    expect(sent).toHaveLength(2);
  });

  it("reminder copy reflects the actual time remaining when delivered late", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser();
    const bob = await seedUser();
    const { matchupId } = await seedMatchup({
      dueAt: new Date(Date.now() + 5 * 60 * 60 * 1000),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: alice.id },
        { side: "b", slot: 0, userId: bob.id },
      ],
    });
    const { workerEnv } = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupId,
          stage: 2,
          type: "league.matchup.reminder",
        },
      ],
      workerEnv
    );
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.title).toBe("Match due in 5 hours");
    }
  });

  it("ignores reminder messages for completed/void matchups", async () => {
    const leagueId = await seedLeague();
    const alice = await seedUser();
    const bob = await seedUser();
    const { matchupId } = await seedMatchup({
      dueAt: new Date("2026-06-21T12:00:00.000Z"),
      leagueId,
      players: [
        { side: "a", slot: 0, userId: alice.id },
        { side: "b", slot: 0, userId: bob.id },
      ],
      status: "void",
    });
    const { sent, workerEnv } = makeEnv();
    await runQueue(
      [
        {
          leagueId,
          matchupId,
          stage: 3,
          type: "league.matchup.reminder",
        },
      ],
      workerEnv
    );
    expect(
      await db()
        .select()
        .from(notification)
        .where(eq(notification.entityId, leagueId))
    ).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("start blocked notifies owners and admins once, not editors, and dedupes", async () => {
    const owner = await seedUser();
    const admin = await seedUser();
    const editor = await seedUser();
    const orgId = id("org");
    await db()
      .insert(organization)
      .values({
        createdByUserId: owner.id,
        id: orgId,
        name: "River Club",
        slug: `river-${orgId}`,
      });
    await db()
      .insert(organizationMember)
      .values([
        { organizationId: orgId, role: "owner", userId: owner.id },
        { organizationId: orgId, role: "admin", userId: admin.id },
        { organizationId: orgId, role: "editor", userId: editor.id },
      ]);
    const leagueId = await seedLeague({
      name: "Scheduled Flex",
      organizationId: orgId,
    });
    const { workerEnv } = makeEnv();
    await runQueue([{ leagueId, type: "league.start.blocked" }], workerEnv);
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows.map((row) => row.userId).toSorted()).toEqual(
      [admin.id, owner.id].toSorted()
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        entityType: "league",
        href: `/leagues/${leagueId}`,
        title: LEAGUE_START_BLOCKED_TITLE,
        type: "league",
      });
      expect(row.body).toBe(
        "Scheduled Flex is ready to start but still needs at least 4 players. Share the join link to fill the roster."
      );
    }

    // A second delivery for the same league does not duplicate.
    await runQueue([{ leagueId, type: "league.start.blocked" }], workerEnv);
    const after = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(after).toHaveLength(2);
  });

  it("start blocked falls back to the host when the league has no organization", async () => {
    const host = await seedUser();
    const leagueId = await seedLeague({
      hostUserId: host.id,
      name: "No Org Flex",
      organizationId: null,
    });
    const { workerEnv } = makeEnv();
    await runQueue([{ leagueId, type: "league.start.blocked" }], workerEnv);
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: LEAGUE_START_BLOCKED_TITLE,
      userId: host.id,
    });
  });

  it("season completed dedupes on redelivery", async () => {
    const leagueId = await seedLeague({ name: "Spring Flex" });
    const active = await seedUser();
    await db()
      .insert(leagueRosterMember)
      .values({
        active: true,
        displayName: active.name,
        id: id("roster"),
        leagueId,
        paymentStatus: "free",
        userId: active.id,
      });
    const { workerEnv } = makeEnv();
    await runQueue([{ leagueId, type: "league.season.completed" }], workerEnv);
    await runQueue([{ leagueId, type: "league.season.completed" }], workerEnv);
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows).toHaveLength(1);
  });

  it("season completed notifies active free and paid roster members only", async () => {
    const leagueId = await seedLeague({ name: "Spring Flex" });
    const activeFree = await seedUser();
    const activePaid = await seedUser();
    const pending = await seedUser();
    const inactive = await seedUser();
    await db()
      .insert(leagueRosterMember)
      .values([
        {
          active: true,
          displayName: activeFree.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "free",
          userId: activeFree.id,
        },
        {
          active: true,
          displayName: activePaid.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "paid",
          userId: activePaid.id,
        },
        {
          active: true,
          displayName: pending.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "pending",
          userId: pending.id,
        },
        {
          active: false,
          displayName: inactive.name,
          id: id("roster"),
          leagueId,
          paymentStatus: "paid",
          userId: inactive.id,
        },
      ]);
    const { sent, workerEnv } = makeEnv();
    await runQueue([{ leagueId, type: "league.season.completed" }], workerEnv);
    const rows = await db()
      .select()
      .from(notification)
      .where(eq(notification.entityId, leagueId));
    expect(rows.map((row) => row.userId).toSorted()).toEqual(
      [activeFree.id, activePaid.id].toSorted()
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        href: `/leagues/${leagueId}`,
        title: "Season complete",
        type: "league",
      });
    }
    expect(sent).toEqual([]);
  });

  it("acks no-op messages for missing leagues", async () => {
    const { sent, workerEnv } = makeEnv();
    const result = await runQueue(
      [
        { leagueId: "missing", type: "league.start.blocked" },
        {
          leagueId: "missing",
          matchupId: "missing",
          stage: 2,
          type: "league.matchup.reminder",
        },
        {
          leagueId: "missing",
          matchupIds: [],
          sessionId: "missing",
          sessionNumber: 1,
          type: "league.week.ready",
          weekNumber: 1,
        },
        { leagueId: "missing", type: "league.season.completed" },
      ],
      workerEnv
    );
    expect(result.outcome).toBe("ok");
    expect(result.explicitAcks).toHaveLength(4);
    expect(sent).toEqual([]);
  });
});

const seedMatch = async () => {
  const organizer = await seedUser({ name: "Organizer" });
  const one = await seedUser({ name: "Ana" });
  const two = await seedUser({ name: "Ben" });
  const eventId = id("event");
  await db()
    .insert(event)
    .values({
      checkInMinutes: 45,
      eventType: "tournament",
      id: eventId,
      name: "Harbor Open",
      organizerUserId: organizer.id,
      startsAt: new Date(Date.now() + 60_000),
      status: "published",
    });
  await db()
    .insert(eventRegistration)
    .values(
      [one, two].map((player) => ({
        eventId,
        id: id("reg"),
        userId: player.id,
      }))
    );
  const matchId = id("match");
  await db().insert(eventMatch).values({
    courtLabel: "Court 4",
    eventId,
    id: matchId,
    playerOneUserId: one.id,
    playerTwoUserId: two.id,
    round: 2,
  });
  return { eventId, matchId, one, organizer, two };
};
const notesFor = (userId: string) =>
  db().select().from(notification).where(eq(notification.userId, userId));

describe("rallycasts-event-activity tournament play", () => {
  it("asks the opponent to confirm a reported score, once", async () => {
    const { eventId, matchId, one, organizer, two } = await seedMatch();
    const submissionId = id("sub");
    await db().insert(eventScoreSubmission).values({
      eventId,
      id: submissionId,
      matchId,
      playerOneScore: 11,
      playerTwoScore: 6,
      submittedByUserId: one.id,
      winnerUserId: one.id,
    });
    const message: EventActivityMessage = {
      eventId,
      matchId,
      submissionId,
      submittedByUserId: one.id,
      type: "event.score.submitted",
    };
    const { workerEnv } = makeEnv();
    await runQueue([message, message], workerEnv);
    const notes = await notesFor(two.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      body: "Ana reported you lost 6-11 in round 2. Confirm it or send the right score.",
      href: `/events/${eventId}`,
      title: "Confirm your score",
    });
    const seen1 = await notesFor(one.id);
    expect(seen1).toHaveLength(0);
    const seen2 = await notesFor(organizer.id);
    expect(seen2).toHaveLength(0);
  });

  it("tells both players and the organizer about a final or a dispute", async () => {
    const { eventId, matchId, one, organizer, two } = await seedMatch();
    await db()
      .update(eventMatch)
      .set({
        playerOneScore: 9,
        playerTwoScore: 11,
        status: "completed",
        winnerUserId: two.id,
      })
      .where(eq(eventMatch.id, matchId));
    const { workerEnv } = makeEnv();
    await runQueue(
      [{ eventId, matchId, type: "event.score.confirmed" }],
      workerEnv
    );
    const seen3 = await notesFor(two.id);
    expect(seen3[0]).toMatchObject({
      body: "You won 11-9 in round 2 of Harbor Open. Check Active Mode for what's next.",
      title: "Score confirmed",
    });
    const seen4 = await notesFor(one.id);
    expect(seen4[0]?.body).toMatch(/^Final 9-11/u);
    const seen5 = await notesFor(organizer.id);
    expect(seen5[0]).toMatchObject({
      body: "Round 2 on Court 4 is final 9-11.",
      href: `/events/${eventId}/matches`,
    });

    await runQueue(
      [{ eventId, matchId, type: "event.score.disputed" }],
      workerEnv
    );
    const seen6 = await notesFor(one.id);
    expect(seen6.map((row) => row.title).toSorted()).toEqual([
      "Score confirmed",
      "Scores don't match",
    ]);
  });

  it("sends the check-in reminder on time and drops it after a reschedule", async () => {
    const { eventId, one, two } = await seedMatch();
    await db()
      .update(eventRegistration)
      .set({ status: "checked_in" })
      .where(eq(eventRegistration.userId, two.id));
    const [record] = await db()
      .select()
      .from(event)
      .where(eq(event.id, eventId));
    const onTime = new Date(
      (record?.startsAt.getTime() ?? 0) - 45 * 60_000
    ).toISOString();
    const { workerEnv } = makeEnv();
    await runQueue(
      [
        {
          deliverAt: "2020-01-01T00:00:00.000Z",
          eventId,
          type: "event.reminder",
        },
        { deliverAt: onTime, eventId, type: "event.reminder" },
      ],
      workerEnv
    );
    const notes = await notesFor(one.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: "Check-in is open" });
    const checkedIn = await notesFor(two.id);
    expect(checkedIn).toHaveLength(0);
  });
});
