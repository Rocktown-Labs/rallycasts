import {
  castingJob,
  notification,
  organization,
  video,
  webhookEvent,
} from "@rallycaststv/db/schema/domain";
import {
  leagueCheckIn,
  leagueMatchup,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";
import { createId } from "../lib/ids";
import {
  advanceAutonomousLeague,
  expireLeagueCheckoutHoldsForLeague,
} from "../lib/league/autonomous";
import {
  addMembersInOrder,
  api,
  createLeague,
  envWithDbHook,
  insertMatchup,
  json,
  leagueRow,
  setupClub,
  signUp,
  signUpAll,
  testDb,
  updateLeague,
} from "./leagues-test-utils";
import type { ErrorBody, TestUser } from "./leagues-test-utils";
import type {
  PlayerMatchupBoardItem,
  PlayerMatchupView,
} from "./leagues/player-matchups";
import type { StandingRow } from "./leagues/shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const STRIPE_ENV = { ...env, STRIPE_SECRET_KEY: "sk_test_value" };
const WEBHOOK_ENV = {
  ...STRIPE_ENV,
  STRIPE_WEBHOOK_SECRET: "stripe-webhook-secret",
};

interface MeMatchupsResponse {
  matchups: PlayerMatchupBoardItem[];
}

interface ScoreResponse {
  matchup: PlayerMatchupView;
  standingsPreview: StandingRow[];
}

interface AutonomousMatchupsResponse {
  matchups: PlayerMatchupView[];
  weeks: {
    dueAt: string | null;
    matchups: PlayerMatchupView[];
    sessionId: string | null;
    status: string | null;
    viewerSkipped: boolean;
    weekNumber: number;
  }[];
}

interface ManagerStandingsResponse {
  live: boolean;
  standings: StandingRow[];
}

const setupAutonomousPark = async (
  options: {
    leagueOverrides?: Record<string, unknown>;
    names?: readonly string[];
  } = {}
) => {
  const { club, owner } = await setupClub();
  const names = options.names ?? [
    "Ana",
    "Ben",
    "Cy",
    "Di",
    "Eli",
    "Fay",
    "Gus",
    "Hal",
  ];
  const players = await signUpAll(names);
  const record = await createLeague(owner, club.id, {
    maxUnits: players.length,
    operationMode: "autonomous",
    roundsPerNight: 1,
    sessionFormat: "social_rotate",
    startTrigger: "on_full",
    timeZone: "America/Chicago",
    ...options.leagueOverrides,
  });
  await addMembersInOrder(owner, record.id, players);
  await advanceAutonomousLeague(testDb(), env, record.id, new Date());
  const row = await leagueRow(record.id);
  const sessions = await testDb()
    .select()
    .from(leagueSession)
    .where(eq(leagueSession.leagueId, record.id));
  const session = sessions.find((item) => item.weekNumber === 1);
  const matchups = await testDb()
    .select()
    .from(leagueSessionMatchup)
    .where(eq(leagueSessionMatchup.leagueId, record.id));
  return {
    club,
    matchups,
    owner,
    players,
    record: row,
    session,
  };
};

const loadMeMatchups = async (
  player: TestUser,
  query = ""
): Promise<PlayerMatchupBoardItem[]> => {
  const body = await json<MeMatchupsResponse>(
    await api(`/api/v1/leagues/me/matchups${query}`, {
      cookie: player.cookie,
    }),
    200
  );
  return body.matchups;
};

const contextOf = (
  view: PlayerMatchupView,
  viewer: TestUser,
  players: readonly TestUser[]
) => {
  const viewerOnA = view.sideA.players.some((p) => p.userId === viewer.id);
  const ownSide = viewerOnA ? view.sideA : view.sideB;
  const otherSide = viewerOnA ? view.sideB : view.sideA;
  const mateId = ownSide.players
    .map((p) => p.userId)
    .find((id) => id !== viewer.id);
  const opponentId = otherSide.players[0]?.userId;
  const mate = players.find((player) => player.id === mateId);
  const opponent = players.find((player) => player.id === opponentId);
  if (!(mate && opponent)) {
    throw new Error("Expected a teammate and an opponent in the matchup");
  }
  return { mate, opponent };
};

const loadAnaMatchup = async (park: { players: readonly TestUser[] }) => {
  const [ana] = park.players as [
    TestUser,
    TestUser,
    TestUser,
    TestUser,
    ...TestUser[],
  ];
  const [view] = await loadMeMatchups(ana);
  if (!view) {
    throw new Error("Expected Ana to have a matchup");
  }
  const [matchup] = await testDb()
    .select()
    .from(leagueSessionMatchup)
    .where(eq(leagueSessionMatchup.id, view.id));
  if (!matchup) {
    throw new Error("Expected the listed matchup to exist");
  }
  const context = contextOf(view, ana, park.players);
  return { ...park, ana, context, matchup, view, ...context };
};

const toStripeParams = (body: unknown): URLSearchParams => {
  if (body instanceof URLSearchParams) {
    return body;
  }
  return new URLSearchParams(typeof body === "string" ? body : "");
};

const rowOf = (rows: StandingRow[], userId: string) =>
  rows.find((row) => row.subjectId === userId);

const installStripeMock = () => {
  let sessionCount = 0;
  let refundCount = 0;
  const calls: {
    body: URLSearchParams;
    headers: Record<string, string>;
    url: string;
  }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ body: toStripeParams(init?.body), headers, url });
    if (url === "https://api.stripe.com/v1/checkout/sessions") {
      sessionCount += 1;
      return Response.json({
        id: `cs_test_league_${sessionCount}`,
        url: `https://checkout.stripe.test/league_${sessionCount}`,
      });
    }
    if (url === "https://api.stripe.com/v1/refunds") {
      refundCount += 1;
      return Response.json({ id: `re_test_league_${refundCount}` });
    }
    return Response.json({}, { status: 404 });
  });
  return { calls };
};

const signPayload = async (payload: string, timestamp: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("stripe-webhook-secret"),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`)
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
};

const postStripeWebhook = async (
  event: {
    data: { object: Record<string, unknown> };
    id: string;
    type: string;
  },
  customEnv: typeof env = WEBHOOK_ENV
) => {
  const payload = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await signPayload(payload, timestamp);
  return app.request(
    "/api/v1/stripe/webhook",
    {
      body: payload,
      headers: {
        "Content-Type": "application/json",
        "Stripe-Signature": `t=${timestamp},v1=${signature}`,
      },
      method: "POST",
    },
    customEnv
  );
};

const makeOrgStripeReady = async (
  organizationId: string,
  accountId = "acct_test_club"
) => {
  await testDb()
    .update(organization)
    .set({
      stripeAccountId: accountId,
      stripeOnboardingStatus: "complete",
    })
    .where(eq(organization.id, organizationId));
};

const joinLeague = (player: TestUser, joinCode: string) =>
  api(`/api/v1/leagues/join/${joinCode}`, {
    body: {},
    cookie: player.cookie,
    method: "POST",
  });

const setupPaidPark = async (
  options: { entryFeeCents?: number; maxUnits?: number } = {}
) => {
  const { club, owner } = await setupClub();
  const players = await signUpAll(["Pia", "Quinn", "Rae", "Sam"]);
  const record = await createLeague(owner, club.id, {
    entryFeeCents: options.entryFeeCents ?? 2500,
    maxUnits: options.maxUnits ?? players.length,
    operationMode: "autonomous",
    roundsPerNight: 1,
    sessionFormat: "social_rotate",
    startTrigger: "on_full",
    timeZone: "America/Chicago",
  });
  const league = await leagueRow(record.id);
  if (!league) {
    throw new Error("Paid league was not created");
  }
  return { club, league, owner, players };
};

const memberFor = async (leagueId: string, userId: string) => {
  const [member] = await testDb()
    .select()
    .from(leagueRosterMember)
    .where(
      and(
        eq(leagueRosterMember.leagueId, leagueId),
        eq(leagueRosterMember.userId, userId)
      )
    );
  if (!member) {
    throw new Error("Roster member not found");
  }
  return member;
};

const paymentForMember = async (rosterMemberId: string) => {
  const [payment] = await testDb()
    .select()
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId));
  if (!payment) {
    throw new Error("Payment not found");
  }
  return payment;
};

const checkoutLeague = (
  player: TestUser,
  leagueId: string,
  body: Record<string, unknown> = {}
) =>
  api(
    `/api/v1/leagues/${leagueId}/checkout`,
    { body, cookie: player.cookie, method: "POST" },
    STRIPE_ENV
  );

const postPaidCheckout = (
  args: {
    amountTotal?: number;
    eventId?: string;
    intentId: string;
    leagueId: string;
    memberId: string;
    sessionId: string;
  },
  customEnv: typeof env = WEBHOOK_ENV
) =>
  postStripeWebhook(
    {
      data: {
        object: {
          amount_total: args.amountTotal ?? 2500,
          currency: "usd",
          id: args.sessionId,
          metadata: {
            kind: "league",
            league_id: args.leagueId,
            roster_member_id: args.memberId,
          },
          mode: "payment",
          payment_intent: args.intentId,
          payment_status: "paid",
        },
      },
      id: args.eventId ?? `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    },
    customEnv
  );

afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------------------

describe("Park player matchups", () => {
  it("lists my open and done matchups with league metadata and player flags", async () => {
    const { ana, context, matchup, record } = await loadAnaMatchup(
      await setupAutonomousPark()
    );

    const open = await loadMeMatchups(ana, "?status=open");
    expect(open).toHaveLength(1);
    const [item] = open;
    expect(item).toMatchObject({
      id: matchup?.id,
      joinCode: record.joinCode,
      leagueId: matchup?.leagueId,
      sessionId: matchup.sessionId,
      status: "scheduled",
      weekNumber: 1,
    });
    expect(item?.leagueName).toBeTruthy();
    expect(item?.canScore).toBe(true);
    expect(item?.canSchedule).toBe(true);
    expect(item?.canDispute).toBe(false);
    expect(item?.dueAt).toBeTruthy();
    expect(
      (item?.sideA.players.length ?? 0) + (item?.sideB.players.length ?? 0)
    ).toBe(4);
    expect(await loadMeMatchups(ana, "?status=done")).toEqual([]);

    const scorePath = `/api/v1/leagues/${matchup.leagueId}/sessions/${matchup.sessionId}/matchups/${matchup.id}/score`;
    const scored = await json<ScoreResponse>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 5 }] },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(scored.matchup.status).toBe("completed");

    const done = await loadMeMatchups(ana, "?status=done");
    expect(done.map((view) => view.id)).toEqual([matchup.id]);
    expect(done[0]).toMatchObject({
      canDispute: false,
      canSchedule: false,
      canScore: false,
      sideAScore: 11,
      sideBScore: 5,
      status: "completed",
    });
    expect(await loadMeMatchups(ana, "?status=open")).toEqual([]);

    const opponentDone = await loadMeMatchups(context.opponent, "?status=done");
    expect(opponentDone[0]).toMatchObject({ canDispute: true });
    const mateDone = await loadMeMatchups(context.mate, "?status=done");
    expect(mateDone[0]).toMatchObject({ canDispute: false });
  });

  it("schedules inside the week window, notifies opponents, and rejects other times", async () => {
    const { ana, matchup, opponent } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const outsider = await signUp("Zoe");
    const schedulePath = `/api/v1/leagues/${matchup.leagueId}/matchups/${matchup.id}/schedule`;

    const slot = Date.now() + 2 * DAY_MS;
    const scheduled = await json<{ matchup: PlayerMatchupView }>(
      await api(schedulePath, {
        body: { scheduledFor: slot },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(Date.parse(scheduled.matchup.scheduledFor ?? "")).toBe(slot);

    const [stored] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchup.id));
    expect(stored?.scheduledFor?.getTime()).toBe(slot);
    expect(stored?.scheduledByUserId).toBe(ana.id);

    const notes = await testDb()
      .select()
      .from(notification)
      .where(
        and(
          eq(notification.entityId, matchup.leagueId),
          eq(notification.title, "Matchup time updated"),
          eq(notification.userId, opponent.id)
        )
      );
    expect(notes.length).toBeGreaterThan(0);

    const dueAt = matchup.dueAt?.getTime() ?? 0;
    const tooLate = await json<ErrorBody>(
      await api(schedulePath, {
        body: { scheduledFor: dueAt + DAY_MS },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      422
    );
    expect(tooLate.code).toBe("SCHEDULE_OUT_OF_WINDOW");
    expect(tooLate.details?.dueAt).toBe(dueAt);

    const tooEarly = await json<ErrorBody>(
      await api(schedulePath, {
        body: { scheduledFor: Date.now() - DAY_MS },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      422
    );
    expect(tooEarly.code).toBe("SCHEDULE_OUT_OF_WINDOW");

    const cleared = await json<{ matchup: PlayerMatchupView }>(
      await api(schedulePath, {
        body: { scheduledFor: null },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(cleared.matchup.scheduledFor).toBeNull();

    const forbidden = await json<ErrorBody>(
      await api(schedulePath, {
        body: { scheduledFor: slot },
        cookie: outsider.cookie,
        method: "PATCH",
      }),
      403
    );
    expect(forbidden.code).toBe("FORBIDDEN");

    await testDb()
      .update(leagueSessionMatchup)
      .set({ status: "completed" })
      .where(eq(leagueSessionMatchup.id, matchup.id));
    const closed = await json<ErrorBody>(
      await api(schedulePath, {
        body: { scheduledFor: slot },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      409
    );
    expect(closed.code).toBe("MATCHUP_NOT_SCHEDULABLE");
  });

  it("attaches and deletes owned video or casting jobs within the video window", async () => {
    const { ana, matchup, opponent, owner } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const outsider = await signUp("Zoe");
    const base = `/api/v1/leagues/${matchup.leagueId}`;
    const videoPath = `${base}/matchups/${matchup.id}/video`;
    const db = testDb();

    const ownVideoId = createId();
    const otherVideoId = createId();
    const deletedVideoId = createId();
    await db.insert(video).values([
      {
        id: ownVideoId,
        muxPlaybackId: "pb_own",
        ownerUserId: ana.id,
        status: "ready",
        title: "Ana match",
      },
      {
        id: otherVideoId,
        ownerUserId: opponent.id,
        status: "ready",
        title: "Opponent match",
      },
      {
        id: deletedVideoId,
        ownerUserId: ana.id,
        status: "deleted",
        title: "Deleted video",
      },
    ]);

    const both = await json<ErrorBody>(
      await api(videoPath, {
        body: { castingJobId: "job", videoAssetId: ownVideoId },
        cookie: ana.cookie,
        method: "POST",
      }),
      400
    );
    expect(both.code).toBe("VALIDATION_ERROR");

    const notOwned = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: otherVideoId },
        cookie: ana.cookie,
        method: "POST",
      }),
      403
    );
    expect(notOwned.code).toBe("VIDEO_NOT_OWNED");

    const deleted = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: deletedVideoId },
        cookie: ana.cookie,
        method: "POST",
      }),
      422
    );
    expect(deleted.code).toBe("VIDEO_NOT_AVAILABLE");

    const missing = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: "missing-video" },
        cookie: ana.cookie,
        method: "POST",
      }),
      422
    );
    expect(missing.code).toBe("VIDEO_NOT_AVAILABLE");

    const outsiderAttach = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: ownVideoId },
        cookie: outsider.cookie,
        method: "POST",
      }),
      403
    );
    expect(outsiderAttach.code).toBe("FORBIDDEN");

    const attached = await json<{ matchup: PlayerMatchupView }>(
      await api(videoPath, {
        body: { videoAssetId: ownVideoId },
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(attached.matchup.video).toEqual({
      id: ownVideoId,
      playbackId: "pb_own",
      status: "ready",
    });
    const listed = await loadMeMatchups(ana);
    expect(listed[0]?.video?.id).toBe(ownVideoId);

    // A participant who didn't attach the current video cannot replace it.
    const replaceOther = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: otherVideoId },
        cookie: opponent.cookie,
        method: "POST",
      }),
      403
    );
    expect(replaceOther).toMatchObject({
      code: "FORBIDDEN",
      message:
        "Only a manager or the player who attached the video can replace it",
    });

    const ownJobId = createId();
    const otherJobId = createId();
    await db.insert(castingJob).values([
      {
        id: ownJobId,
        requestedHours: 1,
        requesterUserId: ana.id,
        startsAt: new Date(Date.now() + DAY_MS),
        status: "requested",
      },
      {
        id: otherJobId,
        requestedHours: 1,
        requesterUserId: opponent.id,
        startsAt: new Date(Date.now() + DAY_MS),
        status: "requested",
      },
    ]);

    const otherJob = await json<ErrorBody>(
      await api(videoPath, {
        body: { castingJobId: otherJobId },
        cookie: ana.cookie,
        method: "POST",
      }),
      403
    );
    expect(otherJob.code).toBe("CASTING_JOB_NOT_OWNED");

    const missingJob = await json<ErrorBody>(
      await api(videoPath, {
        body: { castingJobId: "missing-job" },
        cookie: ana.cookie,
        method: "POST",
      }),
      422
    );
    expect(missingJob.code).toBe("CASTING_JOB_NOT_FOUND");

    const attachedJob = await json<{ matchup: PlayerMatchupView }>(
      await api(videoPath, {
        body: { castingJobId: ownJobId },
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(attachedJob.matchup.castingJobId).toBe(ownJobId);
    expect(attachedJob.matchup.video).toBeNull();

    const deleteForbidden = await json<ErrorBody>(
      await api(videoPath, {
        cookie: outsider.cookie,
        method: "DELETE",
      }),
      403
    );
    expect(deleteForbidden.code).toBe("FORBIDDEN");

    // A participant who didn't attach the video (here the opponent) cannot
    // clear the owner's evidence.
    const deleteOther = await json<ErrorBody>(
      await api(videoPath, {
        cookie: opponent.cookie,
        method: "DELETE",
      }),
      403
    );
    expect(deleteOther.code).toBe("FORBIDDEN");

    const removed = await json<{ matchup: PlayerMatchupView }>(
      await api(videoPath, {
        cookie: ana.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(removed.matchup.castingJobId).toBeNull();
    expect(removed.matchup.video).toBeNull();

    await testDb()
      .update(leagueSessionMatchup)
      .set({ castingJobId: null, dueAt: new Date(Date.now() - 8 * DAY_MS) })
      .where(eq(leagueSessionMatchup.id, matchup.id));
    const expired = await json<ErrorBody>(
      await api(videoPath, {
        body: { videoAssetId: ownVideoId },
        cookie: ana.cookie,
        method: "POST",
      }),
      409
    );
    expect(expired.code).toBe("VIDEO_WINDOW_CLOSED");

    const managerExpired = await json<ErrorBody>(
      await api(`${base}/matchups/${matchup.id}/video`, {
        body: { videoAssetId: ownVideoId },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(managerExpired.code).toBe("VIDEO_WINDOW_CLOSED");

    const managerVideoId = createId();
    await testDb().insert(video).values({
      id: managerVideoId,
      muxPlaybackId: "pb_manager",
      ownerUserId: owner.id,
      status: "ready",
      title: "Manager match",
    });
    await testDb()
      .update(leagueSessionMatchup)
      .set({ dueAt: new Date(Date.now() + DAY_MS) })
      .where(eq(leagueSessionMatchup.id, matchup.id));
    const managerAttach = await json<{ matchup: PlayerMatchupView }>(
      await api(`${base}/matchups/${matchup.id}/video`, {
        body: { videoAssetId: managerVideoId },
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(managerAttach.matchup.video?.id).toBe(managerVideoId);
    const managerDelete = await json<{ matchup: PlayerMatchupView }>(
      await api(`${base}/matchups/${matchup.id}/video`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(managerDelete.matchup.video).toBeNull();
  });

  it("CAS-scores as a player, blocks ALREADY_SCORED, and limits disputes to the other side within 48 hours", async () => {
    const { ana, matchup, mate, opponent, owner } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const outsider = await signUp("Zoe");
    const base = `/api/v1/leagues/${matchup.leagueId}`;
    const scorePath = `${base}/sessions/${matchup.sessionId}/matchups/${matchup.id}/score`;
    const disputePath = `${base}/matchups/${matchup.id}/dispute`;

    const outsiderScore = await json<ErrorBody>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 5 }] },
        cookie: outsider.cookie,
        method: "PATCH",
      }),
      403
    );
    expect(outsiderScore.code).toBe("FORBIDDEN");

    const invalid = await json<ErrorBody>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 10 }] },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      422
    );
    expect(invalid.code).toBe("INVALID_SCORE");
    expect(invalid.details?.index).toBe(0);
    expect(invalid.details?.reason).toBeTruthy();

    const scored = await json<ScoreResponse>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 5 }] },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(scored.matchup).toMatchObject({
      reportedByUserId: ana.id,
      scoredByUserId: ana.id,
      sideA: { score: 11 },
      sideB: { score: 5 },
      status: "completed",
      winnerSide: "a",
    });
    expect(scored.matchup.reportedAt).toBeTruthy();
    expect(scored.standingsPreview.length).toBeGreaterThan(0);

    const already = await json<ErrorBody>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 5 }] },
        cookie: opponent.cookie,
        method: "PATCH",
      }),
      409
    );
    expect(already.code).toBe("ALREADY_SCORED");

    const ownDispute = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "I disagree with myself" },
        cookie: ana.cookie,
        method: "POST",
      }),
      403
    );
    expect(ownDispute.code).toBe("CANNOT_DISPUTE_OWN_SCORE");

    const mateDispute = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "Same side" },
        cookie: mate.cookie,
        method: "POST",
      }),
      403
    );
    expect(mateDispute.code).toBe("CANNOT_DISPUTE_OWN_SCORE");

    const outsiderDispute = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "Not my match" },
        cookie: outsider.cookie,
        method: "POST",
      }),
      403
    );
    expect(outsiderDispute.code).toBe("FORBIDDEN");

    const emptyReason = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "   " },
        cookie: opponent.cookie,
        method: "POST",
      }),
      400
    );
    expect(emptyReason.code).toBe("VALIDATION_ERROR");

    const disputed = await json<{ matchup: PlayerMatchupView }>(
      await api(disputePath, {
        body: { reason: "Score was 11-9" },
        cookie: opponent.cookie,
        method: "POST",
      }),
      200
    );
    expect(disputed.matchup.status).toBe("disputed");
    const [disputedRow] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchup.id));
    expect(disputedRow).toMatchObject({
      disputeReason: "Score was 11-9",
      disputedByUserId: opponent.id,
      status: "disputed",
    });

    const notes = await testDb()
      .select()
      .from(notification)
      .where(
        and(
          eq(notification.entityId, matchup.leagueId),
          eq(notification.title, "Matchup score disputed")
        )
      );
    const recipients = new Set(notes.map((row) => row.userId));
    expect(recipients.has(owner.id)).toBe(true);
    expect(recipients.has(ana.id)).toBe(true);
    expect(recipients.has(mate.id)).toBe(true);

    const industry = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "Again" },
        cookie: opponent.cookie,
        method: "POST",
      }),
      409
    );
    expect(industry.code).toBe("MATCHUP_NOT_DISPUTABLE");

    const playerRescore = await json<ErrorBody>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 9 }] },
        cookie: mate.cookie,
        method: "PATCH",
      }),
      409
    );
    expect(playerRescore.code).toBe("MATCHUP_DISPUTED");

    const resolved = await json<ScoreResponse>(
      await api(scorePath, {
        body: { games: [{ a: 11, b: 9 }] },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(resolved.matchup).toMatchObject({
      sideA: { score: 11 },
      sideB: { score: 9 },
      status: "completed",
    });
    const [resolvedRow] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchup.id));
    expect(resolvedRow).toMatchObject({
      disputeReason: null,
      disputedByUserId: null,
      status: "completed",
    });

    await testDb()
      .update(leagueSessionMatchup)
      .set({ reportedAt: new Date(Date.now() - 49 * HOUR_MS) })
      .where(eq(leagueSessionMatchup.id, matchup.id));
    const lateDispute = await json<ErrorBody>(
      await api(disputePath, {
        body: { reason: "Too late" },
        cookie: opponent.cookie,
        method: "POST",
      }),
      409
    );
    expect(lateDispute.code).toBe("DISPUTE_WINDOW_CLOSED");
  });

  it("skips an open week, undoes it, and rejects closed or already-scored weeks", async () => {
    const { ana, matchup, opponent } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const outsider = await signUp("Zoe");
    const base = `/api/v1/leagues/${matchup.leagueId}`;

    const notOpen = await json<ErrorBody>(
      await api(`${base}/weeks/2/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      409
    );
    expect(notOpen.code).toBe("WEEK_NOT_OPEN");

    const notOnRoster = await json<ErrorBody>(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: outsider.cookie,
        method: "POST",
      }),
      403
    );
    expect(notOnRoster.code).toBe("NOT_ON_ROSTER");

    const skipped = await json<{
      skipped: boolean;
      undid: boolean;
      voidedMatchupIds: string[];
      weekNumber: number;
    }>(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(skipped).toEqual({
      skipped: true,
      undid: false,
      voidedMatchupIds: [matchup.id],
      weekNumber: 1,
    });

    const skippedBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`, { cookie: ana.cookie }),
      200
    );
    expect(
      skippedBoard.weeks.find((week) => week.sessionId === matchup.sessionId)
        ?.viewerSkipped
    ).toBe(true);
    const anonymousBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`),
      200
    );
    expect(
      anonymousBoard.weeks.find((week) => week.sessionId === matchup.sessionId)
        ?.viewerSkipped
    ).toBe(false);

    const checkIns = await testDb()
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, matchup.sessionId),
          eq(leagueCheckIn.userId, ana.id)
        )
      );
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ method: "self", status: "withdrawn" });

    const [voided] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchup.id));
    expect(voided?.status).toBe("void");

    expect(await loadMeMatchups(opponent)).toEqual([]);
    const skipNotes = await testDb()
      .select()
      .from(notification)
      .where(
        and(
          eq(notification.entityId, matchup.leagueId),
          eq(notification.title, "Opponent skipped this week"),
          eq(notification.userId, opponent.id)
        )
      );
    expect(skipNotes.length).toBeGreaterThan(0);

    const undone = await json<{
      skipped: boolean;
      undid: boolean;
      restoredMatchupIds: string[];
      weekNumber: number;
    }>(
      await api(`${base}/weeks/1/skip`, {
        body: { undo: true },
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(undone).toEqual({
      restoredMatchupIds: [matchup.id],
      skipped: false,
      undid: true,
      weekNumber: 1,
    });
    const restoredBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`, { cookie: ana.cookie }),
      200
    );
    expect(
      restoredBoard.weeks.find((week) => week.sessionId === matchup.sessionId)
        ?.viewerSkipped
    ).toBe(false);
    const restored = await testDb()
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, matchup.sessionId),
          eq(leagueCheckIn.userId, ana.id)
        )
      );
    expect(restored).toEqual([]);
    const [reopened] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchup.id));
    expect(reopened?.status).toBe("scheduled");

    const notUndoable = await json<ErrorBody>(
      await api(`${base}/weeks/1/skip`, {
        body: { undo: true },
        cookie: ana.cookie,
        method: "POST",
      }),
      409
    );
    expect(notUndoable.code).toBe("WEEK_NOT_UNDOABLE");

    const scored = await json<ScoreResponse>(
      await api(
        `${base}/sessions/${matchup.sessionId}/matchups/${matchup.id}/score`,
        {
          body: { games: [{ a: 11, b: 5 }] },
          cookie: ana.cookie,
          method: "PATCH",
        }
      ),
      200
    );
    expect(scored.matchup.status).toBe("completed");
    const alreadyScored = await json<ErrorBody>(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      409
    );
    expect(alreadyScored.code).toBe("WEEK_ALREADY_SCORED");
  });

  it("restores prior check-in state and leaves manager-voided matchups void on skip undo", async () => {
    const park = await loadAnaMatchup(await setupAutonomousPark());
    const { ana, matchup, mate, opponent, players } = park;
    const fourth = players.find(
      (player) =>
        player.id !== ana.id &&
        player.id !== mate.id &&
        player.id !== opponent.id
    );
    if (!fourth) {
      throw new Error("Expected a fourth player");
    }
    const base = `/api/v1/leagues/${matchup.leagueId}`;
    const db = testDb();
    const priorAt = new Date(Date.now() - 5 * 60_000);
    await db.insert(leagueCheckIn).values({
      availableFromRound: 0,
      checkedInAt: priorAt,
      checkedInByUserId: ana.id,
      createdAt: priorAt,
      divisionId: null,
      id: createId(),
      late: false,
      leagueId: matchup.leagueId,
      method: "qr",
      sessionId: matchup.sessionId,
      status: "checked_in",
      teamId: null,
      updatedAt: priorAt,
      userId: ana.id,
    });
    const managerVoided = await insertMatchup({
      leagueId: matchup.leagueId,
      roundNumber: 2,
      sessionId: matchup.sessionId,
      sideA: [ana.id, mate.id],
      sideB: [opponent.id, fourth.id],
      status: "void",
    });

    const skipped = await json<{ voidedMatchupIds: string[] }>(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(skipped.voidedMatchupIds).toEqual([matchup.id]);
    const [afterSkip] = await db
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, managerVoided));
    expect(afterSkip?.status).toBe("void");

    // Repeating the skip is idempotent and keeps the undo provenance intact.
    const repeated = await json<{ voidedMatchupIds: string[] }>(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(repeated.voidedMatchupIds).toEqual([matchup.id]);

    const undone = await json<{ restoredMatchupIds: string[] }>(
      await api(`${base}/weeks/1/skip`, {
        body: { undo: true },
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    expect(undone.restoredMatchupIds).toEqual([matchup.id]);
    const checkIns = await db
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, matchup.sessionId),
          eq(leagueCheckIn.userId, ana.id)
        )
      );
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({
      checkedInByUserId: ana.id,
      method: "qr",
      skipJson: null,
      status: "checked_in",
    });
    expect(checkIns[0]?.checkedInAt?.getTime()).toBe(priorAt.getTime());
    const restored = await db
      .select()
      .from(leagueSessionMatchup)
      .where(inArray(leagueSessionMatchup.id, [matchup.id, managerVoided]));
    expect(restored.find((row) => row.id === matchup.id)?.status).toBe(
      "scheduled"
    );
    expect(restored.find((row) => row.id === managerVoided)?.status).toBe(
      "void"
    );
  });

  it("preserves manager-withdrawn check-in provenance across skip and undo", async () => {
    const { ana, matchup, owner } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const base = `/api/v1/leagues/${matchup.leagueId}`;
    const db = testDb();
    const withdrawnAt = new Date(Date.now() - 10 * 60_000);
    await db.insert(leagueCheckIn).values({
      availableFromRound: 0,
      checkedInAt: withdrawnAt,
      checkedInByUserId: owner.id,
      createdAt: withdrawnAt,
      divisionId: null,
      id: createId(),
      late: false,
      leagueId: matchup.leagueId,
      method: "tap",
      sessionId: matchup.sessionId,
      status: "withdrawn",
      teamId: null,
      updatedAt: withdrawnAt,
      userId: ana.id,
    });

    await json(
      await api(`${base}/weeks/1/skip`, {
        body: {},
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    const [duringSkip] = await db
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, matchup.sessionId),
          eq(leagueCheckIn.userId, ana.id)
        )
      );
    expect(duringSkip).toMatchObject({
      checkedInByUserId: owner.id,
      method: "tap",
      status: "withdrawn",
    });
    expect(duringSkip?.checkedInAt?.getTime()).toBe(withdrawnAt.getTime());
    expect(duringSkip?.skipJson).not.toBeNull();

    await json(
      await api(`${base}/weeks/1/skip`, {
        body: { undo: true },
        cookie: ana.cookie,
        method: "POST",
      }),
      200
    );
    const [afterUndo] = await db
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, matchup.sessionId),
          eq(leagueCheckIn.userId, ana.id)
        )
      );
    expect(afterUndo).toMatchObject({
      checkedInByUserId: owner.id,
      method: "tap",
      skipJson: null,
      status: "withdrawn",
    });
    expect(afterUndo?.checkedInAt?.getTime()).toBe(withdrawnAt.getTime());
  });

  it("blocks skip undo after the week closes and when no skip was recorded", async () => {
    const { ana: anaOne, matchup: matchupOne } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const baseOne = `/api/v1/leagues/${matchupOne.leagueId}`;
    await testDb()
      .update(leagueSessionMatchup)
      .set({ dueAt: new Date(Date.now() - DAY_MS) })
      .where(eq(leagueSessionMatchup.id, matchupOne.id));
    await json(
      await api(`${baseOne}/weeks/1/skip`, {
        body: {},
        cookie: anaOne.cookie,
        method: "POST",
      }),
      200
    );
    const closed = await json<ErrorBody>(
      await api(`${baseOne}/weeks/1/skip`, {
        body: { undo: true },
        cookie: anaOne.cookie,
        method: "POST",
      }),
      409
    );
    expect(closed.code).toBe("WEEK_CLOSED");

    const { ana: anaTwo, matchup: matchupTwo } = await loadAnaMatchup(
      await setupAutonomousPark()
    );
    const baseTwo = `/api/v1/leagues/${matchupTwo.leagueId}`;
    await testDb()
      .update(leagueSessionMatchup)
      .set({ status: "void" })
      .where(eq(leagueSessionMatchup.id, matchupTwo.id));
    const notSkipped = await json<ErrorBody>(
      await api(`${baseTwo}/weeks/1/skip`, {
        body: { undo: true },
        cookie: anaTwo.cookie,
        method: "POST",
      }),
      409
    );
    expect(notSkipped.code).toBe("WEEK_NOT_SKIPPED");
  });

  it("excludes disputed and void matchups from live standings until a manager rescores", async () => {
    const { ana, matchup, mate, opponent, owner, players, view } =
      await loadAnaMatchup(await setupAutonomousPark());
    const base = `/api/v1/leagues/${matchup.leagueId}`;
    const scorePath = `${base}/sessions/${matchup.sessionId}/matchups/${matchup.id}/score`;
    const standingsUrl = `${base}/standings`;
    const anaOnSideA = view.sideA.players.some((p) => p.userId === ana.id);
    const winGames = (loser: number) =>
      anaOnSideA ? [{ a: 11, b: loser }] : [{ a: loser, b: 11 }];

    await json<ScoreResponse>(
      await api(scorePath, {
        body: { games: winGames(5) },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );

    const live = await json<ManagerStandingsResponse>(
      await api(standingsUrl, { cookie: owner.cookie }),
      200
    );
    expect(live.live).toBe(true);
    expect(rowOf(live.standings, ana.id)).toMatchObject({
      matchesWon: 1,
      pointsAgainst: 5,
      pointsFor: 11,
    });
    expect(rowOf(live.standings, mate.id)).toMatchObject({ matchesWon: 1 });
    expect(rowOf(live.standings, opponent.id)).toMatchObject({
      matchesLost: 1,
      pointsFor: 5,
    });

    await json(
      await api(`${base}/matchups/${matchup.id}/dispute`, {
        body: { reason: "Opponent was out of rotation" },
        cookie: opponent.cookie,
        method: "POST",
      }),
      200
    );
    const disputed = await json<ManagerStandingsResponse>(
      await api(standingsUrl, { cookie: owner.cookie }),
      200
    );
    expect(disputed.live).toBe(true);
    for (const player of players) {
      expect(rowOf(disputed.standings, player.id)).toMatchObject({
        matchesLost: 0,
        matchesWon: 0,
        pointsFor: 0,
      });
    }

    const recomputed = await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(rowOf(recomputed.standings, ana.id)).toMatchObject({
      matchesWon: 0,
      pointsFor: 0,
    });

    await json<ScoreResponse>(
      await api(scorePath, {
        body: { games: winGames(9) },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    const resolved = await json<ManagerStandingsResponse>(
      await api(standingsUrl, { cookie: owner.cookie }),
      200
    );
    expect(rowOf(resolved.standings, ana.id)).toMatchObject({
      matchesWon: 1,
      pointsFor: 11,
    });

    const voided = await json<{ matchupId: string; status: string }>(
      await api(
        `${base}/sessions/${matchup.sessionId}/matchups/${matchup.id}?force=1`,
        {
          cookie: owner.cookie,
          method: "DELETE",
        }
      ),
      200
    );
    expect(voided).toEqual({ matchupId: matchup.id, status: "void" });
    const afterVoid = await json<ManagerStandingsResponse>(
      await api(standingsUrl, { cookie: owner.cookie }),
      200
    );
    expect(rowOf(afterVoid.standings, ana.id)).toMatchObject({
      matchesWon: 0,
      pointsFor: 0,
    });
  });

  it("serves session matchups grouped by week for autonomous leagues and legacy rows for staffed leagues", async () => {
    const park = await setupAutonomousPark();
    const [matchup] = park.matchups;
    if (!matchup) {
      throw new Error("Expected a generated matchup");
    }
    const outsider = await signUp("Zoe");
    const base = `/api/v1/leagues/${matchup.leagueId}`;

    const managerBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`, { cookie: park.owner.cookie }),
      200
    );
    expect(managerBoard.matchups).toHaveLength(park.matchups.length);
    expect(park.matchups.length).toBeGreaterThan(1);
    expect(managerBoard.weeks).toHaveLength(1);
    const [managerWeek] = managerBoard.weeks;
    expect(managerWeek).toMatchObject({
      sessionId: matchup.sessionId,
      status: "active",
      weekNumber: 1,
    });
    expect(managerWeek?.dueAt).toBeTruthy();
    expect(managerWeek?.matchups).toHaveLength(park.matchups.length);
    expect(managerBoard.matchups[0]?.canScore).toBe(true);
    expect(managerBoard.matchups[0]?.sideA.players).toHaveLength(2);
    expect(managerBoard.matchups[0]?.sideB.players).toHaveLength(2);

    const publicBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`),
      200
    );
    expect(publicBoard.matchups[0]).toMatchObject({
      canDispute: false,
      canSchedule: false,
      canScore: false,
    });
    const outsiderBoard = await json<AutonomousMatchupsResponse>(
      await api(`${base}/matchups`, { cookie: outsider.cookie }),
      200
    );
    expect(outsiderBoard.matchups[0]?.canScore).toBe(false);

    const { club, owner } = await setupClub();
    const staffed = await createLeague(owner, club.id, {
      name: "Staffed League",
      sessionFormat: "social_rotate",
    });
    const now = new Date();
    const teamA = createId();
    const teamB = createId();
    await testDb()
      .insert(leagueTeam)
      .values([
        {
          active: true,
          captainUserId: owner.id,
          createdAt: now,
          id: teamA,
          leagueId: staffed.id,
          name: "Staff A",
          updatedAt: now,
        },
        {
          active: true,
          captainUserId: owner.id,
          createdAt: now,
          id: teamB,
          leagueId: staffed.id,
          name: "Staff B",
          updatedAt: now,
        },
      ]);
    await testDb().insert(leagueMatchup).values({
      awayTeamId: teamB,
      homeTeamId: teamA,
      id: createId(),
      leagueId: staffed.id,
      weekNumber: 1,
    });
    const legacy = await json<{
      matchups: { homeTeamId: string }[];
      weeks?: unknown;
    }>(await api(`/api/v1/leagues/${staffed.id}/matchups`), 200);
    expect(legacy.weeks).toBeUndefined();
    expect(legacy.matchups).toHaveLength(1);
    expect(legacy.matchups[0]?.homeTeamId).toBe(teamA);
  });
});

// ---------------------------------------------------------------------------

describe("Park paid checkout, webhooks, and refunds", () => {
  // oxlint-disable-next-line complexity -- one flow validates every checkout precondition and create path.
  it("validates checkout preconditions and creates a 10% fee session with mocked Stripe", async () => {
    const { club, league, owner, players } = await setupPaidPark();
    const [pia, quinn] = players as [TestUser, TestUser, TestUser, TestUser];
    const base = `/api/v1/leagues/${league.id}`;
    const stray = await signUp("Stray Player");

    const notConfigured = await json<ErrorBody>(
      await api(
        `${base}/checkout`,
        { body: {}, cookie: pia.cookie, method: "POST" },
        { ...env, STRIPE_SECRET_KEY: "" }
      ),
      503
    );
    expect(notConfigured.code).toBe("STRIPE_NOT_CONFIGURED");

    const joined = await json<{
      checkoutRequired?: boolean;
      member: { paymentStatus: string };
    }>(await joinLeague(pia, league.joinCode), 201);
    expect(joined.checkoutRequired).toBe(true);
    expect(joined.member.paymentStatus).toBe("pending");

    const notReady = await json<ErrorBody>(
      await checkoutLeague(pia, league.id),
      409
    );
    expect(notReady.code).toBe("PAYMENTS_NOT_READY");

    await makeOrgStripeReady(club.id);

    const notOnRoster = await json<ErrorBody>(
      await checkoutLeague(stray, league.id),
      409
    );
    expect(notOnRoster.code).toBe("NOT_ON_ROSTER");

    const free = await createLeague(owner, club.id, {
      entryFeeCents: 0,
      name: "Free Park League",
      operationMode: "autonomous",
      sessionFormat: "social_rotate",
    });
    const notRequired = await json<ErrorBody>(
      await checkoutLeague(pia, free.id),
      409
    );
    expect(notRequired.code).toBe("PAYMENT_NOT_REQUIRED");

    const staffed = await createLeague(owner, club.id, {
      entryFeeCents: 2500,
      name: "Staffed Fee League",
      sessionFormat: "social_rotate",
    });
    const notAutonomous = await json<ErrorBody>(
      await checkoutLeague(pia, staffed.id),
      409
    );
    expect(notAutonomous.code).toBe("LEAGUE_NOT_AUTONOMOUS");

    const { calls } = installStripeMock();
    const before = Date.now();
    const checkout = await json<{ checkoutUrl: string }>(
      await checkoutLeague(pia, league.id, {
        returnTo: `rallycaststv://leagues/${league.id}`,
      }),
      201
    );
    expect(checkout.checkoutUrl).toBe("https://checkout.stripe.test/league_1");

    const member = await memberFor(league.id, pia.id);
    const stripeCall = calls.find(
      (call) => call.url === "https://api.stripe.com/v1/checkout/sessions"
    );
    expect(stripeCall).toBeTruthy();
    expect(stripeCall?.headers.Authorization).toBe("Bearer sk_test_value");
    expect(stripeCall?.headers["Idempotency-Key"]).toMatch(
      new RegExp(`^league-checkout/${member.id}/\\d+/[0-9a-f]{16}$`, "u")
    );
    const params = stripeCall?.body;
    expect(params?.get("mode")).toBe("payment");
    expect(params?.get("payment_method_types[0]")).toBe("card");
    expect(params?.get("line_items[0][price_data][unit_amount]")).toBe("2500");
    expect(params?.get("line_items[0][price_data][currency]")).toBe("usd");
    expect(params?.get("line_items[0][price_data][product_data][name]")).toBe(
      league.name
    );
    expect(params?.get("line_items[0][quantity]")).toBe("1");
    expect(params?.get("payment_intent_data[application_fee_amount]")).toBe(
      "250"
    );
    expect(params?.get("payment_intent_data[transfer_data][destination]")).toBe(
      "acct_test_club"
    );
    expect(params?.get("metadata[kind]")).toBe("league");
    expect(params?.get("metadata[league_id]")).toBe(league.id);
    expect(params?.get("metadata[roster_member_id]")).toBe(member.id);
    expect(params?.get("success_url")).toBe(
      `rallycaststv://leagues/${league.id}?checkout=success`
    );
    expect(params?.get("cancel_url")).toBe(
      `rallycaststv://leagues/${league.id}?checkout=cancel`
    );
    expect(Number(params?.get("expires_at"))).toBeGreaterThanOrEqual(
      Math.floor(before / 1000) + 30 * 60
    );

    const payment = await paymentForMember(member.id);
    expect(payment).toMatchObject({
      amountCents: 2500,
      applicationFeeCents: 250,
      currency: "usd",
      leagueId: league.id,
      organizationId: club.id,
      status: "pending",
      stripeCheckoutSessionId: "cs_test_league_1",
      userId: pia.id,
    });
    expect(payment.expiresAt?.getTime()).toBeGreaterThanOrEqual(
      before + 29 * 60 * 1000
    );
    // Expiry is derived from the idempotency bucket, so it can sit up to one
    // bucket beyond the 30-minute hold plus the Stripe cushion.
    expect(payment.expiresAt?.getTime()).toBeLessThanOrEqual(
      Date.now() + 37 * 60 * 1000
    );

    // A second checkout reuses the pending payment row.
    await json(await checkoutLeague(pia, league.id), 201);
    const payments = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.rosterMemberId, member.id));
    expect(payments).toHaveLength(1);
    expect(payments[0]?.stripeCheckoutSessionId).toBe("cs_test_league_2");
    expect(quinn.id).toBeTruthy();
  });

  it("confirms a paid entry via signed webhook, advances the league, and rejects repeat payment", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia, quinn, rae, sam] = players as [
      TestUser,
      TestUser,
      TestUser,
      TestUser,
    ];
    await makeOrgStripeReady(club.id);
    const { calls } = installStripeMock();
    for (const player of [pia, quinn, rae, sam]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- join order matches roster capacity
      await json(await joinLeague(player, league.joinCode), 201);
    }
    await testDb()
      .update(leagueRosterMember)
      .set({ paymentStatus: "paid" })
      .where(
        and(
          eq(leagueRosterMember.leagueId, league.id),
          inArray(leagueRosterMember.userId, [pia.id, quinn.id, rae.id])
        )
      );

    const checkout = await json<{ checkoutUrl: string }>(
      await checkoutLeague(sam, league.id),
      201
    );
    expect(checkout.checkoutUrl).toBe("https://checkout.stripe.test/league_1");
    const samMember = await memberFor(league.id, sam.id);
    const payment = await paymentForMember(samMember.id);
    const beforePayment = await leagueRow(league.id);
    expect(beforePayment?.status).toBe("recruiting");

    const webhook = await postStripeWebhook({
      data: {
        object: {
          amount_total: 2500,
          currency: "usd",
          id: "cs_test_league_1",
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: samMember.id,
          },
          mode: "payment",
          payment_intent: "pi_test_sam",
          payment_status: "paid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    expect(webhook.status).toBe(202);

    const [paidPayment] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, payment.id));
    expect(paidPayment?.status).toBe("succeeded");
    expect(paidPayment?.stripePaymentIntentId).toBe("pi_test_sam");
    expect(paidPayment?.paidAt).toBeTruthy();

    const [paidMember] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, samMember.id));
    expect(paidMember?.paymentStatus).toBe("paid");

    const started = await leagueRow(league.id);
    expect(started?.status).toBe("active");
    expect(started?.startedAt).toBeTruthy();
    expect(started?.currentWeek).toBe(1);
    const sessions = await testDb()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, league.id));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ status: "active", weekNumber: 1 });
    const matchups = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.leagueId, league.id));
    expect(matchups.length).toBeGreaterThan(0);

    const alreadyPaid = await json<ErrorBody>(
      await checkoutLeague(sam, league.id),
      409
    );
    expect(alreadyPaid.code).toBe("ALREADY_PAID");

    // A completed event for a superseded session is refunded as an orphan and
    // leaves the live payment row untouched.
    const orphaned = await postStripeWebhook({
      data: {
        object: {
          amount_total: 2500,
          currency: "usd",
          id: "cs_test_league_other",
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: samMember.id,
          },
          mode: "payment",
          payment_intent: "pi_other",
          payment_status: "paid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    expect(orphaned.status).toBe(202);
    const orphanRefund = calls.find(
      (call) => call.url === "https://api.stripe.com/v1/refunds"
    );
    expect(orphanRefund?.headers["Idempotency-Key"]).toBe(
      `league-refund/${payment.id}/pi_other`
    );
    expect(orphanRefund?.body.get("payment_intent")).toBe("pi_other");
    expect(orphanRefund?.body.get("refund_application_fee")).toBe("true");
    expect(orphanRefund?.body.get("reverse_transfer")).toBe("true");
    const [stillPaid] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, payment.id));
    expect(stillPaid?.status).toBe("succeeded");
    expect(stillPaid?.stripePaymentIntentId).toBe("pi_test_sam");
    expect(stillPaid?.stripeRefundId).toBeNull();

    // An unpaid / non-paid status is ignored too.
    const unpaid = await postStripeWebhook({
      data: {
        object: {
          amount_total: 2500,
          currency: "usd",
          id: "cs_test_league_1",
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: samMember.id,
          },
          mode: "payment",
          payment_intent: "pi_unpaid",
          payment_status: "unpaid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    expect(unpaid.status).toBe(202);
  });

  it("releases the roster spot on checkout expiry webhooks and hold-expiry backstop", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia, quinn] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await joinLeague(quinn, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    await json(await checkoutLeague(quinn, league.id), 201);
    const held = await leagueRow(league.id);
    expect(held?.currentUnits).toBe(2);

    const piaMember = await memberFor(league.id, pia.id);
    const quinnMember = await memberFor(league.id, quinn.id);
    const piaPayment = await paymentForMember(piaMember.id);
    const quinnPayment = await paymentForMember(quinnMember.id);

    // Expiry for a session that is no longer the live attempt changes nothing.
    await postStripeWebhook({
      data: {
        object: {
          id: "cs_test_league_superseded",
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: piaMember.id,
          },
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.expired",
    });
    const [stillPending] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, piaPayment.id));
    expect(stillPending?.status).toBe("pending");
    const [stillActive] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, piaMember.id));
    expect(stillActive?.active).toBe(true);
    const stillHeld = await leagueRow(league.id);
    expect(stillHeld?.currentUnits).toBe(2);

    const expiredEvent = await postStripeWebhook({
      data: {
        object: {
          id: piaPayment.stripeCheckoutSessionId,
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: piaMember.id,
          },
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.expired",
    });
    expect(expiredEvent.status).toBe(202);

    const [expiredPayment] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, piaPayment.id));
    expect(expiredPayment?.status).toBe("expired");
    const [releasedMember] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, piaMember.id));
    expect(releasedMember?.active).toBe(false);
    const afterExpiry = await leagueRow(league.id);
    expect(afterExpiry?.currentUnits).toBe(1);

    const afterRelease = await json<ErrorBody>(
      await checkoutLeague(pia, league.id),
      409
    );
    expect(afterRelease.code).toBe("NOT_ON_ROSTER");

    // Hold-expiry backstop releases pending holds older than the grace window.
    const released = await expireLeagueCheckoutHoldsForLeague(
      testDb(),
      league.id,
      new Date(Date.now() + 36 * 60 * 1000)
    );
    expect(released).toBe(1);
    const [quinnPaymentRow] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, quinnPayment.id));
    expect(quinnPaymentRow?.status).toBe("expired");
    const [quinnRow] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, quinnMember.id));
    expect(quinnRow?.active).toBe(false);
    const afterBackstop = await leagueRow(league.id);
    expect(afterBackstop?.currentUnits).toBe(0);
  });

  it("refunds a paid entry when leaving before start and rejects leaving after start", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    const base = `/api/v1/leagues/${league.id}`;
    await makeOrgStripeReady(club.id);
    const { calls } = installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const piaMember = await memberFor(league.id, pia.id);
    await postStripeWebhook({
      data: {
        object: {
          amount_total: 2500,
          currency: "usd",
          id: "cs_test_league_1",
          metadata: {
            kind: "league",
            league_id: league.id,
            roster_member_id: piaMember.id,
          },
          mode: "payment",
          payment_intent: "pi_test_leave",
          payment_status: "paid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    const member = await memberFor(league.id, pia.id);
    const payment = await paymentForMember(member.id);
    expect(payment.status).toBe("succeeded");

    const left = await json<{
      left: boolean;
      memberId: string;
      refunded: boolean;
    }>(
      await api(
        `${base}/leave`,
        { body: {}, cookie: pia.cookie, method: "POST" },
        STRIPE_ENV
      ),
      200
    );
    expect(left).toEqual({ left: true, memberId: member.id, refunded: true });

    const refundCall = calls.find(
      (call) => call.url === "https://api.stripe.com/v1/refunds"
    );
    expect(refundCall).toBeTruthy();
    expect(refundCall?.headers["Idempotency-Key"]).toBe(
      `league-refund/${payment.id}/pi_test_leave`
    );
    expect(refundCall?.body.get("payment_intent")).toBe("pi_test_leave");
    expect(refundCall?.body.get("refund_application_fee")).toBe("true");
    expect(refundCall?.body.get("reverse_transfer")).toBe("true");

    const [refunded] = await testDb()
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, payment.id));
    expect(refunded).toMatchObject({
      status: "refunded",
      stripeRefundId: "re_test_league_1",
    });
    expect(refunded?.refundedAt).toBeTruthy();

    const [gone] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, member.id));
    expect(gone?.active).toBe(false);

    const refundNotes = await testDb()
      .select()
      .from(notification)
      .where(
        and(
          eq(notification.entityId, league.id),
          eq(notification.title, "League payment refunded"),
          eq(notification.userId, pia.id)
        )
      );
    expect(refundNotes.length).toBeGreaterThan(0);

    await updateLeague(league.id, {
      startedAt: new Date(),
      status: "active",
    });
    const afterStart = await json<ErrorBody>(
      await api(
        `${base}/leave`,
        { body: {}, cookie: pia.cookie, method: "POST" },
        STRIPE_ENV
      ),
      409
    );
    expect(afterStart.code).toBe("LEAGUE_ALREADY_STARTED");
  });

  it("refunds succeeded payments when a league is cancelled or a paid member is removed", async () => {
    const { club, league, owner, players } = await setupPaidPark();
    const [pia, quinn] = players as [TestUser, TestUser, TestUser, TestUser];
    const base = `/api/v1/leagues/${league.id}`;
    await makeOrgStripeReady(club.id);
    const { calls } = installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await joinLeague(quinn, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    await json(await checkoutLeague(quinn, league.id), 201);
    const piaMember = await memberFor(league.id, pia.id);
    const quinnMember = await memberFor(league.id, quinn.id);

    const pay = (memberId: string, sessionId: string, intentId: string) =>
      postStripeWebhook({
        data: {
          object: {
            amount_total: 2500,
            currency: "usd",
            id: sessionId,
            metadata: {
              kind: "league",
              league_id: league.id,
              roster_member_id: memberId,
            },
            mode: "payment",
            payment_intent: intentId,
            payment_status: "paid",
          },
        },
        id: `evt_${crypto.randomUUID()}`,
        type: "checkout.session.completed",
      });
    await pay(piaMember.id, "cs_test_league_1", "pi_test_pia");
    await pay(quinnMember.id, "cs_test_league_2", "pi_test_quinn");
    const paidPia = await paymentForMember(piaMember.id);
    const paidQuinn = await paymentForMember(quinnMember.id);
    expect(paidPia.status).toBe("succeeded");
    expect(paidQuinn.status).toBe("succeeded");

    // Removing a paid member before start refunds their entry.
    const removed = await json<{ deactivated: boolean }>(
      await api(
        `${base}/roster/${quinnMember.id}`,
        { cookie: owner.cookie, method: "DELETE" },
        STRIPE_ENV
      ),
      200
    );
    expect(removed.deactivated).toBe(true);
    const quinnPayment = await paymentForMember(quinnMember.id);
    expect(quinnPayment).toMatchObject({
      status: "refunded",
      stripeRefundId: "re_test_league_1",
    });
    const removeRefund = calls.find(
      (call) => call.url === "https://api.stripe.com/v1/refunds"
    );
    expect(removeRefund?.body.get("payment_intent")).toBe("pi_test_quinn");
    expect(removeRefund?.body.get("refund_application_fee")).toBe("true");
    expect(removeRefund?.body.get("reverse_transfer")).toBe("true");
    expect(removeRefund?.headers["Idempotency-Key"]).toBe(
      `league-refund/${quinnPayment.id}/pi_test_quinn`
    );

    // Cancelling the league refunds every remaining succeeded payment.
    const cancelled = await json<{ league: { status: string } }>(
      await api(
        `${base}/cancel`,
        { body: {}, cookie: owner.cookie, method: "POST" },
        STRIPE_ENV
      ),
      200
    );
    expect(cancelled.league.status).toBe("cancelled");
    const piaPayment = await paymentForMember(piaMember.id);
    expect(piaPayment).toMatchObject({
      status: "refunded",
      stripeRefundId: "re_test_league_2",
    });
    const refundCalls = calls.filter(
      (call) => call.url === "https://api.stripe.com/v1/refunds"
    );
    expect(refundCalls).toHaveLength(2);
    expect(refundCalls[1]?.body.get("payment_intent")).toBe("pi_test_pia");
    expect(refundCalls[1]?.headers["Idempotency-Key"]).toBe(
      `league-refund/${piaPayment.id}/pi_test_pia`
    );
  });

  it("reuses a refunded payment row and clears stale Stripe fields on a new checkout", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);
    const past = new Date(Date.now() - DAY_MS);
    await testDb()
      .update(leaguePayment)
      .set({
        paidAt: past,
        refundedAt: past,
        status: "refunded",
        stripePaymentIntentId: "pi_old",
        stripeRefundId: "re_old",
      })
      .where(eq(leaguePayment.rosterMemberId, member.id));

    const fresh = await json<{ checkoutUrl: string }>(
      await checkoutLeague(pia, league.id),
      201
    );
    expect(fresh.checkoutUrl).toBe("https://checkout.stripe.test/league_2");
    const payment = await paymentForMember(member.id);
    expect(payment).toMatchObject({
      paidAt: null,
      refundedAt: null,
      status: "pending",
      stripeCheckoutSessionId: "cs_test_league_2",
      stripePaymentIntentId: null,
      stripeRefundId: null,
    });
  });

  it("expires a raced checkout session when the webhook marks the member paid mid-request", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);

    vi.restoreAllMocks();
    const raceCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      raceCalls.push(url);
      if (url === "https://api.stripe.com/v1/checkout/sessions") {
        await testDb()
          .update(leaguePayment)
          .set({
            paidAt: new Date(),
            status: "succeeded",
            stripePaymentIntentId: "pi_race",
          })
          .where(eq(leaguePayment.rosterMemberId, member.id));
        return Response.json({
          id: "cs_test_race",
          url: "https://checkout.stripe.test/race",
        });
      }
      return Response.json({});
    });

    const raced = await json<ErrorBody>(
      await checkoutLeague(pia, league.id),
      409
    );
    expect(raced.code).toBe("ALREADY_PAID");
    expect(raceCalls).toContain(
      "https://api.stripe.com/v1/checkout/sessions/cs_test_race/expire"
    );
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "succeeded",
      stripeCheckoutSessionId: "cs_test_league_1",
      stripePaymentIntentId: "pi_race",
    });
  });

  it("does not overwrite a checkout session rotated while the new session was created", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);

    vi.restoreAllMocks();
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://api.stripe.com/v1/checkout/sessions") {
        return Response.json({
          id: "cs_test_rotation_race",
          url: "https://checkout.stripe.test/rotation_race",
        });
      }
      return Response.json({});
    });
    let mutated = false;
    const hooked = envWithDbHook(STRIPE_ENV, async ({ params, sql }) => {
      if (
        !mutated &&
        sql.includes('update "league_payment"') &&
        sql.includes('"stripe_checkout_session_id" =')
      ) {
        mutated = true;
        await testDb()
          .update(leaguePayment)
          .set({
            stripeCheckoutSessionId: "cs_concurrent",
            updatedAt: new Date(),
          })
          .where(eq(leaguePayment.rosterMemberId, member.id));
        void params;
      }
    });
    const raced = await json<ErrorBody>(
      await api(
        `/api/v1/leagues/${league.id}/checkout`,
        { body: {}, cookie: pia.cookie, method: "POST" },
        hooked
      ),
      502
    );
    expect(raced.code).toBe("CHECKOUT_FAILED");
    expect(mutated).toBe(true);
    expect(calls).toContain(
      "https://api.stripe.com/v1/checkout/sessions/cs_test_rotation_race/expire"
    );
    expect(calls).not.toContain(
      "https://api.stripe.com/v1/checkout/sessions/cs_test_league_1/expire"
    );
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "pending",
      stripeCheckoutSessionId: "cs_concurrent",
    });
  });

  it("refunds a capture superseded by a session rotation during the webhook claim", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);

    vi.restoreAllMocks();
    const refundBodies: URLSearchParams[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url === "https://api.stripe.com/v1/refunds") {
        refundBodies.push(toStripeParams(init?.body));
        return Response.json({ id: "re_rotation_race" });
      }
      return Response.json({}, { status: 404 });
    });
    let mutated = false;
    const hooked = envWithDbHook(WEBHOOK_ENV, async ({ params, sql }) => {
      if (
        !mutated &&
        sql.includes('update "league_payment"') &&
        sql.includes('"status" in')
      ) {
        mutated = true;
        await testDb()
          .update(leaguePayment)
          .set({
            expiresAt: new Date(Date.now() + 10 * 60_000),
            status: "pending",
            stripeCheckoutSessionId: "cs_test_league_2",
            stripePaymentIntentId: null,
            updatedAt: new Date(),
          })
          .where(eq(leaguePayment.rosterMemberId, member.id));
        void params;
      }
    });
    const response = await postPaidCheckout(
      {
        intentId: "pi_superseded",
        leagueId: league.id,
        memberId: member.id,
        sessionId: "cs_test_league_1",
      },
      hooked
    );
    expect(response.status).toBe(202);
    expect(mutated).toBe(true);
    expect(refundBodies).toHaveLength(1);
    expect(refundBodies[0]?.get("payment_intent")).toBe("pi_superseded");
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "pending",
      stripeCheckoutSessionId: "cs_test_league_2",
      stripePaymentIntentId: null,
      stripeRefundId: null,
    });
  });

  it("refunds wrong-amount captures as orphans and ignores retries for a refunded capture", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    const { calls } = installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);
    const live = await paymentForMember(member.id);

    await postPaidCheckout({
      amountTotal: 1000,
      intentId: "pi_underpaid",
      leagueId: league.id,
      memberId: member.id,
      sessionId: live.stripeCheckoutSessionId as string,
    });
    const refundCalls = calls.filter(
      (call) => call.url === "https://api.stripe.com/v1/refunds"
    );
    expect(refundCalls).toHaveLength(1);
    expect(refundCalls[0]?.headers["Idempotency-Key"]).toBe(
      `league-refund/${live.id}/pi_underpaid`
    );
    expect(refundCalls[0]?.body.get("payment_intent")).toBe("pi_underpaid");
    const stillPending = await paymentForMember(member.id);
    expect(stillPending).toMatchObject({
      status: "pending",
      stripePaymentIntentId: null,
      stripeRefundId: null,
    });

    const now = new Date();
    await testDb()
      .update(leaguePayment)
      .set({
        refundedAt: now,
        status: "refunded",
        stripeCheckoutSessionId: "cs_test_done",
        stripePaymentIntentId: "pi_done",
        stripeRefundId: "re_done",
      })
      .where(eq(leaguePayment.id, live.id));
    await postPaidCheckout({
      intentId: "pi_done",
      leagueId: league.id,
      memberId: member.id,
      sessionId: "cs_test_done",
    });
    expect(
      calls.filter((call) => call.url === "https://api.stripe.com/v1/refunds")
    ).toHaveLength(1);
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "refunded",
      stripePaymentIntentId: "pi_done",
      stripeRefundId: "re_done",
    });
  });

  it("fails the webhook and keeps it retryable when an orphan refund fails", async () => {
    const { club, league, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);
    const live = await paymentForMember(member.id);
    const eventId = `evt_refund_fail_${crypto.randomUUID()}`;

    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (String(input) === "https://api.stripe.com/v1/refunds") {
        return Response.json(
          { error: { message: "Stripe unavailable" } },
          { status: 500 }
        );
      }
      return Response.json({}, { status: 404 });
    });
    const failed = await postPaidCheckout({
      amountTotal: 1000,
      eventId,
      intentId: "pi_orphan_fail",
      leagueId: league.id,
      memberId: member.id,
      sessionId: live.stripeCheckoutSessionId as string,
    });
    expect(failed.status).toBe(503);
    const [failedEvent] = await testDb()
      .select()
      .from(webhookEvent)
      .where(eq(webhookEvent.providerEventId, eventId));
    expect(failedEvent?.status).toBe("failed");
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "pending",
      stripePaymentIntentId: null,
      stripeRefundId: null,
    });

    // Stripe retries the same event; once the refund succeeds it is processed
    // and the live pending payment row is left untouched.
    installStripeMock();
    const retried = await postPaidCheckout({
      amountTotal: 1000,
      eventId,
      intentId: "pi_orphan_fail",
      leagueId: league.id,
      memberId: member.id,
      sessionId: live.stripeCheckoutSessionId as string,
    });
    expect(retried.status).toBe(202);
    const [processedEvent] = await testDb()
      .select()
      .from(webhookEvent)
      .where(eq(webhookEvent.providerEventId, eventId));
    expect(processedEvent?.status).toBe("processed");
    expect(await paymentForMember(member.id)).toMatchObject({
      status: "pending",
      stripePaymentIntentId: null,
      stripeRefundId: null,
    });
  });

  it("keeps entry fees and expires pending holds when a started league removes members or cancels", async () => {
    const { club, league, owner, players } = await setupPaidPark();
    const [pia, quinn, rae] = players as [
      TestUser,
      TestUser,
      TestUser,
      TestUser,
    ];
    await makeOrgStripeReady(club.id);
    const { calls } = installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await joinLeague(quinn, league.joinCode), 201);
    await json(await joinLeague(rae, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    await json(await checkoutLeague(quinn, league.id), 201);
    await json(await checkoutLeague(rae, league.id), 201);
    const piaMember = await memberFor(league.id, pia.id);
    const quinnMember = await memberFor(league.id, quinn.id);
    const raeMember = await memberFor(league.id, rae.id);
    await postPaidCheckout({
      intentId: "pi_started_pia",
      leagueId: league.id,
      memberId: piaMember.id,
      sessionId: "cs_test_league_1",
    });
    await postPaidCheckout({
      intentId: "pi_started_quinn",
      leagueId: league.id,
      memberId: quinnMember.id,
      sessionId: "cs_test_league_2",
    });
    await updateLeague(league.id, { startedAt: new Date(), status: "active" });
    const base = `/api/v1/leagues/${league.id}`;

    const removedPaid = await json<{
      deactivated: boolean;
      refundFailed: boolean;
      refunded: boolean;
    }>(
      await api(
        `${base}/roster/${quinnMember.id}`,
        { cookie: owner.cookie, method: "DELETE" },
        STRIPE_ENV
      ),
      200
    );
    expect(removedPaid).toMatchObject({
      deactivated: true,
      refundFailed: false,
      refunded: false,
    });
    const quinnPayment = await paymentForMember(quinnMember.id);
    expect(quinnPayment.status).toBe("succeeded");

    const removedPending = await json<{
      deactivated: boolean;
      refundFailed: boolean;
      refunded: boolean;
    }>(
      await api(
        `${base}/roster/${raeMember.id}`,
        { cookie: owner.cookie, method: "DELETE" },
        STRIPE_ENV
      ),
      200
    );
    expect(removedPending).toMatchObject({
      deactivated: true,
      refundFailed: false,
      refunded: false,
    });
    const raePayment = await paymentForMember(raeMember.id);
    expect(raePayment.status).toBe("expired");

    const cancelled = await json<{
      league: { status: string };
      refunded: number;
    }>(
      await api(
        `${base}/cancel`,
        { body: {}, cookie: owner.cookie, method: "POST" },
        STRIPE_ENV
      ),
      200
    );
    expect(cancelled).toMatchObject({
      league: { status: "cancelled" },
      refunded: 0,
    });
    const piaPayment = await paymentForMember(piaMember.id);
    expect(piaPayment.status).toBe("succeeded");
    expect(
      calls.filter((call) => call.url === "https://api.stripe.com/v1/refunds")
    ).toHaveLength(0);
  });

  it("reports a refund failure when removing a paid member before start", async () => {
    const { club, league, owner, players } = await setupPaidPark();
    const [pia] = players as [TestUser, TestUser, TestUser, TestUser];
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, league.joinCode), 201);
    await json(await checkoutLeague(pia, league.id), 201);
    const member = await memberFor(league.id, pia.id);
    await postPaidCheckout({
      intentId: "pi_refund_fail",
      leagueId: league.id,
      memberId: member.id,
      sessionId: "cs_test_league_1",
    });
    const paidBeforeRemoval = await paymentForMember(member.id);
    expect(paidBeforeRemoval.status).toBe("succeeded");

    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (String(input) === "https://api.stripe.com/v1/refunds") {
        return Response.json(
          { error: { message: "Stripe unavailable" } },
          { status: 500 }
        );
      }
      return Response.json({});
    });
    const response = await json<{
      deactivated: boolean;
      refundFailed: boolean;
      refunded: boolean;
    }>(
      await api(
        `/api/v1/leagues/${league.id}/roster/${member.id}`,
        { cookie: owner.cookie, method: "DELETE" },
        STRIPE_ENV
      ),
      200
    );
    expect(response).toMatchObject({
      deactivated: true,
      refundFailed: true,
      refunded: false,
    });
    const paidAfterFailure = await paymentForMember(member.id);
    expect(paidAfterFailure.status).toBe("succeeded");
  });

  it("scopes hold-expiry sub cleanup to the expiring league", async () => {
    const { club, owner } = await setupClub();
    const [pia, quinn] = await signUpAll(["Pia", "Quinn"]);
    const shared = {
      entryFeeCents: 2500,
      maxUnits: 4,
      operationMode: "autonomous",
      roundsPerNight: 1,
      sessionFormat: "social_rotate",
      startTrigger: "on_full",
      timeZone: "America/Chicago",
    };
    const createdA = await createLeague(owner, club.id, {
      ...shared,
      name: "Hold League A",
    });
    const leagueA = await leagueRow(createdA.id);
    const createdB = await createLeague(owner, club.id, {
      ...shared,
      name: "Hold League B",
    });
    const leagueB = await leagueRow(createdB.id);
    if (!(leagueA && leagueB)) {
      throw new Error("Expected both leagues to exist");
    }
    await makeOrgStripeReady(club.id);
    installStripeMock();
    await json(await joinLeague(pia, leagueA.joinCode), 201);
    await json(await joinLeague(quinn, leagueA.joinCode), 201);
    await json(await joinLeague(pia, leagueB.joinCode), 201);
    await json(await joinLeague(quinn, leagueB.joinCode), 201);
    await json(await checkoutLeague(pia, leagueA.id), 201);
    const quinnB = await memberFor(leagueB.id, quinn.id);
    await testDb()
      .update(leagueRosterMember)
      .set({ subForUserId: pia.id })
      .where(eq(leagueRosterMember.id, quinnB.id));

    const released = await expireLeagueCheckoutHoldsForLeague(
      testDb(),
      leagueA.id,
      new Date(Date.now() + 36 * 60 * 1000)
    );
    expect(released).toBe(1);
    const [quinnAfter] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, quinnB.id));
    expect(quinnAfter?.active).toBe(true);
    expect(quinnAfter?.subForUserId).toBe(pia.id);
  });
});
