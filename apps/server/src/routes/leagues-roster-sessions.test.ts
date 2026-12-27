import { createDb } from "@rallycaststv/db";
import {
  league as leagueTable,
  leagueCheckIn,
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
import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import app from "../index";
import { createId } from "../lib/ids";
import type { LeagueSummary } from "./leagues";
import type { SessionRow } from "./leagues/sessions";
import type { DivisionRow, RosterMemberRow, TeamRow } from "./leagues/shared";

interface TestUser {
  cookie: string;
  id: string;
  name: string;
  username: string;
}

interface ErrorBody {
  code: string;
  message: string;
  [key: string]: unknown;
}

interface CheckInBody {
  availableFromRound: number;
  late: boolean;
  method: string;
  status: string;
  userId: string;
}

interface Counts {
  checkedIn: number;
  notCheckedIn: number;
  playing: number;
  roster: number;
  sittingOut: number;
}

const testDb = () => createDb(env.DB);

const api = (
  path: string,
  options: { body?: unknown; cookie?: string; method?: string } = {}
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
    env
  );
};

const json = async <T>(response: Response, status: number): Promise<T> => {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
};

const signUp = async (name: string): Promise<TestUser> => {
  const username = `rs${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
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
  return {
    cookie: response.headers.get("set-cookie") ?? "",
    id: body.user.id,
    name: body.user.name ?? name,
    username: body.user.username ?? username,
  };
};

const setupClub = async () => {
  const owner = await signUp("Club Owner");
  const slug = `club-${crypto.randomUUID().slice(0, 8)}`;
  const body = await json<{ organization: { id: string; slug: string } }>(
    await api("/api/v1/organizations", {
      body: { city: "Austin", name: "Roster Club", slug, state: "TX" },
      cookie: owner.cookie,
      method: "POST",
    }),
    201
  );
  return { club: body.organization, owner };
};

const addOrgMember = async (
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

const signUpAll = <const T extends readonly string[]>(names: T) =>
  Promise.all(names.map((name) => signUp(name))) as Promise<{
    [K in keyof T]: TestUser;
  }>;

const statusOf = async (response: Promise<Response>) => {
  const resolved = await response;
  return resolved.status;
};

/** Adds players one at a time so roster order (and createdAt) is stable. */
const addMembersInOrder = async (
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

const createLeague = async (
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

const addToRoster = (
  owner: TestUser,
  leagueId: string,
  body: Record<string, unknown>
) =>
  api(`/api/v1/leagues/${leagueId}/roster`, {
    body,
    cookie: owner.cookie,
    method: "POST",
  });

const addMemberOk = async (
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

const createSession = async (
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

const issueToken = async (
  owner: TestUser,
  leagueId: string,
  sessionId: string,
  rotate?: boolean
) =>
  json<{ expiresAt: string; opensAt: string; path: string; token: string }>(
    await api(
      `/api/v1/leagues/${leagueId}/sessions/${sessionId}/check-in-token`,
      {
        body: rotate === undefined ? {} : { rotate },
        cookie: owner.cookie,
        method: "POST",
      }
    ),
    200
  );

const scan = (token: string, player?: TestUser) =>
  api(`/api/v1/leagues/check-in/${token}`, {
    body: { source: "qr" },
    cookie: player?.cookie,
    method: "POST",
  });

const leagueRow = async (leagueId: string) => {
  const [row] = await testDb()
    .select()
    .from(leagueTable)
    .where(eq(leagueTable.id, leagueId));
  return row;
};

const leagueField = async <K extends keyof typeof leagueTable.$inferSelect>(
  leagueId: string,
  key: K
) => {
  const row = await leagueRow(leagueId);
  return row?.[key];
};

const setSession = (
  sessionId: string,
  values: Partial<typeof leagueSession.$inferInsert>
) =>
  testDb()
    .update(leagueSession)
    .set(values)
    .where(eq(leagueSession.id, sessionId));

const winnerOf = (a: number, b: number) => (a > b ? "a" : "b");

const insertMatchup = async (args: {
  leagueId: string;
  sessionId: string;
  status: "scheduled" | "completed" | "in_progress" | "disputed";
  sideA: string[];
  sideB: string[];
  sideATeamId?: string | null;
  sideBTeamId?: string | null;
  roundNumber?: number;
  scores?: [number, number];
}) => {
  const db = testDb();
  const id = createId();
  const completed = args.status === "completed";
  const [a, b] = args.scores ?? [11, 5];
  await db.insert(leagueSessionMatchup).values({
    completedAt: completed ? new Date() : null,
    gamesJson: completed ? JSON.stringify([{ a, b }]) : null,
    id,
    leagueId: args.leagueId,
    matchupType: "doubles",
    roundNumber: args.roundNumber ?? 1,
    sessionId: args.sessionId,
    sideAScore: completed ? a : null,
    sideATeamId: args.sideATeamId ?? null,
    sideBScore: completed ? b : null,
    sideBTeamId: args.sideBTeamId ?? null,
    status: args.status,
    winnerSide: completed ? winnerOf(a, b) : null,
  });
  const players = [
    ...args.sideA.map((userId, slot) => ({ side: "a" as const, slot, userId })),
    ...args.sideB.map((userId, slot) => ({ side: "b" as const, slot, userId })),
  ];
  await db
    .insert(leagueSessionMatchupPlayer)
    .values(
      players.map((player) => ({ id: createId(), matchupId: id, ...player }))
    );
  return id;
};

/** Formats an ISO instant as a Chicago wall-clock string. */
const local = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone: "America/Chicago",
    year: "numeric",
  }).format(new Date(iso));

const setupCheckIn = async (leagueOverrides: Record<string, unknown> = {}) => {
  const { club, owner } = await setupClub();
  const record = await createLeague(owner, club.id, leagueOverrides);
  const players = await signUpAll(["Ana", "Ben", "Cy", "Di"] as const);
  await addMembersInOrder(owner, record.id, players, (index) => ({
    rating: 3 + index * 0.25,
  }));
  const session = await createSession(owner, record.id);
  return { owner, players, record, session };
};

// ---------------------------------------------------------------------------

describe("league roster & sessions: access", () => {
  it("rejects editors and outsiders with 403 and lets admins manage", async () => {
    const { club, owner } = await setupClub();
    const editor = await signUp("Editor");
    const admin = await signUp("Admin");
    const outsider = await signUp("Outsider");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    await addOrgMember(owner, club.slug, "admin", admin.username);
    const record = await createLeague(owner, club.id);
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}`;

    const probes: [string, string, unknown?][] = [
      ["GET", `${base}/roster`],
      ["POST", `${base}/roster`, { username: outsider.username }],
      ["GET", `${base}/divisions`],
      ["POST", `${base}/divisions`, { name: "A" }],
      ["GET", `${base}/teams`],
      ["GET", `${base}/sessions`],
      [
        "POST",
        `${base}/sessions/generate`,
        { count: 1, startAt: new Date().toISOString() },
      ],
      ["POST", `${base}/sessions/${session.id}/start`, {}],
      ["POST", `${base}/sessions/${session.id}/end`, {}],
      ["POST", `${base}/sessions/${session.id}/check-in-token`, {}],
      ["GET", `${base}/sessions/${session.id}/check-ins`],
      [
        "POST",
        `${base}/sessions/${session.id}/check-ins`,
        { userId: outsider.id },
      ],
    ];
    const denied = await Promise.all(
      [editor, outsider].flatMap((member) =>
        probes.map(async ([method, path, body]) => {
          const response = await api(path, {
            body,
            cookie: member.cookie,
            method,
          });
          return json<ErrorBody>(response, 403);
        })
      )
    );
    for (const error of denied) {
      expect(error.code).toBe("ORG_MANAGER_REQUIRED");
    }
    expect(
      await statusOf(api(`${base}/roster`, { cookie: admin.cookie }))
    ).toBe(200);
    expect(
      await statusOf(
        api(`/api/v1/leagues/${createId()}/roster`, { cookie: owner.cookie })
      )
    ).toBe(404);
    expect(await statusOf(api(`${base}/roster`))).toBe(401);
  });
});

