import {
  event as eventTable,
  eventMatch,
  eventRegistration,
  notification,
} from "@rallycaststv/db/schema/domain";
import {
  league as leagueTable,
  leagueLadderStepHistory,
  leagueSession,
  leagueSessionMatchup,
  leagueStanding,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createId } from "../lib/ids";
import {
  addMembersInOrder,
  addOrgMember,
  api,
  checkInPlayer,
  createLeague,
  createSession,
  envWithDbHook,
  insertMatchup,
  json,
  leagueField,
  leagueRow,
  setSession,
  setupClub,
  signUp,
  signUpAll,
  startSession,
  testDb,
  updateLeague,
} from "./leagues-test-utils";
import type { ErrorBody, TestUser } from "./leagues-test-utils";
import type { MatchupRow } from "./leagues/matchup-shared";
import type { DivisionRow, StandingRow, TeamRow } from "./leagues/shared";

interface GenerateResponse {
  byes: unknown[];
  matchups: MatchupRow[];
  planStateSaved: boolean;
  roundNumber: number;
}

interface ScoreResponse {
  matchup: MatchupRow;
  progress: { completed: number; currentRound: number; total: number };
  standingsPreview: StandingRow[];
}

interface ManagerStandingsResponse {
  config: Record<string, unknown>;
  divisions: DivisionRow[];
  live: boolean;
  standings: StandingRow[];
}

interface PlayoffSeedResponse {
  bracket: { matchesCount: number; rounds: number };
  event: {
    id: string;
    name: string;
    organizationId: string | null;
    organizerUserId: string | null;
    startsAt: string;
    status: string;
    venueId: string | null;
  };
  seeded: {
    label: string;
    representativeUserId: string;
    seed: number;
    subjectId: string;
    subjectType: string;
    teamId: string | null;
  }[];
}

interface BracketMatch {
  match: {
    id: string;
    playerOneUserId: string | null;
    playerTwoUserId: string | null;
    round: number;
    sideOneLabel: string | null;
    sideOneTeamId: string | null;
    sideTwoLabel: string | null;
    sideTwoTeamId: string | null;
    status: string;
  };
  sideOneLabel: string | null;
  sideTwoLabel: string | null;
}

const setupGameDay = async (
  leagueOverrides: Record<string, unknown> = {},
  names: readonly string[] = ["Ana", "Ben", "Cy", "Di"]
) => {
  const { club, owner } = await setupClub();
  const record = await createLeague(owner, club.id, leagueOverrides);
  const players = await signUpAll(names);
  await addMembersInOrder(owner, record.id, players);
  const session = await createSession(owner, record.id);
  const started = await startSession(owner, record.id, session.id);
  return { club, owner, players, record, session: started.session };
};

const checkInAll = async (
  owner: TestUser,
  leagueId: string,
  sessionId: string,
  players: readonly TestUser[]
) => {
  const responses = await Promise.all(
    players.map((player) =>
      checkInPlayer(owner, leagueId, sessionId, player.id)
    )
  );
  for (const response of responses) {
    expect(response.status).toBe(201);
  }
};

// ---------------------------------------------------------------------------

