import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import { notification, organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueLadderStepHistory,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { EventActivityMessage } from "../event-activity";
import { LEAGUE_START_BLOCKED_TITLE } from "../event-activity";
import {
  advanceAutonomousLeague,
  CHECKOUT_HOLD_GRACE_MS,
  completeAutonomousSession,
  computeNextLeagueAlarmAt,
  computeWeekWindowStart,
  expireLeagueCheckoutHoldsForLeague,
  loadAutonomousLeagueState,
  MAX_AUTONOMOUS_STEPS,
  planAutonomousStep,
  processAutonomousLeagueReminders,
  REMINDER_CANDIDATE_LIMIT,
  REMINDER_DUE_SOON_MS,
  REMINDER_OVERDUE_MS,
  shouldNotifyStartBlocked,
} from "./autonomous";
import type { AutonomousLeagueState } from "./autonomous";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);

const db = () => createDb(env.DB);

const makeState = (
  overrides: Partial<AutonomousLeagueState> = {}
): AutonomousLeagueState => ({
  bestOf: 1,
  currentWeek: 0,
  dayOfWeek: null,
  eligibleRosterCount: 0,
  id: "league-1",
  ladderStepFloor: 10,
  matchWindowDays: 7,
  matchupType: "doubles",
  matchups: [],
  maxUnits: 4,
  operationMode: "autonomous",
  pendingPayments: [],
  pointTarget: 11,
  poolSize: 4,
  roundsPerNight: 1,
  seasonStartAt: null,
  seasonWeeks: 2,
  sessionFormat: "social_rotate",
  sessions: [],
  startTime: null,
  startTrigger: "on_full",
  startedAt: null,
  status: "recruiting",
  timeZone: "America/Chicago",
  winBy: 2,
  ...overrides,
});

const makeQueue = () => {
  const messages: EventActivityMessage[] = [];
  const queue = {
    send: (message: EventActivityMessage) => {
      messages.push(message);
      return Promise.resolve();
    },
  } as unknown as Queue<EventActivityMessage>;
  return { messages, queue };
};

let seedCounter = 0;
const nextId = (prefix: string) => `${prefix}-${(seedCounter += 1)}`;

const seedUser = async (id = nextId("user")) => {
  await db()
    .insert(user)
    .values({ email: `${id}@example.com`, id, name: id });
  return id;
};

const seedOrg = async (userId: string, id = nextId("org")) => {
  await db()
    .insert(organization)
    .values({
      createdByUserId: userId,
      id,
      name: `Org ${id}`,
      slug: `slug-${id}`,
    });
  return id;
};

const seedLeague = async (
  overrides: Partial<typeof league.$inferInsert> = {}
) => {
  const id = overrides.id ?? nextId("league");
  await db()
    .insert(league)
    .values({
      containerType: "league",
      format: "doubles_fixed",
      id,
      locationLabel: "Kanis Park",
      matchupType: "doubles",
      maxUnits: 4,
      name: `League ${id}`,

      operationMode: "autonomous",
      roundsPerNight: 1,
      seasonWeeks: 2,
      sessionFormat: "social_rotate",
      timeZone: "America/Chicago",
      ...overrides,
    });
  return id;
};

const seedRoster = async (args: {
  active?: boolean;
  displayName?: string;
  id?: string;
  leagueId: string;
  paymentStatus: "free" | "paid" | "pending";
  userId?: string;
}) => {
  const userId = args.userId ?? (await seedUser());
  const id = args.id ?? nextId("roster");
  await db()
    .insert(leagueRosterMember)
    .values({
      active: args.active ?? true,
      displayName: args.displayName ?? userId,
      id,
      leagueId: args.leagueId,
      paymentStatus: args.paymentStatus,
      userId,
    });
  return { id, userId };
};

const seedSession = async (args: {
  id?: string;
  leagueId: string;
  scheduledAt: Date;
  sessionNumber: number;
  status: "active" | "cancelled" | "check_in" | "completed" | "scheduled";
}) => {
  const id = args.id ?? nextId("session");
  await db()
    .insert(leagueSession)
    .values({
      id,
      leagueId: args.leagueId,
      scheduledAt: args.scheduledAt,
      sessionFormat: "social_rotate",
      sessionNumber: args.sessionNumber,
      status: args.status,
      title: `Week ${args.sessionNumber}`,
      weekNumber: args.sessionNumber,
    });
  return id;
};

const seedMatchup = async (args: {
  dueAt: Date | null;
  id?: string;
  leagueId: string;
  reminderStage?: number;
  roundNumber?: number;
  sessionId: string;
  sideAPlayers?: string[];
  sideBPlayers?: string[];
  sideAScore?: number | null;
  sideBScore?: number | null;
  status?: "completed" | "disputed" | "in_progress" | "scheduled" | "void";
  winnerSide?: "a" | "b" | null;
}) => {
  const id = args.id ?? nextId("matchup");
  await db()
    .insert(leagueSessionMatchup)
    .values({
      dueAt: args.dueAt,
      id,
      leagueId: args.leagueId,
      reminderStage: args.reminderStage ?? 0,
      roundNumber: args.roundNumber ?? 1,
      sessionId: args.sessionId,
      sideAScore: args.sideAScore ?? null,
      sideBScore: args.sideBScore ?? null,
      status: args.status ?? "scheduled",
      winnerSide: args.winnerSide ?? null,
    });
  const players = [
    ...(args.sideAPlayers ?? []).map((userId, slot) => ({
      id: nextId("player"),
      matchupId: id,
      side: "a" as const,
      slot,
      userId,
    })),
    ...(args.sideBPlayers ?? []).map((userId, slot) => ({
      id: nextId("player"),
      matchupId: id,
      side: "b" as const,
      slot,
      userId,
    })),
  ];
  if (players.length > 0) {
    await db().insert(leagueSessionMatchupPlayer).values(players);
  }
  return id;
};