describe("league roster", () => {
  it("adds by username or id, rejects duplicates and over-capacity, recomputes units", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, { maxUnits: 4 });
    const players = await signUpAll(["Ana", "Ben", "Cy", "Di", "Ed"] as const);
    const [ana, ben, cy, di, ed] = players;

    const first = await addMemberOk(owner, record.id, ana, { rating: 3.5 });
    expect(first).toMatchObject({ active: true, rating: 3.5, userId: ana.id });
    await json(await addToRoster(owner, record.id, { userId: ben.id }), 201);

    const duplicate = await json<ErrorBody>(
      await addToRoster(owner, record.id, {
        username: ana.username.toUpperCase(),
      }),
      409
    );
    expect(duplicate.code).toBe("ALREADY_ON_ROSTER");
    const unknown = await json<ErrorBody>(
      await addToRoster(owner, record.id, { username: "nobody-here" }),
      404
    );
    expect(unknown.code).toBe("USER_NOT_FOUND");
    expect(await statusOf(addToRoster(owner, record.id, {}))).toBe(400);

    await addMemberOk(owner, record.id, cy);
    await addMemberOk(owner, record.id, di);
    const full = await json<ErrorBody>(
      await addToRoster(owner, record.id, { username: ed.username }),
      409
    );
    expect(full).toMatchObject({
      code: "CAPACITY_REACHED",
      details: { activeCount: 4, maxUnits: 4, required: 1 },
    });
    expect(await leagueField(record.id, "currentUnits")).toBe(4);

    const roster = await json<{
      counts: { activeMembers: number };
      members: RosterMemberRow[];
    }>(
      await api(`/api/v1/leagues/${record.id}/roster`, {
        cookie: owner.cookie,
      }),
      200
    );
    expect(roster.counts.activeMembers).toBe(4);
    expect(roster.members.map((member) => member.userId)).toContain(di.id);
  });

  it("exports a manager-only CSV with exact columns and active filtering", async () => {
    const { club, owner } = await setupClub();
    const outsider = await signUp("CSV Outsider");
    const player = await signUp("CSV Player");
    const record = await createLeague(owner, club.id);
    const member = await addMemberOk(owner, record.id, player, { rating: 3.5 });
    const path = `/api/v1/leagues/${record.id}/roster.csv`;
    const response = await api(path, { cookie: owner.cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "text/csv; charset=utf-8"
    );
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="league-${record.id}-roster.csv"`
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const header =
      "display_name,username,team_name,division_name,active,squad_line,is_sub,payment_status,rating,created_at";
    const csv = await response.text();
    expect(csv.startsWith(`${header}\r\n`)).toBe(true);
    expect(csv).toContain(
      `${player.name},${player.username},,,true,STARTER,false,free,3.5,`
    );
    expect(csv).not.toContain(player.id);
    expect(csv).not.toContain(`${player.username}@example.com`);
    expect(csv).not.toContain(member.id);

    await testDb()
      .update(leagueRosterMember)
      .set({ active: false })
      .where(eq(leagueRosterMember.id, member.id));
    const activeOnly = await api(path, { cookie: owner.cookie });
    expect(await activeOnly.text()).toBe(`${header}\r\n`);
    const withInactive = await api(`${path}?includeInactive=1`, {
      cookie: owner.cookie,
    });
    expect(await withInactive.text()).toContain(
      `${player.name},${player.username},,,false,STARTER,false,free,3.5,`
    );
    const denied = await api(path, { cookie: outsider.cookie });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "ORG_MANAGER_REQUIRED" });
  });

  it("hard-deletes members without history, deactivates with history, and reactivates", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id);
    const [ana, ben, cy, di] = await signUpAll([
      "Ana",
      "Ben",
      "Cy",
      "Di",
    ] as const);
    const anaRow = await addMemberOk(owner, record.id, ana);
    const benRow = await addMemberOk(owner, record.id, ben);
    await addMemberOk(owner, record.id, cy);
    await addMemberOk(owner, record.id, di);
    const session = await createSession(owner, record.id);
    await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ana.id, cy.id],
      sideB: [di.id],
      status: "completed",
    });

    const removed = await json<{ deactivated: boolean }>(
      await api(`/api/v1/leagues/${record.id}/roster/${benRow.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(removed).toMatchObject({ deactivated: false, deleted: true });
    const benRows = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, benRow.id));
    expect(benRows).toHaveLength(0);

    const kept = await json<{ deactivated: boolean; member: RosterMemberRow }>(
      await api(`/api/v1/leagues/${record.id}/roster/${anaRow.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(kept.deactivated).toBe(true);
    expect(kept.member.active).toBe(false);
    expect(await leagueField(record.id, "currentUnits")).toBe(2);

    const back = await json<{ member: RosterMemberRow; reactivated: boolean }>(
      await addToRoster(owner, record.id, { userId: ana.id }),
      201
    );
    expect(back.reactivated).toBe(true);
    expect(back.member.id).toBe(anaRow.id);
    expect(back.member.active).toBe(true);
    expect(await leagueField(record.id, "currentUnits")).toBe(3);

    // A payment row (even unpaid) keeps the member instead of cascading it away.
    const eve = await signUp("Eve");
    const eveRow = await addMemberOk(owner, record.id, eve);
    await testDb().insert(leaguePayment).values({
      amountCents: 2000,
      id: createId(),
      leagueId: record.id,
      organizationId: club.id,
      rosterMemberId: eveRow.id,
      userId: eve.id,
    });
    const paid = await json<{ deactivated: boolean; deleted: boolean }>(
      await api(`/api/v1/leagues/${record.id}/roster/${eveRow.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(paid).toMatchObject({ deactivated: true, deleted: false });
  });

  it("manages fixed teams: 2-starter cap, one active team per player, subs", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      sessionFormat: "fixed_shuffle",
    });
    const [ana, ben, cy, di, ed] = await signUpAll([
      "Ana",
      "Ben",
      "Cy",
      "Di",
      "Ed",
    ] as const);
    const base = `/api/v1/leagues/${record.id}`;

    const created = await json<{ team: TeamRow }>(
      await api(`${base}/teams`, {
        body: { captainUserId: ana.id, name: "Aces", partnerUserId: ben.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const { team } = created;
    expect(team.name).toBe("Aces");
    expect(await leagueField(record.id, "currentUnits")).toBe(2);

    const third = await json<ErrorBody>(
      await api(`${base}/teams/${team.id}/members`, {
        body: { userId: cy.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(third.code).toBe("TEAM_FULL");

    const otherTeam = await json<ErrorBody>(
      await api(`${base}/teams`, {
        body: { captainUserId: cy.id, name: "Bees", partnerUserId: ana.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(otherTeam.code).toBe("ALREADY_ON_TEAM");

    const badSub = await json<ErrorBody>(
      await api(`${base}/teams/${team.id}/subs`, {
        body: { subForUserId: cy.id, userId: cy.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      422
    );
    expect(badSub.code).toBe("VALIDATION_ERROR");

    const sub = await json<{ member: RosterMemberRow }>(
      await api(`${base}/teams/${team.id}/subs`, {
        body: { subForUserId: ana.id, userId: cy.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(sub.member).toMatchObject({
      isSub: true,
      subForUserId: ana.id,
      teamId: team.id,
    });

    // Second team; then a starter of Aces can't be added to it.
    const bees = await json<{ team: TeamRow }>(
      await api(`${base}/teams`, {
        body: { captainUserId: di.id, name: "Bees" },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const twoTeams = await json<ErrorBody>(
      await api(`${base}/teams/${bees.team.id}/members`, {
        body: { userId: ben.id },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(twoTeams.code).toBe("ALREADY_ON_TEAM");
    await json(
      await api(`${base}/teams/${bees.team.id}/members`, {
        body: { username: ed.username },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );

    // Removing a starter clears the sub pointing at them.
    await json(
      await api(`${base}/teams/${team.id}/members/${ana.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    const [cyRow] = await testDb()
      .select()
      .from(leagueRosterMember)
      .where(
        and(
          eq(leagueRosterMember.leagueId, record.id),
          eq(leagueRosterMember.userId, cy.id)
        )
      );
    expect(cyRow?.subForUserId).toBeNull();

    // A team with completed matches is deactivated, never hard-deleted.
    const session = await createSession(owner, record.id);
    await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ben.id],
      sideATeamId: team.id,
      sideB: [di.id, ed.id],
      sideBTeamId: bees.team.id,
      status: "completed",
    });
    const hard = await json<ErrorBody>(
      await api(`${base}/teams/${team.id}?hard=1`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      409
    );
    expect(hard.code).toBe("TEAM_HAS_COMPLETED_MATCHES");
    const soft = await json<{ deactivated: boolean }>(
      await api(`${base}/teams/${team.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(soft.deactivated).toBe(true);
    const [teamRecord] = await testDb()
      .select()
      .from(leagueTeam)
      .where(eq(leagueTeam.id, team.id));
    expect(teamRecord?.active).toBe(false);
  });

  it("returns 400 for team routes and team placement in singles leagues", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      matchupType: "singles",
    });
    const ana = await signUp("Ana");
    const ben = await signUp("Ben");
    const base = `/api/v1/leagues/${record.id}`;
    const listed = await json<ErrorBody>(
      await api(`${base}/teams`, { cookie: owner.cookie }),
      400
    );
    expect(listed.code).toBe("SINGLES_NO_TEAMS");
    const created = await json<ErrorBody>(
      await api(`${base}/teams`, {
        body: { captainUserId: ana.id, name: "Solo" },
        cookie: owner.cookie,
        method: "POST",
      }),
      400
    );
    expect(created.code).toBe("SINGLES_NO_TEAMS");
    const partner = await json<ErrorBody>(
      await addToRoster(owner, record.id, {
        partnerUserId: ben.id,
        userId: ana.id,
      }),
      400
    );
    expect(partner.code).toBe("SINGLES_NO_TEAMS");
    await addMemberOk(owner, record.id, ana);
  });

  it("deletes a division and nulls every reference", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      sessionFormat: "fixed_shuffle",
    });
    const base = `/api/v1/leagues/${record.id}`;
    const invalid = await json<ErrorBody>(
      await api(`${base}/divisions`, {
        body: { name: "Bad", skillMax: 3, skillMin: 4 },
        cookie: owner.cookie,
        method: "POST",
      }),
      422
    );
    expect(invalid.code).toBe("VALIDATION_ERROR");
    const { division } = await json<{ division: DivisionRow }>(
      await api(`${base}/divisions`, {
        body: { maxUnits: 16, name: "3.5+", skillMin: 3.5, sortOrder: 1 },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const renamed = await json<{ division: DivisionRow }>(
      await api(`${base}/divisions/${division.id}`, {
        body: { name: "Gold" },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(renamed.division.name).toBe("Gold");

    const ana = await signUp("Ana");
    const member = await addMemberOk(owner, record.id, ana, {
      divisionId: division.id,
    });
    const { team } = await json<{ team: TeamRow }>(
      await api(`${base}/teams`, {
        body: { captainUserId: ana.id, divisionId: division.id, name: "Golds" },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const session = await json<{ session: SessionRow }>(
      await api(`${base}/sessions`, {
        body: {
          divisionId: division.id,
          scheduledAt: new Date().toISOString(),
        },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    const db = testDb();
    await db.insert(leagueStanding).values({
      divisionId: division.id,
      id: createId(),
      leagueId: record.id,
      rank: 1,
      subjectId: team.id,
      subjectType: "team",
    });

    const deleted = await json<{ deleted: boolean }>(
      await api(`${base}/divisions/${division.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(deleted.deleted).toBe(true);
    const [memberRow] = await db
      .select()
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, member.id));
    const [teamRow] = await db
      .select()
      .from(leagueTeam)
      .where(eq(leagueTeam.id, team.id));
    const [sessionRow] = await db
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.id, session.session.id));
    const [standingRow] = await db
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.subjectId, team.id));
    expect(memberRow?.divisionId).toBeNull();
    expect(teamRow?.divisionId).toBeNull();
    expect(sessionRow?.divisionId).toBeNull();
    expect(standingRow?.divisionId).toBeNull();
    const divisions = await db
      .select()
      .from(leagueDivision)
      .where(eq(leagueDivision.id, division.id));
    expect(divisions).toHaveLength(0);
  });
});

describe("league sessions", () => {
  it("generates weekly DST-aware sessions with skip dates and idempotent re-runs", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      dayOfWeek: 2,
      seasonWeeks: 8,
      startTime: "18:30",
      timeZone: "America/Chicago",
    });
    const base = `/api/v1/leagues/${record.id}`;
    const request = {
      count: 4,
      skipDates: ["2027-03-16"],
      startAt: "2027-03-01T12:00:00.000Z",
    };
    const first = await json<{ sessions: SessionRow[]; skipped: unknown[] }>(
      await api(`${base}/sessions/generate`, {
        body: request,
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(first.skipped).toHaveLength(0);
    expect(first.sessions.map((session) => local(session.scheduledAt))).toEqual(
      [
        "2027-03-02, 18:30",
        "2027-03-09, 18:30",
        "2027-03-23, 18:30",
        "2027-03-30, 18:30",
      ]
    );
    // US DST starts 2027-03-14: the UTC hour shifts, local time holds.
    expect(first.sessions[1]?.scheduledAt).toBe("2027-03-10T00:30:00.000Z");
    expect(first.sessions[2]?.scheduledAt).toBe("2027-03-23T23:30:00.000Z");
    expect(first.sessions.map((session) => session.sessionNumber)).toEqual([
      1, 2, 3, 4,
    ]);

    const rerun = await json<{ sessions: SessionRow[]; skipped: unknown[] }>(
      await api(`${base}/sessions/generate`, {
        body: request,
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(rerun.sessions).toHaveLength(0);
    expect(rerun.skipped).toHaveLength(4);

    const extended = await json<{ sessions: SessionRow[]; skipped: unknown[] }>(
      await api(`${base}/sessions/generate`, {
        body: { ...request, count: 6 },
        cookie: owner.cookie,
        method: "POST",
      }),
      201
    );
    expect(extended.sessions.map((session) => session.sessionNumber)).toEqual([
      5, 6,
    ]);
    expect(extended.skipped).toHaveLength(4);

    const listed = await json<{ sessions: SessionRow[] }>(
      await api(`${base}/sessions?status=scheduled`, { cookie: owner.cookie }),
      200
    );
    expect(listed.sessions).toHaveLength(6);
    expect(listed.sessions[0]?.checkInTokenActive).toBe(false);
  });

  it("moves status scheduled <-> check_in, cancels, and deletes untouched drafts", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id);
    const base = `/api/v1/leagues/${record.id}`;
    const session = await createSession(owner, record.id);
    const toCheckIn = await json<{ session: SessionRow }>(
      await api(`${base}/sessions/${session.id}`, {
        body: { status: "check_in", title: "Week 1" },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(toCheckIn.session).toMatchObject({
      status: "check_in",
      title: "Week 1",
    });
    const badPatch = await api(`${base}/sessions/${session.id}`, {
      body: { status: "active" },
      cookie: owner.cookie,
      method: "PATCH",
    });
    expect(badPatch.status).toBe(400);

    const draft = await createSession(owner, record.id);
    const deleted = await json<{ deleted: boolean }>(
      await api(`${base}/sessions/${draft.id}`, {
        cookie: owner.cookie,
        method: "DELETE",
      }),
      200
    );
    expect(deleted.deleted).toBe(true);

    const ana = await signUp("Ana");
    const ben = await signUp("Ben");
    await addMemberOk(owner, record.id, ana);
    await addMemberOk(owner, record.id, ben);
    await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ana.id],
      sideB: [ben.id],
      status: "completed",
    });
    const blocked = await json<ErrorBody>(
      await api(`${base}/sessions/${session.id}`, {
        body: { status: "cancelled" },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      409
    );
    expect(blocked.code).toBe("SESSION_HAS_COMPLETED_MATCHES");

    // Cancelling via PATCH revokes the QR, same as DELETE.
    const other = await createSession(owner, record.id);
    const { token } = await issueToken(owner, record.id, other.id);
    await json(
      await api(`${base}/sessions/${other.id}`, {
        body: { status: "cancelled" },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(await statusOf(api(`/api/v1/leagues/check-in/${token}`))).toBe(404);
  });

  it("starts a session and activates a recruiting league", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id);
    const session = await createSession(owner, record.id);
    const started = await json<{ league: LeagueSummary; session: SessionRow }>(
      await api(`/api/v1/leagues/${record.id}/sessions/${session.id}/start`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(started.session.status).toBe("active");
    expect(started.session.startedAt).not.toBeNull();
    expect(started.league.status).toBe("active");
    expect(started.league.currentWeek).toBe(1);
    // Idempotent.
    await json(
      await api(`/api/v1/leagues/${record.id}/sessions/${session.id}/start`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
  });
});

describe("league check-in", () => {
  it("issues, reuses, rotates and revokes tokens; invalid and expired tokens fail", async () => {
    const { owner, players, record, session } = await setupCheckIn({
      timeZone: "America/Chicago",
    });
    const issued = await issueToken(owner, record.id, session.id);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    expect(issued.path).toBe(`/leagues/check-in/${issued.token}`);
    const reused = await issueToken(owner, record.id, session.id);
    expect(reused.token).toBe(issued.token);
    const rotated = await issueToken(owner, record.id, session.id, true);
    expect(rotated.token).not.toBe(issued.token);

    const stale = await json<ErrorBody>(
      await api(`/api/v1/leagues/check-in/${issued.token}`),
      404
    );
    expect(stale.code).toBe("CHECK_IN_TOKEN_INVALID");

    const preview = await json<{
      league: {
        bestOf: number;
        containerType: string;
        id: string;
        matchupType: string;
        organizationSlug: string | null;
        pointTarget: number;
        sessionFormat: string | null;
        timeZone: string | null;
        winBy: number;
      };
      viewer: { authenticated: boolean; rosterStatus: string };
    }>(
      await api(`/api/v1/leagues/check-in/${rotated.token}`, {
        cookie: players[0].cookie,
      }),
      200
    );
    expect(preview.league.id).toBe(record.id);
    expect(preview.league).toMatchObject({
      bestOf: record.bestOf,
      containerType: record.containerType,
      matchupType: record.matchupType,
      pointTarget: record.pointTarget,
      sessionFormat: record.sessionFormat,
      winBy: record.winBy,
    });
    expect(preview.league.organizationSlug).toBeTruthy();
    expect(preview.league.timeZone).toBe("America/Chicago");
    expect(preview.viewer).toMatchObject({
      authenticated: true,
      rosterStatus: "active",
    });
    const anonymous = await json<{ viewer: { authenticated: boolean } }>(
      await api(`/api/v1/leagues/check-in/${rotated.token}`),
      200
    );
    expect(anonymous.viewer.authenticated).toBe(false);
    expect(await statusOf(scan(rotated.token))).toBe(401);

    await setSession(session.id, {
      checkInTokenExpiresAt: new Date(Date.now() - 1000),
    });
    const expired = await json<ErrorBody>(
      await api(`/api/v1/leagues/check-in/${rotated.token}`),
      410
    );
    expect(expired.code).toBe("CHECK_IN_TOKEN_EXPIRED");
    expect(await statusOf(scan(rotated.token, players[0]))).toBe(410);

    const fresh = await issueToken(owner, record.id, session.id);
    expect(fresh.token).not.toBe(rotated.token);
    await json(
      await api(
        `/api/v1/leagues/${record.id}/sessions/${session.id}/check-in-token`,
        {
          cookie: owner.cookie,
          method: "DELETE",
        }
      ),
      200
    );
    expect(await statusOf(api(`/api/v1/leagues/check-in/${fresh.token}`))).toBe(
      404
    );
  });

  it("checks players in idempotently, marks late arrivals, and rejects non-roster", async () => {
    const { owner, players, record, session } = await setupCheckIn();
    const [ana, ben] = players;
    const { token } = await issueToken(owner, record.id, session.id);
    const outsider = await signUp("Outsider");
    const notOnRoster = await json<ErrorBody>(await scan(token, outsider), 403);
    expect(notOnRoster.code).toBe("NOT_ON_ROSTER");

    const early = await json<{ checkIn: CheckInBody }>(
      await scan(token, ana),
      200
    );
    expect(early.checkIn).toMatchObject({
      availableFromRound: 0,
      late: false,
      method: "qr",
      status: "checked_in",
    });

    await setSession(session.id, { currentRound: 2, status: "active" });
    const late = await json<{ checkIn: CheckInBody }>(
      await scan(token, ben),
      200
    );
    expect(late.checkIn).toMatchObject({ availableFromRound: 3, late: true });

    // A repeat scan later in the night preserves late / availableFromRound.
    await setSession(session.id, { currentRound: 4 });
    const again = await json<{ checkIn: CheckInBody }>(
      await scan(token, ben),
      200
    );
    expect(again.checkIn).toMatchObject({ availableFromRound: 3, late: true });
    const rows = await testDb()
      .select()
      .from(leagueCheckIn)
      .where(eq(leagueCheckIn.sessionId, session.id));
    expect(rows).toHaveLength(2);
    const [sessionRow] = await testDb()
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.id, session.id));
    expect(sessionRow?.checkedInCount).toBe(2);

    await setSession(session.id, { status: "completed" });
    const closed = await json<ErrorBody>(await scan(token, players[2]), 409);
    expect(closed.code).toBe("SESSION_NOT_ACTIVE");
  });

  it("refuses scans before check-in opens", async () => {
    const { owner, players, record } = await setupCheckIn();
    const later = await createSession(
      owner,
      record.id,
      new Date(Date.now() + 6 * 3_600_000)
    );
    const { token } = await issueToken(owner, record.id, later.id);
    const notOpen = await json<ErrorBody>(await scan(token, players[0]), 409);
    expect(notOpen.code).toBe("CHECK_IN_NOT_OPEN");
  });

  it("runs the desk: tap, playNow, sitOut, withdraw, counts and sorting", async () => {
    const { owner, players, record, session } = await setupCheckIn();
    const [ana, ben, cy, di] = players;
    const desk = `/api/v1/leagues/${record.id}/sessions/${session.id}/check-ins`;
    const tap = (body: Record<string, unknown>) =>
      api(desk, { body, cookie: owner.cookie, method: "POST" });

    const tapped = await json<{ checkIn: CheckInBody; counts: Counts }>(
      await tap({ userId: ana.id }),
      201
    );
    expect(tapped.checkIn).toMatchObject({
      method: "tap",
      status: "checked_in",
    });
    expect(tapped.counts).toMatchObject({
      checkedIn: 1,
      playing: 1,
      roster: 4,
    });

    await setSession(session.id, { currentRound: 1, status: "active" });
    const late = await json<{ checkIn: CheckInBody }>(
      await tap({ userId: ben.id }),
      201
    );
    expect(late.checkIn).toMatchObject({ availableFromRound: 2, late: true });

    const playNow = await json<{ checkIn: CheckInBody; counts: Counts }>(
      await api(`${desk}/${ben.id}`, {
        body: { playNow: true },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(playNow.checkIn).toMatchObject({
      availableFromRound: 1,
      late: true,
      status: "checked_in",
    });

    const tooFar = await json<ErrorBody>(
      await api(`${desk}/${ben.id}`, {
        body: { availableFromRound: 5 },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      422
    );
    expect(tooFar.code).toBe("VALIDATION_ERROR");

    await json(await tap({ status: "sitting_out", userId: cy.id }), 201);
    const sitOut = await json<{ checkIn: CheckInBody; counts: Counts }>(
      await api(`${desk}/${ana.id}`, {
        body: { sitOutNextRound: true },
        cookie: owner.cookie,
        method: "PATCH",
      }),
      200
    );
    expect(sitOut.checkIn.status).toBe("sitting_out");
    expect(sitOut.counts).toMatchObject({
      checkedIn: 3,
      notCheckedIn: 1,
      playing: 1,
      sittingOut: 2,
    });

    const withdrawn = await json<{ checkIn: CheckInBody; counts: Counts }>(
      await api(`${desk}/${cy.id}`, { cookie: owner.cookie, method: "DELETE" }),
      200
    );
    expect(withdrawn.checkIn.status).toBe("withdrawn");
    expect(withdrawn.counts).toMatchObject({ checkedIn: 2, notCheckedIn: 2 });

    const byRating = await json<{
      participants: { status: string; userId: string }[];
    }>(await api(`${desk}?sort=rating`, { cookie: owner.cookie }), 200);
    expect(byRating.participants.map((row) => row.userId)).toEqual([
      di.id,
      cy.id,
      ben.id,
      ana.id,
    ]);
    const byName = await json<{
      counts: Counts;
      participants: { displayName: string; status: string }[];
    }>(await api(`${desk}?sort=name`, { cookie: owner.cookie }), 200);
    expect(byName.participants.map((row) => row.displayName)).toEqual([
      "Ana",
      "Ben",
      "Cy",
      "Di",
    ]);
    expect(byName.participants.map((row) => row.status)).toEqual([
      "sitting_out",
      "checked_in",
      "withdrawn",
      "not_checked_in",
    ]);

    // checkInMode=false: everyone not sitting out / withdrawn plays.
    await testDb()
      .update(leagueTable)
      .set({ checkInMode: false })
      .where(eq(leagueTable.id, record.id));
    const open = await json<{ counts: Counts }>(
      await api(desk, { cookie: owner.cookie }),
      200
    );
    expect(open.counts.playing).toBe(2);
  });
});

describe("league session end", () => {
  it("409s on pending matchups, voids them with force, and persists standings", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id);
    const players = await signUpAll(["Ana", "Ben", "Cy", "Di"] as const);
    await addMembersInOrder(owner, record.id, players);
    const ids = players.map((player) => player.id) as [
      string,
      string,
      string,
      string,
    ];
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;

    const notActive = await json<ErrorBody>(
      await api(`${base}/end`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(notActive.code).toBe("SESSION_NOT_ACTIVE");
    await json(
      await api(`${base}/start`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ids[0], ids[1]],
      sideB: [ids[2], ids[3]],
      status: "completed",
    });
    const pendingId = await insertMatchup({
      leagueId: record.id,
      roundNumber: 2,
      sessionId: session.id,
      sideA: [ids[0], ids[2]],
      sideB: [ids[1], ids[3]],
      status: "scheduled",
    });

    const pending = await json<ErrorBody>(
      await api(`${base}/end`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(pending).toMatchObject({
      code: "SESSION_HAS_PENDING_MATCHUPS",
      details: { pendingCount: 1 },
    });

    const ended = await json<{
      ladderMoves: unknown[];
      session: SessionRow;
      standings: { matchesWon: number; rank: number; subjectId: string }[];
    }>(
      await api(`${base}/complete`, {
        body: { force: true },
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(ended.session.status).toBe("completed");
    expect(ended.session.endedAt).not.toBeNull();
    expect(ended.ladderMoves).toEqual([]);
    expect(ended.standings).toHaveLength(4);
    const winners = ended.standings
      .filter((row) => row.matchesWon === 1)
      .map((row) => row.subjectId)
      .toSorted();
    expect(winners).toEqual([ids[0], ids[1]].toSorted());
    const [voided] = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, pendingId));
    expect(voided?.status).toBe("void");
    expect(await leagueField(record.id, "currentWeek")).toBe(1);
    // Week 1 of a multi-week season doesn't close the league.
    expect(await leagueField(record.id, "status")).toBe("active");

    // A closed session's desk is read-only.
    const closedTap = await json<ErrorBody>(
      await api(`${base}/check-ins`, {
        body: { userId: ids[0] },
        cookie: owner.cookie,
        method: "POST",
      }),
      409
    );
    expect(closedTap.code).toBe("SESSION_NOT_ACTIVE");
    expect(
      await statusOf(
        api(`${base}/check-ins/${ids[0]}`, {
          cookie: owner.cookie,
          method: "DELETE",
        })
      )
    ).toBe(409);
  });

  it("completes the league when the final week ends", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, { seasonWeeks: 1 });
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    const post = (path: string) =>
      api(`${base}/${path}`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      });
    await json(await post("start"), 200);
    await json(await post("end"), 200);
    expect(await leagueField(record.id, "status")).toBe("completed");
  });

  it("blocks on disputed results and lets only one concurrent end win", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id);
    const [ana, ben] = await signUpAll(["Ana", "Ben"] as const);
    await addMembersInOrder(owner, record.id, [ana, ben]);
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    const post = (path: string, body: Record<string, unknown> = {}) =>
      api(`${base}/${path}`, { body, cookie: owner.cookie, method: "POST" });
    await json(await post("start"), 200);
    const disputedId = await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ana.id],
      sideB: [ben.id],
      status: "disputed",
    });
    const blocked = await json<ErrorBody>(await post("end"), 409);
    expect(blocked).toMatchObject({
      code: "SESSION_HAS_PENDING_MATCHUPS",
      details: { pendingCount: 1 },
    });

    const statuses = await Promise.all([
      statusOf(post("end", { force: true })),
      statusOf(post("end", { force: true })),
    ]);
    expect(statuses.toSorted()).toEqual([200, 409]);
    const history = await testDb()
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.id, disputedId));
    expect(history[0]?.status).toBe("void");
  });

  it("writes ladder moves and step history for a ladder session", async () => {
    const { club, owner } = await setupClub();
    const record = await createLeague(owner, club.id, {
      containerType: "ladder",
      ladderStepFloor: 10,
      name: "Ladder",
      sessionFormat: "up_down_ladder",
    });
    const players = await signUpAll(["Ana", "Ben", "Cy", "Di"] as const);
    await addMembersInOrder(owner, record.id, players);
    const ids = players.map((player) => player.id) as [
      string,
      string,
      string,
      string,
    ];
    const db = testDb();
    await db.insert(leagueStanding).values(
      ids.map((userId, index) => ({
        id: createId(),
        ladderStep: 3 + index,
        leagueId: record.id,
        rank: index + 1,
        subjectId: userId,
        subjectType: "user",
      }))
    );
    const session = await createSession(owner, record.id);
    const base = `/api/v1/leagues/${record.id}/sessions/${session.id}`;
    await json(
      await api(`${base}/start`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    await setSession(session.id, {
      currentRound: 1,
      planJson: JSON.stringify({
        lockedPods: [{ memberIds: ids, podIndex: 0 }],
      }),
    });
    // Di and Cy (bottom steps) beat Ana and Ben.
    await insertMatchup({
      leagueId: record.id,
      sessionId: session.id,
      sideA: [ids[2], ids[3]],
      sideB: [ids[0], ids[1]],
      status: "completed",
    });

    const ended = await json<{
      ladderMoves: {
        delta: number;
        fromStep: number;
        toStep: number;
        userId: string;
      }[];
      standings: { ladderStep: number | null; subjectId: string }[];
    }>(
      await api(`${base}/end`, {
        body: {},
        cookie: owner.cookie,
        method: "POST",
      }),
      200
    );
    expect(ended.ladderMoves).toHaveLength(4);
    const moveFor = (userId: string) =>
      ended.ladderMoves.find((move) => move.userId === userId);
    expect(moveFor(ids[3])?.toStep).toBeLessThan(
      moveFor(ids[3])?.fromStep ?? 0
    );
    expect(moveFor(ids[0])?.toStep).toBeGreaterThan(
      moveFor(ids[0])?.fromStep ?? 99
    );

    const history = await db
      .select()
      .from(leagueLadderStepHistory)
      .where(eq(leagueLadderStepHistory.sessionId, session.id));
    expect(history).toHaveLength(4);
    const step = (userId: string) =>
      ended.standings.find((row) => row.subjectId === userId)?.ladderStep;
    expect(step(ids[3])).toBe(moveFor(ids[3])?.toStep);
    expect(step(ids[0])).toBe(moveFor(ids[0])?.toStep);
    // Ladders keep running after a session.
    expect(await leagueField(record.id, "status")).toBe("active");
  });
});