describe("Game Day round generation", () => {
  it("requires an active session, check-ins, and ordered rounds; protects completed rounds", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      name: "Generate League",
      roundsPerNight: 1,
    });
    const players = await signUpAll(["Ana", "Ben", "Cy", "Di"] as const);
    await addMembersInOrder(owner, record.id, players);
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    const generate = (body: Record<string, unknown> = {}) =>
      api(`${base}/matchups/generate`, {
        body,
        cookie: owner.cookie,
        method: "POST",
      });

    const inactive = await json<ErrorBody>(await generate(), 409);
    expect(inactive.code).toBe("SESSION_NOT_ACTIVE");

    await startSession(owner, record.id, session.id);

    const empty = await json<ErrorBody>(await generate(), 422);
    expect(empty).toMatchObject({
      code: "NOT_ENOUGH_CHECKED_IN",
      details: { available: 0, checkedIn: 0, minimum: 4 },
    });

    await checkInAll(owner, record.id, session.id, players);

    const round1 = await json<GenerateResponse>(await generate(), 201);
    expect(round1).toMatchObject({
      planStateSaved: true,
      roundNumber: 1,
    });
    expect(round1.matchups).toHaveLength(1);
    expect(round1.matchups[0]?.status).toBe("scheduled");

    const duplicate = await json<ErrorBody>(await generate(), 409);
    expect(duplicate.code).toBe("ROUND_ALREADY_GENERATED");
    const outOfOrder = await json<ErrorBody>(
      await generate({ roundNumber: 3 }),
      409
    );
    expect(outOfOrder.code).toBe("ROUND_OUT_OF_ORDER");

    const matchupId = round1.matchups[0]?.id as string;
    const scored = await api(`${base}/matchups/${matchupId}/score`, {
      body: { games: [{ a: 11, b: 5 }] },
      cookie: owner.cookie,
      method: "PATCH",
    });
    await json<ScoreResponse>(scored, 200);
    const [managerScoredRow] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, matchupId));
    expect(managerScoredRow).toMatchObject({
      reportedAt: null,
      reportedByUserId: null,
      scoredByUserId: owner.id,
      status: "completed",
    });

    const blocked = await json<ErrorBody>(
      await generate({ replaceRound: true, roundNumber: 1 }),
      409
    );
    expect(blocked.code).toBe("ROUND_HAS_COMPLETED_MATCHES");

    // Voiding the completed matchup makes replacing the round safe again.
    const voided = await api(`${base}/matchups/${matchupId}?force=1`, {
      cookie: owner.cookie,
      method: "DELETE",
    });
    await json<{ matchupId: string; status: string }>(voided, 200);
    const replaced = await json<GenerateResponse>(
      await generate({ replaceRound: true, roundNumber: 1 }),
      201
    );
    expect(replaced.matchups).toHaveLength(1);
    expect(replaced.matchups[0]?.id).not.toBe(matchupId);
    expect(replaced.matchups[0]?.status).toBe("scheduled");
  });

  it("rejects a session division mismatch and protects disputed rounds from replacement", async () => {
    const { owner, players, record, session } = await setupGameDay(
      { name: "Scoped League" },
      ["Ana", "Ben", "Cy", "Di"]
    );
    const base = `/api/v1/leagues/${record.id}`;
    const division = async (name: string) => {
      const body = await json<{ division: DivisionRow }>(
        await api(`${base}/divisions`, {
          body: { name },
          cookie: owner.cookie,
          method: "POST",
        }),
        201
      );
      return body.division;
    };
    const divA = await division("A");
    const divB = await division("B");
    const sessionPath = `${base}/sessions/${session.id}`;
    await checkInAll(owner, record.id, session.id, players);
    const generated = await json<GenerateResponse>(
      await api(`${sessionPath}/matchups/generate`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const matchupId = generated.matchups[0]?.id as string;
    await testDb()
      .update(leagueSession)
      .set({ divisionId: divA.id })
      .where(eq(leagueSession.id, session.id));

    const mismatch = await json<ErrorBody>(
      await api(`${sessionPath}/matchups/generate`, {
        body: { divisionId: divB.id, replaceRound: true, roundNumber: 1 },
        cookie: owner.cookie,
        method: "POST",
      }),
      422
    );
    expect(mismatch).toMatchObject({
      code: "DIVISION_MISMATCH",
      details: { divisionId: divA.id },
    });

    await testDb()
      .update(leagueSessionMatchup)
      .set({ status: "disputed" })
      .where(eq(leagueSessionMatchup.id, matchupId));
    const blocked = await json<ErrorBody>(
      await api(`${sessionPath}/matchups/generate`, {
        body: { replaceRound: true, roundNumber: 1 },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(blocked).toMatchObject({
      code: "ROUND_HAS_COMPLETED_MATCHES",
      details: { matchupIds: [matchupId], roundNumber: 1 },
    });
  });
});

describe("Game Day scoring", () => {
  it("lets participants score their own matchup only, validates scores, and never writes standings", async () => {
    const { owner, players, record, session } = await setupGameDay(
      { name: "Score League" },
      ["Ana", "Ben", "Cy", "Di", "Ed", "Fay"]
    );
    const [ana, ben, cy, di, ed, fay] = players;
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    const m1 = await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ana.id, ben.id],
      sideB: [cy.id, di.id],
      status: "scheduled",
    });
    const m2 = await insertMatchup({
      leagueId: record.id,
      roundNumber: 2,
      sessionId: session.id,
      sideA: [ed.id, fay.id],
      sideB: [ana.id, cy.id],
      status: "scheduled",
    });
    const score = (
      matchupId: string,
      body: Record<string, unknown>,
      user: TestUser
    ) =>
      api(`${base}/matchups/${matchupId}/score`, {
        body,
        cookie: user.cookie,
        method: "PATCH",
      });

    const recomputed = await api(
      `/api/v1/leagues/${record.id}/standings/recompute`,
      { cookie: owner.cookie, method: "POST" }
    );
    await json<{ standings: StandingRow[] }>(recomputed, 200);
    const db = testDb();
    const standingsBefore = await db
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, record.id))
      .orderBy(asc(leagueStanding.id));
    expect(standingsBefore).toHaveLength(6);

    const own = await json<ScoreResponse>(
      await score(m1, { games: [{ a: 11, b: 5 }] }, ana),
      200
    );
    expect(own.matchup).toMatchObject({
      games: [{ a: 11, b: 5 }],
      sideA: { score: 11 },
      sideB: { score: 5 },
      status: "completed",
      winnerSide: "a",
    });
    expect(own.progress).toEqual({ completed: 1, currentRound: 0, total: 2 });
    expect(
      own.standingsPreview.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1, pointsAgainst: 5, pointsFor: 11 });
    const [reportedRow] = await db
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, m1));
    expect(reportedRow).toMatchObject({
      reportedByUserId: ana.id,
      status: "completed",
    });
    expect(reportedRow?.reportedAt).toBeTruthy();
    const postedNotes = await db
      .select()
      .from(notification)
      .where(
        and(
          eq(notification.entityId, record.id),
          eq(notification.title, "Score posted"),
          eq(notification.userId, cy.id)
        )
      );
    expect(postedNotes).toHaveLength(1);
    expect(postedNotes[0]?.body).toBe(
      "A player posted the score for this matchup."
    );

    const otherMatchup = await json<ErrorBody>(
      await score(m1, { games: [{ a: 11, b: 5 }] }, ed),
      403
    );
    expect(otherMatchup.code).toBe("FORBIDDEN");

    const afterComplete = await json<ErrorBody>(
      await score(m1, { games: [{ a: 11, b: 5 }] }, cy),
      403
    );
    expect(afterComplete.code).toBe("FORBIDDEN");

    const invalidGame = await json<ErrorBody>(
      await score(m2, { games: [{ a: 11, b: 10 }] }, ed),
      422
    );
    expect(invalidGame.code).toBe("INVALID_SCORE");
    expect(invalidGame.details).toMatchObject({ index: 0 });
    const missingBody = await json<ErrorBody>(await score(m2, {}, ed), 422);
    expect(missingBody.code).toBe("VALIDATION_ERROR");
    const both = await json<ErrorBody>(
      await score(m2, { forfeitWinner: "a", games: [{ a: 11, b: 2 }] }, ed),
      422
    );
    expect(both.code).toBe("VALIDATION_ERROR");

    const standingsAfter = await db
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, record.id))
      .orderBy(asc(leagueStanding.id));
    expect(standingsAfter).toHaveLength(standingsBefore.length);
    expect(
      standingsAfter.map((row) => row.updatedAt?.toISOString() ?? null)
    ).toEqual(
      standingsBefore.map((row) => row.updatedAt?.toISOString() ?? null)
    );
    expect(
      await db
        .select({ id: leagueSessionMatchup.id })
        .from(leagueSessionMatchup)
        .where(eq(leagueSessionMatchup.leagueId, record.id))
    ).toHaveLength(2);
  });

  it("handles best-of-3 series and rejects an unfinished series", async () => {
    const { players, record, session } = await setupGameDay({
      bestOf: 3,
      name: "Best of Three",
    });
    const [ana, ben, cy, di] = players;
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    const matchupId = await insertMatchup({
      bestOf: 3,
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ana.id, ben.id],
      sideB: [cy.id, di.id],
      status: "scheduled",
    });
    const score = (body: Record<string, unknown>) =>
      api(`${base}/matchups/${matchupId}/score`, {
        body,
        cookie: ana.cookie,
        method: "PATCH",
      });

    const incomplete = await json<ErrorBody>(
      await score({ games: [{ a: 11, b: 5 }] }),
      422
    );
    expect(incomplete.code).toBe("INVALID_SCORE");
    expect(incomplete.details).toMatchObject({ reason: "MATCH_NOT_COMPLETE" });

    const finished = await json<ScoreResponse>(
      await score({
        games: [
          { a: 11, b: 5 },
          { a: 9, b: 11 },
          { a: 11, b: 7 },
        ],
      }),
      200
    );
    expect(finished.matchup).toMatchObject({
      sideA: { score: 31 },
      sideB: { score: 23 },
      status: "completed",
      winnerSide: "a",
    });
    expect(finished.matchup.games).toHaveLength(3);
  });

  it("voids matchups, re-reads the live preview, and advances currentRound on completion", async () => {
    const { owner, players, record, session } = await setupGameDay({
      name: "Void League",
      roundsPerNight: 1,
    });
    const [ana] = players;
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    await checkInAll(owner, record.id, session.id, players);

    const round1 = await json<GenerateResponse>(
      await api(`${base}/matchups/generate`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const [generated] = round1.matchups;
    const matchupId = generated?.id as string;
    const anaOnSideA =
      generated?.sideA.players.some((player) => player.userId === ana.id) ??
      false;
    const scored = await json<ScoreResponse>(
      await api(`${base}/matchups/${matchupId}/score`, {
        body: {
          games: [{ a: anaOnSideA ? 11 : 5, b: anaOnSideA ? 5 : 11 }],
        },
        cookie: ana.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(scored.matchup.status).toBe("completed");
    expect(
      scored.standingsPreview.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1, pointsFor: 11 });

    const liveBefore = await json<ManagerStandingsResponse>(
      await api(`/api/v1/leagues/${record.id}/standings`, {
        cookie: owner.cookie,
      }),
      200
    );
    expect(liveBefore.live).toBe(true);
    expect(
      liveBefore.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1 });

    const voided = await json<{ matchupId: string; status: string }>(
      await api(`${base}/matchups/${matchupId}?force=1`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(voided).toEqual({ matchupId, status: "void" });

    const liveAfter = await json<ManagerStandingsResponse>(
      await api(`/api/v1/leagues/${record.id}/standings`, {
        cookie: owner.cookie,
      }),
      200
    );
    expect(
      liveAfter.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 0, pointsFor: 0 });

    const board = await json<{
      progress: { completed: number; currentRound: number; total: number };
      rounds: { matchups: MatchupRow[]; roundNumber: number }[];
    }>(await api(`${base}/matchups`, { cookie: owner.cookie }), 200);
    expect(board.progress).toEqual({
      completed: 0,
      currentRound: 0,
      total: 0,
    });
    expect(board.rounds[0]?.matchups[0]?.status).toBe("void");

    const completed1 = await json<{
      session: { currentRound: number };
      standingsPreview: StandingRow[];
    }>(
      await api(`${base}/rounds/1/complete`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(completed1.session.currentRound).toBe(1);

    const exhausted = await json<ErrorBody>(
      await api(`${base}/matchups/generate`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      422
    );
    expect(exhausted.code).toBe("ROUNDS_EXHAUSTED");

    const round2 = await json<GenerateResponse>(
      await api(`${base}/matchups/generate`, {
        body: { overrideRounds: true },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(round2.roundNumber).toBe(2);
    const round2MatchupId = round2.matchups[0]?.id as string;

    const pending = await json<ErrorBody>(
      await api(`${base}/rounds/2/complete`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(pending).toMatchObject({
      code: "ROUND_HAS_PENDING_MATCHUPS",
      details: { pendingMatchupIds: [round2MatchupId] },
    });

    const forced = await json<{
      session: { currentRound: number };
      standingsPreview: StandingRow[];
    }>(
      await api(`${base}/rounds/2/complete`, {
        body: { force: true },
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(forced.session.currentRound).toBe(2);
    const db = testDb();
    const [voidRow] = await db
      .select({ status: leagueSessionMatchup.status })
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, round2MatchupId));
    expect(voidRow?.status).toBe("void");
  });
});

describe("Game Day standings & ladder steps", () => {
  it("projects live standings for managers, persists recompute, and keeps public shape narrow", async () => {
    const { club, owner } = await setupClub();
    const editor = await signUp("Editor");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const record = await createLeague(owner, club.id, {
      name: "Standings League",
    });
    const [ana, ben, cy, di] = await signUpAll([
      "Ana",
      "Ben",
      "Cy",
      "Di",
    ] as const);
    await addMembersInOrder(owner, record.id, [ana, ben, cy, di]);
    const base = `/api/v1/leagues/${record.id}`;
    const db = testDb();

    const initialManager = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`, { cookie: owner.cookie }),
      200
    );
    expect(initialManager.live).toBe(true);
    expect(initialManager.standings).toHaveLength(4);
    expect(initialManager.config).toMatchObject({
      containerType: "league",
    });
    expect(initialManager.divisions).toEqual([]);

    // Non-managers (including editors) get the public standings shape.
    const editorRead = await json<{
      config: Record<string, unknown>;
      divisions: unknown[];
      live: boolean;
      standings: StandingRow[];
    }>(await api(`${base}/standings`, { cookie: editor.cookie }), 200);
    expect(editorRead.live).toBe(false);
    expect(editorRead.config).not.toHaveProperty("ladderStepFloor");
    expect(editorRead.divisions).toEqual([]);
    const editorRecompute = await json<ErrorBody>(
      await api(`${base}/standings/recompute`, {
        cookie: editor.cookie,
        method: "POST",
      }),
      403
    );
    expect(editorRecompute.code).toBe("ORG_MANAGER_REQUIRED");

    const recomputed = await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(recomputed.standings).toHaveLength(4);
    const persisted = await db
      .select({ id: leagueStanding.id })
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, record.id));
    expect(persisted).toHaveLength(4);

    const settled = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`, { cookie: owner.cookie }),
      200
    );
    expect(settled.live).toBe(false);
    expect(settled.standings).toHaveLength(4);

    const session = await createSession(owner, record.id);
    await setSession(session.id, { status: "completed" });
    await insertMatchup({
      leagueId: record.id,
      scores: [11, 5],
      sessionId: session.id,
      sideA: [ana.id, ben.id],
      sideB: [cy.id, di.id],
      status: "completed",
    });
    const persistedResult = await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(
      persistedResult.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1, pointsFor: 11, rank: 1 });

    const publicBody = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`),
      200
    );
    expect(publicBody.live).toBe(false);
    expect(publicBody.config).not.toHaveProperty("ladderStepFloor");
    expect(
      publicBody.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1, pointsFor: 11 });

    const next = await createSession(owner, record.id);
    await startSession(owner, record.id, next.id);
    const liveAgain = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`, { cookie: owner.cookie }),
      200
    );
    expect(liveAgain.live).toBe(true);
    const publicLive = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`),
      200
    );
    expect(publicLive.live).toBe(true);
    expect(publicLive.config).not.toHaveProperty("ladderStepFloor");
  });

  it("refreshes persisted standings after a manager edits or force-voids a completed session score", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      name: "Completed Edit League",
    });
    const [ana, ben, cy, di] = await signUpAll([
      "Ana",
      "Ben",
      "Cy",
      "Di",
    ] as const);
    await addMembersInOrder(owner, record.id, [ana, ben, cy, di]);
    const base = `/api/v1/leagues/${record.id}`;
    const session = await createSession(owner, record.id);
    await setSession(session.id, { status: "completed" });
    const matchupId = await insertMatchup({
      leagueId: record.id,
      scores: [11, 5],
      sessionId: session.id,
      sideA: [ana.id, ben.id],
      sideB: [cy.id, di.id],
      status: "completed",
    });
    await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    const publicBefore = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`),
      200
    );
    expect(publicBefore.live).toBe(false);
    expect(
      publicBefore.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 1, pointsFor: 11 });

    const sessionBase = `${base}/sessions/${session.id}/matchups/${matchupId}`;
    const rescored = await api(`${sessionBase}/score`, {
      body: { games: [{ a: 5, b: 11 }] },
      cookie: owner.cookie,
      method: "PATCH",
    });
    await json<ScoreResponse>(rescored, 200);
    const publicAfterEdit = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`),
      200
    );
    expect(publicAfterEdit.live).toBe(false);
    expect(
      publicAfterEdit.standings.find((row) => row.subjectId === ana.id)
    ).toMatchObject({ matchesWon: 0, pointsFor: 5 });
    expect(
      publicAfterEdit.standings.find((row) => row.subjectId === cy.id)
    ).toMatchObject({ matchesWon: 1, pointsFor: 11 });

    const voided = await api(`${sessionBase}?force=1`, {
      cookie: owner.cookie,
      method: "DELETE",
    });
    await json<{ matchupId: string; status: string }>(voided, 200);
    const publicAfterVoid = await json<ManagerStandingsResponse>(
      await api(`${base}/standings`),
      200
    );
    expect(publicAfterVoid.live).toBe(false);
    for (const player of [ana, ben, cy, di]) {
      expect(
        publicAfterVoid.standings.find((row) => row.subjectId === player.id)
      ).toMatchObject({ matchesWon: 0, pointsFor: 0 });
    }
    const persistedAfterVoid = await testDb()
      .select({ pointsFor: leagueStanding.pointsFor })
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, record.id));
    expect(persistedAfterVoid.every((row) => row.pointsFor === 0)).toBe(true);
  });

  it("adjusts ladder steps within the floor and records manual history", async () => {
    const { club, owner } = await setupClub();
    const editor = await signUp("Ladder Editor");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const ladder = await createLeague(owner, club.id, {
      containerType: "ladder",
      ladderStepFloor: 6,
      name: "Ladder League",
      sessionFormat: "up_down_ladder",
    });
    const [ana, ben, cy, di] = await signUpAll([
      "Ana",
      "Ben",
      "Cy",
      "Di",
    ] as const);
    await addMembersInOrder(owner, ladder.id, [ana, ben, cy, di]);
    const base = `/api/v1/leagues/${ladder.id}`;
    const seeded = await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    const initial = seeded.standings.find((row) => row.subjectId === ana.id);
    expect(initial?.ladderStep).toBe(1);

    const adjusted = await json<{ standing: StandingRow }>(
      await api(`${base}/standings/${ana.id}/step`, {
        body: { reason: "Moved to even out pods", step: 4 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(adjusted.standing).toMatchObject({
      ladderStep: 4,
      previousStep: 1,
      stepDelta: -3,
    });
    const db = testDb();
    const history = await db
      .select()
      .from(leagueLadderStepHistory)
      .where(
        and(
          eq(leagueLadderStepHistory.leagueId, ladder.id),
          eq(leagueLadderStepHistory.userId, ana.id)
        )
      );
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      createdByUserId: owner.id,
      delta: -3,
      fromStep: 1,
      reason: "manual",
      sessionId: null,
      toStep: 4,
    });

    // Re-setting the same step is a no-op with no duplicate history.
    await json<{ standing: StandingRow }>(
      await api(`${base}/standings/${ana.id}/step`, {
        body: { step: 4 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    const historyAfterSame = await db
      .select({ id: leagueLadderStepHistory.id })
      .from(leagueLadderStepHistory)
      .where(eq(leagueLadderStepHistory.leagueId, ladder.id));
    expect(historyAfterSame).toHaveLength(1);

    const aboveFloor = await json<ErrorBody>(
      await api(`${base}/standings/${ana.id}/step`, {
        body: { step: 7 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      422
    );
    expect(aboveFloor.code).toBe("VALIDATION_ERROR");
    const invalidStep = await api(`${base}/standings/${ana.id}/step`, {
      body: { step: 0 },
      cookie: owner.cookie,
      method: "PATCH",
    });
    expect(invalidStep.status).toBe(400);

    const editorDenied = await json<ErrorBody>(
      await api(`${base}/standings/${ana.id}/step`, {
        body: { step: 2 },
        cookie: editor.cookie,
        method: "PATCH",
      }),
      403
    );
    expect(editorDenied.code).toBe("ORG_MANAGER_REQUIRED");

    const missingStanding = await json<ErrorBody>(
      await api(`${base}/standings/${createId()}/step`, {
        body: { step: 2 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      404
    );
    expect(missingStanding.code).toBe("STANDING_NOT_FOUND");

    const recomputed = await json<{ standings: StandingRow[] }>(
      await api(`${base}/standings/recompute`, {
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(
      recomputed.standings.find((row) => row.subjectId === ana.id)?.ladderStep
    ).toBe(4);

    const notLadder = await createLeague(owner, club.id, {
      name: "Regular League",
    });
    const notLadderError = await json<ErrorBody>(
      await api(`/api/v1/leagues/${notLadder.id}/standings/${ana.id}/step`, {
        body: { step: 2 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      400
    );
    expect(notLadderError.code).toBe("NOT_A_LADDER");
  });

  it("persists live roster members before a step adjustment and records first placement history", async () => {
    const { club, owner } = await setupClub();
    const [ana, ben] = await signUpAll(["Ana", "Ben"]);
    const ladder = await createLeague(owner, club.id, {
      containerType: "ladder",
      ladderStepFloor: 6,
      name: "Fresh Ladder",
      sessionFormat: "up_down_ladder",
    });
    await addMembersInOrder(owner, ladder.id, [ana, ben]);
    const base = `/api/v1/leagues/${ladder.id}`;
    const db = testDb();

    // No recompute yet: ana isn't in league_standing, but the manager view
    // projects her live, so the step adjustment persists and succeeds.
    const adjusted = await json<{ standing: StandingRow }>(
      await api(`${base}/standings/${ana.id}/step`, {
        body: { step: 3 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(adjusted.standing?.ladderStep).toBe(3);

    // A standing with no prior step records the initial placement.
    await db
      .update(leagueStanding)
      .set({ ladderStep: null })
      .where(
        and(
          eq(leagueStanding.leagueId, ladder.id),
          eq(leagueStanding.subjectId, ben.id)
        )
      );
    const placed = await json<{ standing: StandingRow }>(
      await api(`${base}/standings/${ben.id}/step`, {
        body: { step: 5 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(placed.standing).toMatchObject({
      ladderStep: 5,
      previousStep: 5,
      stepDelta: 0,
    });
    const history = await db
      .select()
      .from(leagueLadderStepHistory)
      .where(
        and(
          eq(leagueLadderStepHistory.leagueId, ladder.id),
          eq(leagueLadderStepHistory.userId, ben.id)
        )
      );
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      delta: 0,
      fromStep: 5,
      reason: "manual",
      toStep: 5,
    });
  });
});

// ---------------------------------------------------------------------------
// 2A-07: Playoffs
// ---------------------------------------------------------------------------

const setupTeamLeague = async (
  overrides: Record<string, unknown> = {},
  teamNames: readonly [string, string][] = [
    ["Aces", "Bees"],
    ["Cats", "Dogs"],
    ["Eels", "Foxes"],
    ["Gulls", "Hawks"],
  ]
) => {
  const { club, owner } = await setupClub();
  const record = await createLeague(owner, club.id, {
    name: "Team League",
    sessionFormat: "fixed_shuffle",
    ...overrides,
  });
  const players = await signUpAll([
    "Ana",
    "Ben",
    "Cy",
    "Di",
    "Ed",
    "Fay",
    "Gus",
    "Hal",
  ] as const);
  const addTeam = async (
    name: string,
    captain: TestUser,
    partner: TestUser,
    extra: Record<string, unknown> = {}
  ) => {
    const body = await json<{ team: TeamRow }>(
      await api(`/api/v1/leagues/${record.id}/teams`, {
        body: {
          captainUserId: captain.id,
          name,
          partnerUserId: partner.id,
          ...extra,
        },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    return body.team;
  };
  const teams: TeamRow[] = [];
  for (const [index, [name, partnerName]] of teamNames.entries()) {
    const first = index * 2;
    // oxlint-disable-next-line eslint/no-await-in-loop -- team create order sets standings seeding
    const team = await addTeam(
      name,
      players[first] as TestUser,
      players[first + 1] as TestUser
    );
    teams.push(team);
    void partnerName;
  }
  await updateLeague(record.id, { status: "active" });
  return { club, owner, players, record, teams };
};

describe("League playoffs handoff", () => {
  // oxlint-disable-next-line complexity -- one flow covers seeding, validation, and replacement errors.
  it("seeds a linked draft event, rejects duplicates and publish-without-venue, and replaces a draft", async () => {
    const { club, owner, players, record, teams } = await setupTeamLeague();
    const [ana] = players;
    const base = `/api/v1/leagues/${record.id}`;
    const startAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const seed = (body: Record<string, unknown>, cookie = owner.cookie) =>
      api(`${base}/playoffs`, {
        body: { qualifiers: 4, startAt, ...body },
        cookie,
        method: "POST",
      });

    const participantSeed = await seed({}, ana.cookie);
    expect(participantSeed.status).toBe(403);
    const missingStart = await seed({ startAt: undefined });
    expect(missingStart.status).toBe(400);

    const noVenue = await json<ErrorBody>(await seed({ publish: true }), 400);
    expect(noVenue.code).toBe("VENUE_REQUIRED");

    const tooMany = await json<ErrorBody>(await seed({ qualifiers: 6 }), 400);
    expect(tooMany).toMatchObject({
      code: "NOT_ENOUGH_ELIGIBLE",
      details: { eligible: 4, requested: 6 },
    });

    const created = await json<PlayoffSeedResponse>(
      await seed({ courtLabels: ["Court 1", "Court 2"], name: "Team Finals" }),
      201
    );
    expect(created.bracket).toEqual({ matchesCount: 3, rounds: 2 });
    expect(created.event).toMatchObject({
      name: "Team Finals",
      organizationId: club.id,
      organizerUserId: owner.id,
      status: "draft",
      venueId: null,
    });
    const eventId = created.event.id;
    const db = testDb();
    const [storedEvent] = await db
      .select()
      .from(eventTable)
      .where(eq(eventTable.id, eventId));
    expect(storedEvent?.eventType).toBe("league");
    expect(storedEvent?.organizationId).toBe(club.id);

    const captainIds = new Set(teams.map((team) => team.captainUserId));
    expect(created.seeded).toHaveLength(4);
    expect(created.seeded.map((entrant) => entrant.seed)).toEqual([1, 2, 3, 4]);
    for (const entrant of created.seeded) {
      expect(entrant.subjectType).toBe("team");
      expect(captainIds.has(entrant.representativeUserId)).toBe(true);
      expect(entrant.teamId).toBe(entrant.subjectId);
      expect(teams.some((team) => team.name === entrant.label)).toBe(true);
    }

    const registrations = await db
      .select()
      .from(eventRegistration)
      .where(eq(eventRegistration.eventId, eventId))
      .orderBy(asc(eventRegistration.seed));
    expect(registrations.map((row) => row.seed)).toEqual([1, 2, 3, 4]);
    expect(registrations.map((row) => row.userId)).toEqual(
      created.seeded.map((entrant) => entrant.representativeUserId)
    );
    expect(registrations.every((row) => row.status === "registered")).toBe(
      true
    );

    const matches = await db
      .select()
      .from(eventMatch)
      .where(eq(eventMatch.eventId, eventId));
    expect(matches).toHaveLength(3);
    const firstRound = matches.filter((match) => match.round === 1);
    const secondRound = matches.filter((match) => match.round === 2);
    expect(firstRound).toHaveLength(2);
    expect(secondRound).toHaveLength(1);
    for (const match of firstRound) {
      expect(match.sideOneLabel).toBeTruthy();
      expect(match.sideOneTeamId).toBeTruthy();
      expect(match.sideTwoLabel).toBeTruthy();
      expect(match.sideTwoTeamId).toBeTruthy();
    }
    expect(secondRound[0]?.sideOneLabel).toBeNull();

    const linked = await leagueRow(record.id);
    expect(linked?.playoffEventId).toBe(eventId);
    expect(linked?.playoffSeededAt).not.toBeNull();
    expect(linked?.status).toBe("playoffs");

    const summary = await json<{
      playoff: {
        event: {
          id: string;
          name: string;
          slug: string | null;
          startsAt: string;
          status: string;
        };
        eventId: string;
        seededAt: string | null;
      };
    }>(await api(`${base}/playoffs`, { cookie: owner.cookie }), 200);
    expect(summary.playoff).toMatchObject({
      event: {
        id: eventId,
        name: "Team Finals",
        slug: null,
        status: "draft",
      },
      eventId,
    });
    expect(summary.playoff.seededAt).not.toBeNull();

    const already = await json<ErrorBody>(await seed({}), 409);
    expect(already).toMatchObject({
      code: "PLAYOFF_ALREADY_SEEDED",
      details: { eventId },
    });

    const replaced = await json<PlayoffSeedResponse>(
      await seed({ name: "Team Finals v2", replaceExisting: true }),
      201
    );
    expect(replaced.event.id).not.toBe(eventId);
    expect((await leagueField(record.id, "playoffEventId")) ?? "").toBe(
      replaced.event.id
    );
    const summaryAfter = await json<{
      playoff: { event: { id: string; name: string } };
    }>(await api(`${base}/playoffs`, { cookie: owner.cookie }), 200);
    expect(summaryAfter.playoff.event).toMatchObject({
      id: replaced.event.id,
      name: "Team Finals v2",
    });

    // Bracket GET resolves round-1 labels and later-round labels once a winner advances.
    const anon = await api(`/api/v1/events/${replaced.event.id}/bracket`);
    expect(anon.status).toBe(404);
    const bracket = await json<{ matches: BracketMatch[] }>(
      await api(`/api/v1/events/${replaced.event.id}/bracket`, {
        cookie: owner.cookie,
      }),
      200
    );
    expect(bracket.matches).toHaveLength(3);
    const seededLabels = new Set(
      replaced.seeded.map((entrant) => entrant.label)
    );
    for (const row of bracket.matches.filter(
      (item) => item.match.round === 1
    )) {
      expect(seededLabels.has(row.sideOneLabel ?? "")).toBe(true);
      expect(seededLabels.has(row.sideTwoLabel ?? "")).toBe(true);
      expect(row.match.sideOneTeamId).toBeTruthy();
      expect(row.match.sideTwoTeamId).toBeTruthy();
    }
    const final = bracket.matches.find((item) => item.match.round === 2);
    expect(final?.sideOneLabel).toBeNull();
    const topSeed = replaced.seeded.find((entrant) => entrant.seed === 1);
    await db
      .update(eventMatch)
      .set({ playerOneUserId: topSeed?.representativeUserId ?? null })
      .where(eq(eventMatch.id, final?.match.id as string));
    const advanced = await json<{ matches: BracketMatch[] }>(
      await api(`/api/v1/events/${replaced.event.id}/bracket`, {
        cookie: owner.cookie,
      }),
      200
    );
    const updatedFinal = advanced.matches.find(
      (item) => item.match.round === 2
    );
    expect(updatedFinal?.sideOneLabel).toBe(topSeed?.label);
    expect(updatedFinal?.match.sideOneLabel).toBe(topSeed?.label);
  });

  it("requires a division when standings span multiple divisions and seeds the chosen one", async () => {
    const { owner, record, teams } = await setupTeamLeague();
    const base = `/api/v1/leagues/${record.id}`;
    const divA = await json<{ division: DivisionRow }>(
      await api(`${base}/divisions`, {
        body: { name: "A" },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const divB = await json<{ division: DivisionRow }>(
      await api(`${base}/divisions`, {
        body: { name: "B" },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    // Move teams into divisions directly through the team PATCH route.
    const assign = (teamId: string, divisionId: string) =>
      api(`${base}/teams/${teamId}`, {
        body: { divisionId },
        cookie: owner.cookie,
        method: "PATCH",
      });
    const assignOk = async (teamId: string, divisionId: string) => {
      const response = await assign(teamId, divisionId);
      expect(response.status).toBe(200);
    };
    await assignOk(teams[0]?.id as string, divA.division.id);
    await assignOk(teams[1]?.id as string, divA.division.id);
    await assignOk(teams[2]?.id as string, divB.division.id);
    await assignOk(teams[3]?.id as string, divB.division.id);
    // Sync roster division too so both team and member divisions line up.
    await testDb()
      .update(leagueTable)
      .set({ updatedAt: new Date() })
      .where(eq(leagueTable.id, record.id));

    const startAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const divisionRequired = await json<ErrorBody>(
      await api(`${base}/playoffs`, {
        body: { qualifiers: 2, startAt },
        cookie: owner.cookie,
        method: "POST",
      }),
      422
    );
    expect(divisionRequired.code).toBe("DIVISION_REQUIRED");

    const unknownDivision = await json<ErrorBody>(
      await api(`${base}/playoffs`, {
        body: { divisionId: "missing-division", qualifiers: 2, startAt },
        cookie: owner.cookie,
        method: "POST",
      }),
      404
    );
    expect(unknownDivision.code).toBe("DIVISION_NOT_FOUND");

    const seeded = await json<PlayoffSeedResponse>(
      await api(`${base}/playoffs`, {
        body: {
          divisionId: divA.division.id,
          qualifiers: 2,
          startAt,
        },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(seeded.bracket).toEqual({ matchesCount: 1, rounds: 1 });
    expect(seeded.seeded).toHaveLength(2);
    const divisionNames = new Set(["Aces", "Cats"]);
    for (const entrant of seeded.seeded) {
      expect(divisionNames.has(entrant.label)).toBe(true);
    }
  });

  it("excludes ineligible teams from playoff seeding unless explicitly included", async () => {
    const { owner, players, record, teams } = await setupTeamLeague({
      participationGraceSessions: 0,
      participationMinPct: 50,
    });
    const [ana, ben, cy, di, ed, fay] = players;
    const first = teams[0]?.id as string;
    const second = teams[1]?.id as string;
    const third = teams[2]?.id as string;

    const session1 = await createSession(owner, record.id);
    await setSession(session1.id, { status: "completed" });
    await insertMatchup({
      leagueId: record.id,
      scores: [11, 5],
      sessionId: session1.id,
      sideA: [ana.id, ben.id],
      sideATeamId: first,
      sideB: [cy.id, di.id],
      sideBTeamId: second,
      status: "completed",
    });
    const session2 = await createSession(owner, record.id);
    await setSession(session2.id, { status: "completed" });
    await insertMatchup({
      leagueId: record.id,
      scores: [11, 7],
      sessionId: session2.id,
      sideA: [ana.id, ben.id],
      sideATeamId: first,
      sideB: [ed.id, fay.id],
      sideBTeamId: third,
      status: "completed",
    });

    const base = `/api/v1/leagues/${record.id}`;
    const startAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const notEnough = await json<ErrorBody>(
      await api(`${base}/playoffs`, {
        body: { qualifiers: 4, startAt },
        cookie: owner.cookie,
        method: "POST",
      }),
      400
    );
    expect(notEnough).toMatchObject({
      code: "NOT_ENOUGH_ELIGIBLE",
      details: { eligible: 3, requested: 4 },
    });

    const included = await json<PlayoffSeedResponse>(
      await api(`${base}/playoffs`, {
        body: { includeIneligible: true, qualifiers: 4, startAt },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(included.seeded).toHaveLength(4);
    const eligibleLabels = new Set([
      teams[0]?.name,
      teams[1]?.name,
      teams[2]?.name,
    ]);
    expect(
      included.seeded
        .slice(0, 3)
        .every((entrant) => eligibleLabels.has(entrant.label))
    ).toBe(true);
    expect(included.seeded[3]?.label).toBe(teams[3]?.name);
  });

  it("rejects an in-flight seeding claim and removes its bracket when the seeding CAS loses", async () => {
    const { owner, record } = await setupTeamLeague();
    const base = `/api/v1/leagues/${record.id}`;
    const startAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const db = testDb();
    await updateLeague(record.id, { playoffSeededAt: new Date() });
    const inFlight = await json<ErrorBody>(
      await api(`${base}/playoffs`, {
        body: { qualifiers: 4, startAt },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(inFlight.code).toBe("PLAYOFF_ALREADY_SEEDED");
    expect(await db.select().from(eventTable)).toHaveLength(0);

    await updateLeague(record.id, { playoffSeededAt: null });
    const competingSeedAt = new Date(Date.now() + 5000);
    let raced = false;
    const hooked = envWithDbHook(env, async ({ batch, sql }) => {
      if (
        !raced &&
        batch?.some(
          (statement) =>
            statement.sql.includes('update "league"') &&
            statement.sql.includes('"playoff_event_id" =')
        )
      ) {
        raced = true;
        await updateLeague(record.id, { playoffSeededAt: competingSeedAt });
        void sql;
      }
    });
    const lost = await json<ErrorBody>(
      await api(
        `${base}/playoffs`,
        {
          body: { qualifiers: 4, startAt },
          cookie: owner.cookie,
          method: "POST",
        },
        hooked
      ),
      409
    );
    expect(lost.code).toBe("PLAYOFF_ALREADY_SEEDED");
    expect(raced).toBe(true);
    const league = await leagueRow(record.id);
    expect(league?.playoffEventId).toBeNull();
    expect(league?.playoffSeededAt?.getTime()).toBe(competingSeedAt.getTime());
    expect(await db.select().from(eventTable)).toHaveLength(0);
    expect(await db.select().from(eventMatch)).toHaveLength(0);
    expect(await db.select().from(eventRegistration)).toHaveLength(0);
  });
});