describe("planAutonomousStep", () => {
  it("returns none for staffed and terminal leagues", () => {
    expect(
      planAutonomousStep(makeState({ operationMode: "staffed" }), NOW)
    ).toBe("none");
    expect(
      planAutonomousStep(
        makeState({
          operationMode: "autonomous",
          status: "completed",
        }),
        NOW
      )
    ).toBe("none");
    expect(
      planAutonomousStep(
        makeState({ operationMode: "autonomous", status: "cancelled" }),
        NOW
      )
    ).toBe("none");
  });

  it("on_full waits below capacity and starts at capacity using eligible entrants only", () => {
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 3,
          maxUnits: 4,
        }),
        NOW
      )
    ).toBe("none");
    expect(
      planAutonomousStep(
        makeState({ eligibleRosterCount: 4, maxUnits: 4 }),
        NOW
      )
    ).toBe("start");
    expect(
      planAutonomousStep(
        makeState({ eligibleRosterCount: 6, maxUnits: 4 }),
        NOW
      )
    ).toBe("start");
  });

  it("scheduled waits for seasonStartAt and the minimum entrants", () => {
    const startAt = NOW + HOUR;
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 4,
          seasonStartAt: startAt,
          startTrigger: "scheduled",
        }),
        NOW
      )
    ).toBe("none");
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 3,
          seasonStartAt: startAt,
          startTrigger: "scheduled",
        }),
        startAt
      )
    ).toBe("none");
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 4,
          seasonStartAt: startAt,
          startTrigger: "scheduled",
        }),
        startAt
      )
    ).toBe("start");
    // Singles need 2 players, not 4.
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 2,
          matchupType: "singles",
          seasonStartAt: startAt,
          startTrigger: "scheduled",
        }),
        startAt
      )
    ).toBe("start");
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 4,
          seasonStartAt: null,
          startTrigger: "scheduled",
        }),
        startAt
      )
    ).toBe("none");
  });

  it("manual recruiting leagues are never advanced", () => {
    expect(
      planAutonomousStep(
        makeState({
          eligibleRosterCount: 8,
          seasonStartAt: NOW - HOUR,
          startTrigger: "manual",
        }),
        NOW
      )
    ).toBe("none");
  });

  it("opens week N once its window starts and no session exists", () => {
    const startedAt = NOW - DAY;
    const state = makeState({
      currentWeek: 1,
      seasonWeeks: 3,
      sessions: [
        {
          dueAt: null,
          id: "s1",
          scheduledAt: startedAt,
          sessionNumber: 1,
          status: "completed",
          weekNumber: 1,
        },
      ],
      startedAt,
      status: "active",
    });
    // Week 2 is startedAt + 7 days.
    expect(planAutonomousStep(state, NOW)).toBe("none");
    expect(planAutonomousStep(state, startedAt + 7 * DAY)).toBe("open_week");
    // Once week 2 exists, it does not reopen.
    expect(
      planAutonomousStep(
        {
          ...state,
          sessions: [
            ...state.sessions,
            {
              dueAt: null,
              id: "s2",
              scheduledAt: startedAt + 7 * DAY,
              sessionNumber: 2,
              status: "active",
              weekNumber: 2,
            },
          ],
        },
        startedAt + 7 * DAY
      )
    ).toBe("none");
  });

  it("does not open next week while the current session is still active", () => {
    const startedAt = NOW - DAY;
    const state = makeState({
      currentWeek: 1,
      seasonWeeks: 3,
      sessions: [
        {
          dueAt: startedAt + 8 * DAY,
          id: "s1",
          scheduledAt: startedAt,
          sessionNumber: 1,
          status: "active",
          weekNumber: 1,
        },
      ],
      startedAt,
      status: "active",
    });
    expect(planAutonomousStep(state, startedAt + 7 * DAY)).toBe("none");
  });

  it("closes an active week at due_at, voiding unresolved matchups", () => {
    const session = {
      dueAt: NOW,
      id: "s1",
      scheduledAt: NOW - 7 * DAY,
      sessionNumber: 1,
      status: "active" as const,
      weekNumber: 1,
    };
    const state = makeState({
      currentWeek: 1,
      matchups: [
        {
          dueAt: NOW,
          id: "m1",
          reminderStage: 3,
          sessionId: "s1",
          status: "scheduled",
        },
        {
          dueAt: NOW,
          id: "m2",
          reminderStage: 1,
          sessionId: "s1",
          status: "in_progress",
        },
      ],
      sessionFormat: "social_rotate",
      sessions: [session],
      startedAt: NOW - 7 * DAY,
      status: "active",
    });
    expect(planAutonomousStep(state, NOW - 1)).toBe("none");
    expect(planAutonomousStep(state, NOW)).toBe("close_week");
  });

  it("closes early when every matchup is resolved after the window opens", () => {
    const session = {
      dueAt: NOW + 6 * DAY,
      id: "s1",
      scheduledAt: NOW - HOUR,
      sessionNumber: 1,
      status: "active" as const,
      weekNumber: 1,
    };
    const state = makeState({
      currentWeek: 1,
      matchups: [
        {
          dueAt: NOW + 6 * DAY,
          id: "m1",
          reminderStage: 1,
          sessionId: "s1",
          status: "completed",
        },
        {
          dueAt: NOW + 6 * DAY,
          id: "m2",
          reminderStage: 1,
          sessionId: "s1",
          status: "disputed",
        },
        {
          dueAt: NOW + 6 * DAY,
          id: "m3",
          reminderStage: 1,
          sessionId: "s1",
          status: "forfeit",
        },
      ],
      sessions: [session],
      startedAt: NOW - HOUR,
      status: "active",
    });
    expect(planAutonomousStep(state, NOW - 2 * HOUR)).toBe("none");
    expect(planAutonomousStep(state, NOW)).toBe("close_week");
  });

  it("closes a week with no matchups at the window end", () => {
    const session = {
      dueAt: NOW,
      id: "s1",
      scheduledAt: NOW - 7 * DAY,
      sessionNumber: 1,
      status: "active" as const,
      weekNumber: 1,
    };
    const state = makeState({
      currentWeek: 1,
      sessions: [session],
      startedAt: NOW - 7 * DAY,
      status: "active",
    });
    expect(planAutonomousStep(state, NOW - 1)).toBe("none");
    expect(planAutonomousStep(state, NOW)).toBe("close_week");
  });

  it("completes the season after the final week's session is completed", () => {
    const state = makeState({
      currentWeek: 2,
      seasonWeeks: 2,
      sessions: [
        {
          dueAt: null,
          id: "s1",
          scheduledAt: NOW - 14 * DAY,
          sessionNumber: 1,
          status: "completed",
          weekNumber: 1,
        },
        {
          dueAt: null,
          id: "s2",
          scheduledAt: NOW - 7 * DAY,
          sessionNumber: 2,
          status: "completed",
          weekNumber: 2,
        },
      ],
      startedAt: NOW - 14 * DAY,
      status: "active",
    });
    expect(planAutonomousStep(state, NOW)).toBe("complete");
    expect(
      planAutonomousStep(
        {
          ...state,
          sessions: [
            state.sessions[0],
            { ...state.sessions[1], status: "active" },
          ],
        },
        NOW - 1
      )
    ).toBe("none");
  });

  it("orders catch-up as start, then open weeks in sequence", () => {
    const start = makeState({ eligibleRosterCount: 4, maxUnits: 4 });
    expect(planAutonomousStep(start, NOW)).toBe("start");
    const started = makeState({
      currentWeek: 0,
      eligibleRosterCount: 4,
      maxUnits: 4,
      startedAt: NOW,
      status: "active",
    });
    expect(planAutonomousStep(started, NOW)).toBe("open_week");
  });
});

