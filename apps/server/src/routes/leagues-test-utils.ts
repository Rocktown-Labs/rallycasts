import { createDb } from "@rallycaststv/db";
import { user as userTable } from "@rallycaststv/db/schema/auth";
import {
  league as leagueTable,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect } from "vitest";

import app from "../index";
import { createId } from "../lib/ids";
import { scoreMatchup } from "../lib/league/scoring";
import type { ScoreInput } from "../lib/league/scoring";
import type { MatchupType } from "../lib/league/types";
import type { LeagueSummary } from "./leagues";
import type { SessionRow } from "./leagues/sessions";
import type { RosterMemberRow } from "./leagues/shared";

export interface TestUser {
  cookie: string;
  id: string;
  name: string;
  username: string;
}

export interface ErrorBody {
  code: string;
  details?: Record<string, unknown>;
  message: string;
  [key: string]: unknown;
}

export const testDb = () => createDb(env.DB);

export const api = (
  path: string,
  options: { body?: unknown; cookie?: string; method?: string } = {},
  customEnv?: typeof env
) => {
  const headers: Record<string, string> = {};
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return app.request(
    path,
    {
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
      headers,
      method: options.method ?? "GET",
    },
    customEnv ?? env
  );
};

export interface DbHookContext {
  batch?: { params: unknown[]; sql: string }[];
  params: unknown[];
  sql: string;
}

/**
 * Wraps the test env's D1 binding so a test can interleave another database
 * write (or request) right before a matching statement or batch executes,
 * simulating a concurrent request inside a read→write window.
 */
export const envWithDbHook = (
  baseEnv: typeof env,
  hook: (context: DbHookContext) => Promise<void> | void
): typeof env => {
  const db = baseEnv.DB;
  // Capture the native binding methods once. Sentry's test instrumentation
  // proxies `prepare`/`batch`/statement methods, so calling methods dynamically
  // through a proxy can recurse or overwrite the real D1 binding.
  const rawPrepare = db.prepare.bind(db);
  const rawBatch = db.batch.bind(db);
  const rawStatements = new WeakMap<object, D1PreparedStatement>();
  const statementMeta = new WeakMap<
    object,
    { params: unknown[]; sql: string }
  >();
  const wrapStatement = (
    stmt: D1PreparedStatement,
    sql: string,
    params: unknown[]
  ): D1PreparedStatement => {
    type StatementCall = (...args: unknown[]) => Promise<unknown>;
    const rawBind = stmt.bind.bind(stmt);
    const rawRun = stmt.run.bind(stmt) as unknown as StatementCall;
    const rawAll = stmt.all.bind(stmt) as unknown as StatementCall;
    const rawRaw = stmt.raw.bind(stmt) as unknown as StatementCall;
    const rawFirst = stmt.first.bind(stmt) as unknown as StatementCall;
    const wrapped: D1PreparedStatement = new Proxy(stmt, {
      get(_target, prop) {
        if (prop === "bind") {
          return (...bound: unknown[]) =>
            wrapStatement(rawBind(...bound), sql, bound);
        }
        if (prop === "all") {
          return async (...args: unknown[]) => {
            await hook({ params, sql });
            return rawAll(...args);
          };
        }
        if (prop === "run") {
          return async (...args: unknown[]) => {
            await hook({ params, sql });
            return rawRun(...args);
          };
        }
        if (prop === "raw") {
          return async (...args: unknown[]) => {
            await hook({ params, sql });
            return rawRaw(...args);
          };
        }
        if (prop === "first") {
          return async (...args: unknown[]) => {
            await hook({ params, sql });
            return rawFirst(...args);
          };
        }
        const value: unknown = Reflect.get(stmt, prop, stmt);
        return typeof value === "function"
          ? (value as (...callArgs: unknown[]) => unknown).bind(stmt)
          : value;
      },
      set() {
        return true;
      },
    });
    rawStatements.set(wrapped, stmt);
    statementMeta.set(wrapped, { params, sql });
    statementMeta.set(stmt, { params, sql });
    return wrapped;
  };
  const wrappedDb: D1Database = new Proxy(db, {
    get(_target, prop) {
      if (prop === "prepare") {
        return (sql: string) => wrapStatement(rawPrepare(sql), sql, []);
      }
      if (prop === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          const raw = statements.map((stmt) => rawStatements.get(stmt) ?? stmt);
          await hook({
            batch: raw.map(
              (stmt) => statementMeta.get(stmt) ?? { params: [], sql: "" }
            ),
            params: [],
            sql: "batch",
          });
          return rawBatch(raw);
        };
      }
      const value: unknown = Reflect.get(db, prop, db);
      return typeof value === "function"
        ? (value as (...callArgs: unknown[]) => unknown).bind(db)
        : value;
    },
    set() {
      return true;
    },
  });
  return { ...baseEnv, DB: wrappedDb } as typeof env;
};