describe("computeWeekWindowStart", () => {
  it("opens week 1 at started_at and advances by matchWindowDays", () => {
    const startedAt = Date.UTC(2026, 0, 4, 15, 0, 0);
    const config = {
      dayOfWeek: null,
      id: "l",
      matchWindowDays: 7,
      startTime: null,
      startedAt,
      timeZone: null,
    };
    expect(computeWeekWindowStart(config, 1)).toBe(startedAt);
    expect(computeWeekWindowStart(config, 2)).toBe(startedAt + 7 * DAY);
    expect(computeWeekWindowStart(config, 3)).toBe(startedAt + 14 * DAY);
    expect(computeWeekWindowStart(config, 0)).toBeNull();
    expect(
      computeWeekWindowStart({ ...config, startedAt: null }, 1)
    ).toBeNull();
  });

  it("preserves local wall clock across spring-forward DST (America/Chicago)", () => {
    // 2026-03-01 08:00 CST = 14:00Z. DST starts 2026-03-08.
    const startedAt = Date.UTC(2026, 2, 1, 14, 0, 0);
    const config = {
      dayOfWeek: 0,
      id: "l",
      matchWindowDays: 7,
      startTime: "08:00",
      startedAt,
      timeZone: "America/Chicago",
    };
    const week2 = computeWeekWindowStart(config, 2);
    expect(week2).toBe(Date.UTC(2026, 2, 8, 13, 0, 0));
    expect(new Date(week2 as number).toISOString()).toBe(
      "2026-03-08T13:00:00.000Z"
    );
    const week3 = computeWeekWindowStart(config, 3);
    expect(week3).toBe(Date.UTC(2026, 2, 15, 13, 0, 0));
  });

  it("preserves local wall clock across fall-back DST (America/Chicago)", () => {
    // 2026-10-25 08:00 CDT = 13:00Z. DST ends 2026-11-01.
    const startedAt = Date.UTC(2026, 9, 25, 13, 0, 0);
    const config = {
      dayOfWeek: 0,
      id: "l",
      matchWindowDays: 7,
      startTime: "08:00",
      startedAt,
      timeZone: "America/Chicago",
    };
    const week2 = computeWeekWindowStart(config, 2);
    expect(week2).toBe(Date.UTC(2026, 10, 1, 14, 0, 0));
    expect(new Date(week2 as number).toISOString()).toBe(
      "2026-11-01T14:00:00.000Z"
    );
  });
});

describe("shouldNotifyStartBlocked", () => {
  it("only fires for scheduled autonomous recruiting below the minimum", () => {
    const base = makeState({
      eligibleRosterCount: 2,
      seasonStartAt: NOW - 1,
      startTrigger: "scheduled",
    });
    expect(shouldNotifyStartBlocked(base, NOW)).toBe(true);
    expect(shouldNotifyStartBlocked(base, NOW - HOUR)).toBe(false);
    expect(
      shouldNotifyStartBlocked({ ...base, eligibleRosterCount: 4 }, NOW)
    ).toBe(false);
    expect(
      shouldNotifyStartBlocked({ ...base, startTrigger: "on_full" }, NOW)
    ).toBe(false);
    expect(shouldNotifyStartBlocked({ ...base, status: "active" }, NOW)).toBe(
      false
    );
    expect(
      shouldNotifyStartBlocked({ ...base, operationMode: "staffed" }, NOW)
    ).toBe(false);
    expect(
      shouldNotifyStartBlocked({ ...base, seasonStartAt: null }, NOW)
    ).toBe(false);
  });
});

describe("computeNextLeagueAlarmAt", () => {
  it("returns null for staffed, terminal, and externally driven states", () => {
    expect(
      computeNextLeagueAlarmAt(makeState({ operationMode: "staffed" }), NOW)
    ).toBeNull();
    expect(
      computeNextLeagueAlarmAt(makeState({ status: "completed" }), NOW)
    ).toBeNull();
    expect(
      computeNextLeagueAlarmAt(makeState({ status: "cancelled" }), NOW)
    ).toBeNull();
    expect(
      computeNextLeagueAlarmAt(
        makeState({ eligibleRosterCount: 1, startTrigger: "on_full" }),
        NOW
      )
    ).toBeNull();
  });

  it("uses season_start_at for scheduled recruiting", () => {
    const state = makeState({
      seasonStartAt: NOW + HOUR,
      startTrigger: "scheduled",
    });
    expect(computeNextLeagueAlarmAt(state, NOW)).toBe(NOW + HOUR);
    expect(
      computeNextLeagueAlarmAt({ ...state, seasonStartAt: NOW - 1 }, NOW)
    ).toBeNull();
  });

  it("uses the DST-aware next week open for active leagues", () => {
    const startedAt = Date.UTC(2026, 2, 1, 14, 0, 0);
    const state = makeState({
      currentWeek: 1,
      dayOfWeek: 0,
      matchWindowDays: 7,
      seasonWeeks: 3,
      sessions: [
        {
          dueAt: null,
          id: "s1",
          scheduledAt: startedAt,
          sessionNumber: 1,
          status: "completed",
          weekNumber: 1,
        },
      ],
      startTime: "08:00",
      startedAt,
      status: "active",
      timeZone: "America/Chicago",
    });
    expect(computeNextLeagueAlarmAt(state, startedAt)).toBe(
      Date.UTC(2026, 2, 8, 13, 0, 0)
    );
  });

  it("arms at 48h, 2h, and due_at thresholds according to reminder stage", () => {
    const dueAt = NOW + 5 * DAY;
    const session = {
      dueAt,
      id: "s1",
      scheduledAt: NOW - DAY,
      sessionNumber: 1,
      status: "active" as const,
      weekNumber: 1,
    };
    const base = makeState({
      currentWeek: 1,
      sessions: [session],
      startedAt: NOW - DAY,
      status: "active",
    });
    const stage0 = {
      ...base,
      matchups: [
        {
          dueAt,
          id: "m1",
          reminderStage: 0,
          sessionId: "s1",
          status: "scheduled" as const,
        },
      ],
    };
    expect(computeNextLeagueAlarmAt(stage0, NOW)).toBe(
      dueAt - REMINDER_DUE_SOON_MS
    );
    const stage2 = {
      ...base,
      matchups: [
        {
          dueAt,
          id: "m1",
          reminderStage: 2,
          sessionId: "s1",
          status: "in_progress" as const,
        },
      ],
    };
    expect(computeNextLeagueAlarmAt(stage2, NOW)).toBe(
      dueAt - REMINDER_OVERDUE_MS
    );
    const stage3 = {
      ...base,
      matchups: [
        {
          dueAt,
          id: "m1",
          reminderStage: 3,
          sessionId: "s1",
          status: "scheduled" as const,
        },
      ],
    };
    expect(computeNextLeagueAlarmAt(stage3, NOW)).toBe(dueAt);
    // At due_at the due deadline has passed; the next week-open is next (or
    // null once there is no later week).
    expect(
      computeNextLeagueAlarmAt({ ...stage3, seasonWeeks: 1 }, dueAt)
    ).toBeNull();
    const resolved = {
      ...base,
      matchups: [
        {
          dueAt,
          id: "m1",
          reminderStage: 0,
          sessionId: "s1",
          status: "void" as const,
        },
      ],
    };
    // A void matchup keeps its active week open until due_at, so it arms the
    // deadline alarm (no reminder nudges).
    expect(computeNextLeagueAlarmAt(stage0, NOW + 1)).toBe(
      dueAt - REMINDER_DUE_SOON_MS
    );
    expect(computeNextLeagueAlarmAt(resolved, NOW)).toBe(dueAt);
    expect(computeNextLeagueAlarmAt({ ...resolved, seasonWeeks: 1 }, NOW)).toBe(
      dueAt
    );
    expect(
      computeNextLeagueAlarmAt(
        {
          ...resolved,
          seasonWeeks: 1,
          sessions: [{ ...session, status: "completed" }],
        },
        NOW
      )
    ).toBeNull();
  });

  it("ignores past deadlines and takes the earliest future one", () => {
    const dueAt = NOW + 10 * HOUR;
    const state = makeState({
      currentWeek: 1,
      matchups: [
        {
          dueAt,
          id: "m1",
          reminderStage: 0,
          sessionId: "s1",
          status: "scheduled",
        },
        {
          dueAt: NOW - HOUR,
          id: "m2",
          reminderStage: 0,
          sessionId: "s1",
          status: "scheduled",
        },
      ],
      pendingPayments: [
        {
          createdAt: NOW - 10 * 60 * 1000,
          expiresAt: NOW + 20 * 60 * 1000,
          id: "p1",
        },
      ],
      seasonStartAt: NOW - HOUR,
      startTrigger: "scheduled",
      status: "active",
    });
    // Payment created 10m ago releases at created + 35m (25m from now), which
    // is earlier than dueAt - 2h (8h from now).
    expect(computeNextLeagueAlarmAt(state, NOW)).toBe(
      NOW - 10 * 60 * 1000 + CHECKOUT_HOLD_GRACE_MS
    );
    // With no pending hold, the earliest future matchup threshold wins.
    expect(
      computeNextLeagueAlarmAt({ ...state, pendingPayments: [] }, NOW)
    ).toBe(dueAt - REMINDER_OVERDUE_MS);
  });

  it("arms pending holds at created_at + 35m, falling back to expires_at", () => {
    const recruiting = makeState({
      pendingPayments: [
        {
          createdAt: NOW - 10 * 60 * 1000,
          expiresAt: NOW + 20 * 60 * 1000,
          id: "p1",
        },
      ],
    });
    expect(computeNextLeagueAlarmAt(recruiting, NOW)).toBe(
      NOW - 10 * 60 * 1000 + CHECKOUT_HOLD_GRACE_MS
    );
    expect(
      computeNextLeagueAlarmAt(
        makeState({
          pendingPayments: [
            { createdAt: null, expiresAt: NOW + 20 * 60 * 1000, id: "p2" },
          ],
        }),
        NOW
      )
    ).toBe(NOW + 20 * 60 * 1000);
    // A hold already past its grace deadline does not arm a past alarm.
    expect(
      computeNextLeagueAlarmAt(
        makeState({
          pendingPayments: [
            {
              createdAt: NOW - HOUR,
              expiresAt: NOW - 30 * 60 * 1000,
              id: "p3",
            },
          ],
        }),
        NOW
      )
    ).toBeNull();
  });
});