export const json = async <T>(
  response: Response,
  status: number
): Promise<T> => {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
};

export const signUp = async (name: string): Promise<TestUser> => {
  const username = `lt${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const response = await app.request(
    "/api/auth/sign-up/email",
    {
      body: JSON.stringify({
        email: `${username}@example.com`,
        name,
        password: "password-12345678",
        username,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    env
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    user: { id: string; name?: string; username?: string };
  };
  await testDb()
    .update(userTable)
    .set({ emailVerified: true })
    .where(eq(userTable.id, body.user.id));
  const cookie = response.headers.get("set-cookie");
  if (!cookie) {
    throw new Error("Sign-up did not return a session cookie");
  }
  return {
    cookie,
    id: body.user.id,
    name: body.user.name ?? name,
    username: body.user.username ?? username,
  };
};

export const setupClub = async () => {
  const owner = await signUp("Club Owner");
  const slug = `club-${crypto.randomUUID().slice(0, 8)}`;
  const body = await json<{ organization: { id: string; slug: string } }>(
    await api("/api/v1/organizations", {
      body: { city: "Austin", name: "Test Club", slug, state: "TX" },
      cookie: owner.cookie,
      method: "POST",
    }),
    201
  );
  return { club: body.organization, owner };
};

export const addOrgMember = async (
  owner: TestUser,
  slug: string,
  role: "admin" | "editor",
  username: string
) => {
  const response = await api(`/api/v1/organizations/${slug}/members`, {
    body: { role, username },
    cookie: owner.cookie,
    method: "POST",
  });
  expect(response.status).toBe(200);
};

export const signUpAll = <const T extends readonly string[]>(names: T) =>
  Promise.all(names.map((name) => signUp(name))) as Promise<{
    [K in keyof T]: TestUser;
  }>;

export const createLeague = async (
  owner: TestUser,
  organizationId: string,
  overrides: Record<string, unknown> = {}
) => {
  const body = await json<{ league: LeagueSummary }>(
    await api("/api/v1/leagues", {
      body: {
        containerType: "league",
        locationLabel: "Kanis Park",
        name: "Roster League",
        organizationId,
        sessionFormat: "social_rotate",
        ...overrides,
      },
      cookie: owner.cookie,
      method: "POST",
    }),
    201
  );
  return body.league;
};

export const addToRoster = (
  owner: TestUser,
  leagueId: string,
  body: Record<string, unknown>
) =>
  api(`/api/v1/leagues/${leagueId}/roster`, {
    body,
    cookie: owner.cookie,
    method: "POST",
  });

export const addMemberOk = async (
  owner: TestUser,
  leagueId: string,
  player: TestUser,
  extra: Record<string, unknown> = {}
) => {
  const body = await json<{ member: RosterMemberRow }>(
    await addToRoster(owner, leagueId, {
      username: player.username,
      ...extra,
    }),
    201
  );
  return body.member;
};

/** Adds players one at a time so roster order (and createdAt) is stable. */
export const addMembersInOrder = async (
  owner: TestUser,
  leagueId: string,
  players: readonly TestUser[],
  extra: (index: number) => Record<string, unknown> = () => ({})
) => {
  for (const [index, player] of players.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- roster order is part of what the tests assert
    await addMemberOk(owner, leagueId, player, extra(index));
  }
};

export const createSession = async (
  owner: TestUser,
  leagueId: string,
  scheduledAt = new Date(Date.now() - 5 * 60_000)
) => {
  const body = await json<{ session: SessionRow }>(
    await api(`/api/v1/leagues/${leagueId}/sessions`, {
      body: { scheduledAt: scheduledAt.toISOString() },
      cookie: owner.cookie,
      method: "POST",
    }),
    201
  );
  return body.session;
};

export const startSession = async (
  owner: TestUser,
  leagueId: string,
  sessionId: string
) =>
  json<{ league: LeagueSummary; session: SessionRow }>(
    await api(`/api/v1/leagues/${leagueId}/sessions/${sessionId}/start`, {
      body: {},
      cookie: owner.cookie,
      method: "POST",
    }),
    200
  );

export const checkInPlayer = (
  owner: TestUser,
  leagueId: string,
  sessionId: string,
  userId: string,
  extra: Record<string, unknown> = {}
) =>
  api(`/api/v1/leagues/${leagueId}/sessions/${sessionId}/check-ins`, {
    body: { userId, ...extra },
    cookie: owner.cookie,
    method: "POST",
  });

export const leagueRow = async (leagueId: string) => {
  const [row] = await testDb()
    .select()
    .from(leagueTable)
    .where(eq(leagueTable.id, leagueId));
  return row;
};

export const leagueField = async <
  K extends keyof typeof leagueTable.$inferSelect,
>(
  leagueId: string,
  key: K
) => {
  const row = await leagueRow(leagueId);
  return row?.[key];
};

export const updateLeague = async (
  leagueId: string,
  values: Partial<typeof leagueTable.$inferInsert>
) => {
  await testDb()
    .update(leagueTable)
    .set(values)
    .where(eq(leagueTable.id, leagueId));
};

export const setSession = (
  sessionId: string,
  values: Partial<typeof leagueSession.$inferInsert>
) =>
  testDb()
    .update(leagueSession)
    .set(values)
    .where(eq(leagueSession.id, sessionId));

// oxlint-disable-next-line complexity -- fixture accepts every optional matchup column.
export const insertMatchup = async (args: {
  leagueId: string;
  sessionId: string;
  status:
    | "scheduled"
    | "completed"
    | "in_progress"
    | "disputed"
    | "forfeit"
    | "void";
  sideA: string[];
  sideB: string[];
  sideATeamId?: string | null;
  sideBTeamId?: string | null;
  sideALabel?: string | null;
  sideBLabel?: string | null;
  roundNumber?: number;
  scores?: [number, number];
  dueAt?: Date | null;
  scheduledFor?: Date | null;
  reportedAt?: Date | null;
  reportedByUserId?: string | null;
  scoredByUserId?: string | null;
  bestOf?: 1 | 3 | 5;
  pointTarget?: number;
  winBy?: number;
  forfeitWinner?: "a" | "b";
  games?: { a: number; b: number }[];
  matchupType?: MatchupType;
}) => {
  const db = testDb();
  const id = createId();
  const scored = args.status === "completed" || args.status === "forfeit";
  if (
    !scored &&
    (args.scores !== undefined ||
      args.games !== undefined ||
      args.forfeitWinner !== undefined)
  ) {
    throw new Error(
      `Cannot attach scores to a ${args.status} matchup fixture; use completed or forfeit`
    );
  }
  const bestOf = args.bestOf ?? 1;
  const pointTarget = args.pointTarget ?? 11;
  const winBy = args.winBy ?? 2;
  const [a, b] = args.scores ?? [11, 5];
  let gamesJson: string | null = null;
  let sideAScore: number | null = null;
  let sideBScore: number | null = null;
  let winnerSide: "a" | "b" | null = null;
  let scoreInput: ScoreInput | null = null;
  if (args.status === "forfeit") {
    let forfeitWinner = args.forfeitWinner ?? null;
    if (!forfeitWinner && a !== b) {
      forfeitWinner = a > b ? "a" : "b";
    }
    if (!forfeitWinner) {
      throw new Error("Forfeit fixture needs a winning side");
    }
    scoreInput = { forfeitWinner };
  } else if (args.status === "completed") {
    scoreInput = {
      games: args.games ?? (args.scores ? [{ a, b }] : [{ a: 11, b: 5 }]),
    };
  }
  if (scoreInput) {
    const result = scoreMatchup(scoreInput, { bestOf, pointTarget, winBy });
    if (!result.ok) {
      throw new Error(result.message);
    }
    const { games, pointsA, pointsB, winnerSide: scoredWinner } = result.value;
    gamesJson = JSON.stringify(games);
    sideAScore = pointsA;
    sideBScore = pointsB;
    winnerSide = scoredWinner;
  }
  await db.insert(leagueSessionMatchup).values({
    bestOf,
    completedAt: scored ? new Date() : null,
    dueAt: args.dueAt ?? null,
    gamesJson,
    id,
    leagueId: args.leagueId,
    matchupType: args.matchupType ?? "doubles",
    pointTarget,
    reportedAt: args.reportedAt ?? null,
    reportedByUserId: args.reportedByUserId ?? null,
    roundNumber: args.roundNumber ?? 1,
    scheduledFor: args.scheduledFor ?? null,
    scoredByUserId: args.scoredByUserId ?? null,
    sessionId: args.sessionId,
    sideALabel: args.sideALabel ?? null,
    sideAScore,
    sideATeamId: args.sideATeamId ?? null,
    sideBLabel: args.sideBLabel ?? null,
    sideBScore,
    sideBTeamId: args.sideBTeamId ?? null,
    status: args.status,
    winBy,
    winnerSide,
  });
  const players = [
    ...args.sideA.map((userId, slot) => ({ side: "a" as const, slot, userId })),
    ...args.sideB.map((userId, slot) => ({ side: "b" as const, slot, userId })),
  ];
  if (players.length > 0) {
    await db
      .insert(leagueSessionMatchupPlayer)
      .values(
        players.map((player) => ({ id: createId(), matchupId: id, ...player }))
      );
  }
  return id;
};