describe("advanceAutonomousLeague (D1)", () => {
  it("auto-starts an on-full league, opens week 1 in one batch, and notifies once", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      maxUnits: 4,
      organizationId: orgId,
      roundsPerNight: 1,
      seasonWeeks: 2,
      startTrigger: "on_full",
    });
    await seedRoster({ leagueId, paymentStatus: "free" });
    await seedRoster({ leagueId, paymentStatus: "paid" });
    await seedRoster({ leagueId, paymentStatus: "free" });
    await seedRoster({ leagueId, paymentStatus: "pending" });

    const bus = makeQueue();
    const first = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    // Pending hold does not count toward starting.
    expect(first.steps).toEqual([]);
    expect(bus.messages).toEqual([]);
    const [stillRecruiting] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(stillRecruiting?.status).toBe("recruiting");

    await seedRoster({ leagueId, paymentStatus: "free" });
    const second = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(second.steps).toEqual(["start", "open_week"]);
    expect(second.enqueued).toBe(1);

    const [started] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(started?.status).toBe("active");
    expect(started?.startedAt?.getTime()).toBe(NOW);
    expect(started?.currentWeek).toBe(1);

    const sessions = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, leagueId));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      scheduledAt: new Date(NOW),
      sessionNumber: 1,
      status: "active",
      weekNumber: 1,
    });

    const matchups = await db()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.leagueId, leagueId));
    expect(matchups).toHaveLength(1);
    expect(matchups[0]?.dueAt?.getTime()).toBe(NOW + 7 * DAY);
    expect(matchups[0]?.status).toBe("scheduled");
    expect(matchups[0]?.reminderStage).toBe(1);

    const players = await db()
      .select()
      .from(leagueSessionMatchupPlayer)
      .where(eq(leagueSessionMatchupPlayer.matchupId, matchups[0]?.id ?? ""));
    expect(players).toHaveLength(4);

    expect(bus.messages).toHaveLength(1);
    expect(bus.messages[0]).toMatchObject({
      leagueId,
      sessionNumber: 1,
      type: "league.week.ready",
      weekNumber: 1,
    });
    if (bus.messages[0]?.type === "league.week.ready") {
      expect(bus.messages[0].matchupIds).toEqual([matchups[0]?.id]);
    }

    // Running again at the same instant is a no-op (ready reminder not resent).
    const third = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(third).toEqual({ enqueued: 0, steps: [] });
    expect(bus.messages).toHaveLength(1);
  });

  it("starts a scheduled league at season_start_at only once it has the minimum", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const seasonStartAt = new Date(NOW);
    const leagueId = await seedLeague({
      maxUnits: 4,
      organizationId: orgId,
      seasonStartAt,
      startTrigger: "scheduled",
    });
    await seedRoster({ leagueId, paymentStatus: "free" });
    await seedRoster({ leagueId, paymentStatus: "free" });

    const bus = makeQueue();
    const before = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW - 1
    );
    expect(before.steps).toEqual([]);
    expect(bus.messages).toEqual([]);

    const blocked = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(blocked.steps).toEqual([]);
    expect(bus.messages).toEqual([{ leagueId, type: "league.start.blocked" }]);

    // Queue consumer creates the notification; dedupe suppresses a second send.
    await db()
      .insert(notification)
      .values({
        body: "blocked",
        entityId: leagueId,
        entityType: "league",
        href: `/leagues/${leagueId}`,
        id: nextId("notification"),
        title: LEAGUE_START_BLOCKED_TITLE,
        type: "league",
        userId: owner,
      });
    const blockedAgain = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW + HOUR
    );
    expect(blockedAgain.enqueued).toBe(0);
    expect(bus.messages).toHaveLength(1);

    await seedRoster({ leagueId, paymentStatus: "free" });
    await seedRoster({ leagueId, paymentStatus: "free" });
    const started = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW + 2 * HOUR
    );
    expect(started.steps).toEqual(["start", "open_week"]);
    const [row] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(row?.status).toBe("active");
  });

  it("creates exactly one week-N session under concurrent opens (UNIQUE lock)", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const startedAt = new Date(NOW - 1000);
    const leagueId = await seedLeague({
      currentWeek: 0,
      maxUnits: 4,
      organizationId: orgId,
      seasonStartAt: new Date(NOW - DAY),
      seasonWeeks: 2,
      startTrigger: "scheduled",
      startedAt,
      status: "active",
    });
    for (let index = 0; index < 4; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await seedRoster({ leagueId, paymentStatus: "free" });
    }
    const bus = makeQueue();
    const results = await Promise.all([
      advanceAutonomousLeague(
        db(),
        { EVENT_ACTIVITY_QUEUE: bus.queue },
        leagueId,
        NOW
      ),
      advanceAutonomousLeague(
        db(),
        { EVENT_ACTIVITY_QUEUE: bus.queue },
        leagueId,
        NOW
      ),
    ]);
    expect(
      results.filter((result) => result.steps.includes("open_week"))
    ).toHaveLength(1);
    const sessions = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, leagueId));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.sessionNumber).toBe(1);
    expect(
      bus.messages.filter((message) => message.type === "league.week.ready")
    ).toHaveLength(1);
  });

  it("auto-voids unresolved matchups at due_at, preserves disputed, and persists standings", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const startedAt = new Date(NOW - 8 * DAY);
    const leagueId = await seedLeague({
      currentWeek: 1,
      maxUnits: 4,
      organizationId: orgId,
      seasonWeeks: 2,
      startedAt,
      status: "active",
    });
    const users = await Promise.all([
      seedUser(),
      seedUser(),
      seedUser(),
      seedUser(),
    ]);
    for (const userId of users) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await seedRoster({ leagueId, paymentStatus: "free", userId });
    }
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW - 7 * DAY),
      sessionNumber: 1,
      status: "active",
    });
    const scheduledId = await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [users[0] as string, users[1] as string],
      sideBPlayers: [users[2] as string, users[3] as string],
      status: "scheduled",
    });
    const progressId = await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [users[0] as string, users[2] as string],
      sideBPlayers: [users[1] as string, users[3] as string],
      status: "in_progress",
    });
    const disputedId = await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [users[0] as string, users[3] as string],
      sideAScore: 11,
      sideBPlayers: [users[1] as string, users[2] as string],
      status: "disputed",
    });
    const completedId = await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [users[0] as string, users[1] as string],
      sideAScore: 11,
      sideBPlayers: [users[2] as string, users[3] as string],
      sideBScore: 5,
      status: "completed",
      winnerSide: "a",
    });

    const bus = makeQueue();
    const result = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(result.steps).toContain("close_week");

    const rows = await db()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.leagueId, leagueId));
    const statusById = new Map(rows.map((row) => [row.id, row.status]));
    expect(statusById.get(scheduledId)).toBe("void");
    expect(statusById.get(progressId)).toBe("void");
    expect(statusById.get(disputedId)).toBe("disputed");
    expect(statusById.get(completedId)).toBe("completed");

    const [session] = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.id, sessionId));
    expect(session?.status).toBe("completed");
    expect(session?.endedAt?.getTime()).toBe(NOW);

    const standings = await db()
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId));
    expect(standings).toHaveLength(4);
    expect(standings.some((row) => row.matchesWon > 0)).toBe(true);

    // CAS: completing an already-completed session reports false.
    expect(
      await completeAutonomousSession(db(), leagueId, sessionId, NOW)
    ).toBe(false);
  });

  it("completes a session with more than 100 matchups without exceeding D1 bind limits", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const startedAt = new Date(NOW - 8 * DAY);
    const leagueId = await seedLeague({
      currentWeek: 1,
      maxUnits: 4,
      organizationId: orgId,
      seasonWeeks: 2,
      startedAt,
      status: "active",
    });
    const userIds = await Promise.all([
      seedUser(),
      seedUser(),
      seedUser(),
      seedUser(),
    ]);
    for (const userId of userIds) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await seedRoster({ leagueId, paymentStatus: "free", userId });
    }
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW - 7 * DAY),
      sessionNumber: 1,
      status: "active",
    });
    const total = 105;
    for (let start = 0; start < total; start += 5) {
      const rows = Array.from(
        { length: Math.min(5, total - start) },
        (_, offset) => {
          const index = start + offset;
          return {
            dueAt: new Date(NOW - 1),
            id: `many-matchup-${index}`,
            leagueId,
            reminderStage: 0,
            roundNumber: 1,
            sessionId,
            status: "void" as const,
          };
        }
      );
      // oxlint-disable-next-line eslint/no-await-in-loop -- chunked seed keeps D1 binds under 100
      await db().insert(leagueSessionMatchup).values(rows);
    }

    expect(
      await completeAutonomousSession(db(), leagueId, sessionId, NOW)
    ).toBe(true);
    const [session] = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.id, sessionId));
    expect(session?.status).toBe("completed");
  });

  it("applies and records ladder moves when closing a week", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      containerType: "ladder",
      currentWeek: 1,
      ladderStepFloor: 10,
      maxUnits: 4,
      organizationId: orgId,
      sessionFormat: "up_down_ladder",
      startedAt: new Date(NOW - 8 * DAY),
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
      await seedRoster({ leagueId, paymentStatus: "free", userId });
    }
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW - 7 * DAY),
      sessionNumber: 1,
      status: "active",
    });
    await db()
      .update(leagueSession)
      .set({
        planJson: JSON.stringify({
          lockedPods: [
            {
              memberIds: players as string[],
              podIndex: 0,
            },
          ],
        }),
      })
      .where(eq(leagueSession.id, sessionId));
    await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [players[0] as string, players[1] as string],
      sideAScore: 11,
      sideBPlayers: [players[2] as string, players[3] as string],
      sideBScore: 3,
      status: "completed",
      winnerSide: "a",
    });
    await seedMatchup({
      dueAt: new Date(NOW - 1),
      leagueId,
      sessionId,
      sideAPlayers: [players[0] as string, players[2] as string],
      sideAScore: 11,
      sideBPlayers: [players[1] as string, players[3] as string],
      sideBScore: 7,
      status: "completed",
      winnerSide: "a",
    });

    expect(
      await completeAutonomousSession(db(), leagueId, sessionId, NOW)
    ).toBe(true);

    const standings = await db()
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId));
    const second = standings.find((row) => row.subjectId === players[1]);
    expect(second?.ladderStep).toBe(2);
    expect(second?.previousStep).toBe(3);
    expect(second?.stepDelta).toBe(1);
    expect(
      standings
        .toSorted((left, right) => left.rank - right.rank)
        .map((row) => row.subjectId)
    ).toEqual(players);

    const history = await db()
      .select()
      .from(leagueLadderStepHistory)
      .where(eq(leagueLadderStepHistory.sessionId, sessionId));
    expect(history).toHaveLength(4);
    const secondMove = history.find((row) => row.userId === players[1]);
    expect(secondMove).toMatchObject({
      delta: 1,
      fromStep: 3,
      reason: "up_down_move",
      toStep: 2,
    });
  });

  it("closes early when all matchups resolve and opens the next week once due", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const startedAt = new Date(NOW - 8 * DAY);
    const leagueId = await seedLeague({
      currentWeek: 1,
      maxUnits: 4,
      organizationId: orgId,
      seasonWeeks: 3,
      startedAt,
      status: "active",
    });
    const users = await Promise.all([
      seedUser(),
      seedUser(),
      seedUser(),
      seedUser(),
    ]);
    for (const userId of users) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seed keeps D1 writes deterministic
      await seedRoster({ leagueId, paymentStatus: "free", userId });
    }
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW - 7 * DAY),
      sessionNumber: 1,
      status: "active",
    });
    await seedMatchup({
      dueAt: new Date(NOW + 6 * DAY),
      leagueId,
      sessionId,
      sideAPlayers: [users[0] as string, users[1] as string],
      sideAScore: 11,
      sideBPlayers: [users[2] as string, users[3] as string],
      sideBScore: 8,
      status: "completed",
      winnerSide: "a",
    });
    const bus = makeQueue();
    const result = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    // close_week runs, then week 2 opens because its window is already due
    // (started_at + 8d < now -> week 2 = started_at + 7d).
    expect(result.steps).toContain("close_week");
    const sessions = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, leagueId));
    expect(sessions.map((session) => session.sessionNumber).toSorted()).toEqual(
      [1, 2]
    );
    expect(
      sessions.find((session) => session.sessionNumber === 1)?.status
    ).toBe("completed");
  });

  it("advances a week with not enough players and completes the season", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      currentWeek: 0,
      maxUnits: 4,
      organizationId: orgId,
      seasonWeeks: 1,
      startedAt: new Date(NOW),
      status: "active",
    });
    const bus = makeQueue();
    const result = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(result.steps).toEqual(["open_week", "complete"]);
    const sessions = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, leagueId));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.status).toBe("completed");
    expect(sessions[0]?.endedAt?.getTime()).toBe(NOW);
    const [row] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(row?.status).toBe("completed");
    expect(row?.currentWeek).toBe(1);
    expect(bus.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          leagueId,
          reason: "not_enough_players",
          type: "league.week.ready",
          weekNumber: 1,
        }),
        { leagueId, type: "league.season.completed" },
      ])
    );
  });

  it("caps catch-up to MAX_AUTONOMOUS_STEPS per wake and moves week by week", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const startedAt = new Date(NOW - 60 * DAY);
    const leagueId = await seedLeague({
      currentWeek: 0,
      maxUnits: 4,
      organizationId: orgId,
      seasonWeeks: 6,
      startedAt,
      status: "active",
    });
    const bus = makeQueue();
    const first = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(first.steps).toHaveLength(MAX_AUTONOMOUS_STEPS);
    expect(first.steps.every((step) => step === "open_week")).toBe(true);
    const afterFirst = await db()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, leagueId));
    expect(
      afterFirst.map((session) => session.sessionNumber).toSorted()
    ).toEqual([1, 2, 3]);

    const second = await advanceAutonomousLeague(
      db(),
      { EVENT_ACTIVITY_QUEUE: bus.queue },
      leagueId,
      NOW
    );
    expect(second.steps).toHaveLength(MAX_AUTONOMOUS_STEPS);
    const [row] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    expect(row?.currentWeek).toBe(6);
  });

  it("does nothing for staffed, missing, completed, or cancelled leagues", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const staffedId = await seedLeague({
      operationMode: "staffed",
      organizationId: orgId,
    });
    const cancelledId = await seedLeague({
      organizationId: orgId,
      status: "cancelled",
    });
    const bus = makeQueue();
    for (const id of [staffedId, cancelledId, "missing-league"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each league fixture is checked sequentially
      const result = await advanceAutonomousLeague(
        db(),
        { EVENT_ACTIVITY_QUEUE: bus.queue },
        id,
        NOW
      );
      expect(result).toEqual({ enqueued: 0, steps: [] });
    }
    expect(bus.messages).toEqual([]);
  });
});

describe("processAutonomousLeagueReminders (D1)", () => {
  it("advances stage 2 and stage 3 once under CAS and never downgrades", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      organizationId: orgId,
      status: "active",
    });
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW),
      sessionNumber: 1,
      status: "active",
    });
    const dueSoon = await seedMatchup({
      dueAt: new Date(NOW + 24 * HOUR),
      leagueId,
      reminderStage: 1,
      sessionId,
    });
    const lastCall = await seedMatchup({
      dueAt: new Date(NOW + HOUR),
      leagueId,
      reminderStage: 2,
      sessionId,
    });
    const farFuture = await seedMatchup({
      dueAt: new Date(NOW + 5 * DAY),
      leagueId,
      reminderStage: 0,
      sessionId,
    });
    const resolved = await seedMatchup({
      dueAt: new Date(NOW + HOUR),
      leagueId,
      reminderStage: 0,
      sessionId,
      status: "void",
    });

    const first = await processAutonomousLeagueReminders(db(), leagueId, NOW);
    expect(first).toEqual(
      expect.arrayContaining([
        { matchupId: dueSoon, stage: 2 },
        { matchupId: lastCall, stage: 3 },
      ])
    );
    expect(first).toHaveLength(2);
    expect(first.some((event) => event.matchupId === farFuture)).toBe(false);
    expect(first.some((event) => event.matchupId === resolved)).toBe(false);

    const second = await processAutonomousLeagueReminders(db(), leagueId, NOW);
    expect(second).toEqual([]);

    const rows = await db()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.leagueId, leagueId));
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(dueSoon)?.reminderStage).toBe(2);
    expect(byId.get(dueSoon)?.reminderSentAt?.getTime()).toBe(NOW);
    expect(byId.get(lastCall)?.reminderStage).toBe(3);
    expect(byId.get(farFuture)?.reminderStage).toBe(0);
  });

  it("jumps straight to stage 3 inside the last two hours", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      organizationId: orgId,
      status: "active",
    });
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW),
      sessionNumber: 1,
      status: "active",
    });
    const matchupId = await seedMatchup({
      dueAt: new Date(NOW + 30 * 60 * 1000),
      leagueId,
      reminderStage: 0,
      sessionId,
    });
    expect(await processAutonomousLeagueReminders(db(), leagueId, NOW)).toEqual(
      [{ matchupId, stage: 3 }]
    );
  });

  it("chunks updates by 80 and caps candidates at 200 per run", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      organizationId: orgId,
      status: "active",
    });
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW),
      sessionNumber: 1,
      status: "active",
    });
    const total = REMINDER_CANDIDATE_LIMIT + 5;
    for (let start = 0; start < total; start += 5) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- chunked seed keeps D1 binds under 100
      await db()
        .insert(leagueSessionMatchup)
        .values(
          Array.from({ length: Math.min(5, total - start) }, (_, offset) => {
            const index = start + offset;
            return {
              dueAt: new Date(NOW + HOUR + index),
              id: `chunk-matchup-${index}`,
              leagueId,
              reminderStage: 2,
              roundNumber: 1,
              sessionId,
              status: "scheduled" as const,
            };
          })
        );
    }
    const first = await processAutonomousLeagueReminders(db(), leagueId, NOW);
    expect(first).toHaveLength(REMINDER_CANDIDATE_LIMIT);
    expect(first.every((event) => event.stage === 3)).toBe(true);
    const second = await processAutonomousLeagueReminders(
      db(),
      leagueId,
      NOW + 10 * 60 * 1000
    );
    expect(second).toHaveLength(5);
  });

  it("does not let already-advanced stage-2 rows starve later stage-2 candidates", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      organizationId: orgId,
      status: "active",
    });
    const sessionId = await seedSession({
      leagueId,
      scheduledAt: new Date(NOW),
      sessionNumber: 1,
      status: "active",
    });
    const total = REMINDER_CANDIDATE_LIMIT + 5;
    const dueAt = NOW + 24 * HOUR;
    for (let start = 0; start < total; start += 5) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- chunked seed keeps D1 binds under 100
      await db()
        .insert(leagueSessionMatchup)
        .values(
          Array.from({ length: Math.min(5, total - start) }, (_, offset) => {
            const index = start + offset;
            return {
              dueAt: new Date(dueAt + index),
              id: `stage2-matchup-${index}`,
              leagueId,
              reminderStage: 0,
              roundNumber: 1,
              sessionId,
              status: "scheduled" as const,
            };
          })
        );
    }
    const first = await processAutonomousLeagueReminders(db(), leagueId, NOW);
    expect(first).toHaveLength(REMINDER_CANDIDATE_LIMIT);
    expect(first.every((event) => event.stage === 2)).toBe(true);
    const second = await processAutonomousLeagueReminders(db(), leagueId, NOW);
    expect(second).toHaveLength(5);
    expect(second.every((event) => event.stage === 2)).toBe(true);
    expect(await processAutonomousLeagueReminders(db(), leagueId, NOW)).toEqual(
      []
    );
  });
});

describe("expireLeagueCheckoutHoldsForLeague (D1)", () => {
  it("releases pending holds older than 35 minutes and recomputes currentUnits", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({
      currentUnits: 2,
      entryFeeCents: 2500,
      organizationId: orgId,
    });
    const paid = await seedRoster({ leagueId, paymentStatus: "free" });
    const held = await seedRoster({ leagueId, paymentStatus: "pending" });
    const recent = await seedRoster({ leagueId, paymentStatus: "pending" });
    const sub = await seedRoster({ leagueId, paymentStatus: "free" });
    const teamId = "team-hold";
    await db().insert(leagueTeam).values({
      captainUserId: owner,
      id: teamId,
      leagueId,
      name: "Hold Team",
    });
    const placement = {
      squadLine: "SUB" as const,
      subForUserId: held.userId,
      teamId,
    };
    await db()
      .update(leagueRosterMember)
      .set(placement)
      .where(eq(leagueRosterMember.id, held.id));
    await db()
      .update(leagueRosterMember)
      .set({ squadLine: "A_TEAM", subForUserId: held.userId, teamId })
      .where(eq(leagueRosterMember.id, sub.id));
    await db()
      .update(leagueRosterMember)
      .set({ squadLine: "STARTER", teamId })
      .where(eq(leagueRosterMember.id, paid.id));
    await db()
      .insert(leaguePayment)
      .values([
        {
          amountCents: 2500,
          createdAt: new Date(NOW - CHECKOUT_HOLD_GRACE_MS - 1000),
          expiresAt: new Date(NOW + 10 * 60 * 1000),
          id: "payment-old",
          leagueId,
          organizationId: orgId,
          rosterMemberId: held.id,
          status: "pending",
          userId: held.userId,
        },
        {
          amountCents: 2500,
          createdAt: new Date(NOW - 10 * 60 * 1000),
          expiresAt: new Date(NOW + 20 * 60 * 1000),
          id: "payment-recent",
          leagueId,
          organizationId: orgId,
          rosterMemberId: recent.id,
          status: "pending",
          userId: recent.userId,
        },
      ]);

    const expired = await expireLeagueCheckoutHoldsForLeague(
      db(),
      leagueId,
      NOW
    );
    expect(expired).toBe(1);

    const payments = await db().select().from(leaguePayment);
    expect(payments.find((p) => p.id === "payment-old")?.status).toBe(
      "expired"
    );
    expect(payments.find((p) => p.id === "payment-recent")?.status).toBe(
      "pending"
    );

    const roster = await db()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.leagueId, leagueId));
    const expiredMember = roster.find((row) => row.id === held.id);
    expect(expiredMember?.active).toBe(false);
    expect(expiredMember).toMatchObject({
      squadLine: "STARTER",
      subForUserId: null,
      teamId: null,
    });
    expect(roster.find((row) => row.id === recent.id)?.active).toBe(true);
    expect(roster.find((row) => row.id === paid.id)).toMatchObject({
      active: true,
      squadLine: "STARTER",
      teamId,
    });
    // Another member's sub link to the expired hold is cleared; placement stays.
    expect(roster.find((row) => row.id === sub.id)).toMatchObject({
      active: true,
      squadLine: "A_TEAM",
      subForUserId: null,
      teamId,
    });

    const [row] = await db()
      .select()
      .from(league)
      .where(eq(league.id, leagueId));
    // paid + recent hold + the active sub member (no longer linked).
    expect(row?.currentUnits).toBe(3);

    expect(await expireLeagueCheckoutHoldsForLeague(db(), leagueId, NOW)).toBe(
      0
    );
  });
});

describe("loadAutonomousLeagueState", () => {
  it("counts only free and paid active roster members as eligible and includes pending holds", async () => {
    const owner = await seedUser();
    const orgId = await seedOrg(owner);
    const leagueId = await seedLeague({ maxUnits: 4, organizationId: orgId });
    await seedRoster({ leagueId, paymentStatus: "free" });
    await seedRoster({ leagueId, paymentStatus: "paid" });
    const pending = await seedRoster({ leagueId, paymentStatus: "pending" });
    await seedRoster({ active: false, leagueId, paymentStatus: "free" });
    await db()
      .insert(leaguePayment)
      .values({
        amountCents: 1000,
        createdAt: new Date(NOW - 5 * 60 * 1000),
        expiresAt: new Date(NOW + 25 * 60 * 1000),
        id: "payment-state",
        leagueId,
        organizationId: orgId,
        rosterMemberId: pending.id,
        status: "pending",
        userId: pending.userId,
      });
    const state = await loadAutonomousLeagueState(db(), leagueId);
    expect(state).not.toBeNull();
    expect(state?.eligibleRosterCount).toBe(2);
    expect(state?.pendingPayments).toHaveLength(1);
    expect(state?.pendingPayments[0]?.createdAt).toBe(NOW - 5 * 60 * 1000);
    expect(await loadAutonomousLeagueState(db(), "missing")).toBeNull();
  });
});
