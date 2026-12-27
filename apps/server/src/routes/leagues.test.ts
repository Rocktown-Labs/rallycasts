import { createDb } from "@rallycaststv/db";
import { event, organization } from "@rallycaststv/db/schema/domain";
import {
  league as leagueTable,
  leagueDivision,
  leagueMatchup,
  leaguePost,
  leagueRosterMember,
  leagueSession,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import app from "../index";
import { createId } from "../lib/ids";
import type { LeagueSummary, StandingRow } from "./leagues";
import type {
  DivisionRow,
  OrganizationSummary,
  RosterMemberRow,
  SessionSummary,
  TeamRow,
} from "./leagues/shared";

interface TestUser {
  cookie: string;
  id: string;
  name: string;
  username: string;
}

interface CreatedLeagueResponse {
  league: LeagueSummary;
}

interface ManagerLeagueResponse {
  counts: {
    nextSession: LeagueSummary["nextSession"];
    rosterActive: number;
    sessionsCompleted: number;
    sessionsScheduled: number;
    teamsActive: number;
  };
  divisions: DivisionRow[];
  league: LeagueSummary;
  organization: OrganizationSummary | null;
  teams: TeamRow[];
}

interface PublicLeagueResponse {
  canJoin: boolean;
  divisions: DivisionRow[];
  joinCode: string | null;
  league: LeagueSummary;
  organization: OrganizationSummary | null;
  playoff: { eventId: string; seededAt: string | null } | null;
  standings: StandingRow[];
  upcomingSessions: SessionSummary[];
  viewer: {
    authenticated: boolean;
    onRoster: boolean;
    paymentStatus: "pending" | "paid" | "free" | null;
    teamId: string | null;
  };
}

interface JoinResponse {
  alreadyOnRoster?: boolean;
  member: RosterMemberRow;
  members?: RosterMemberRow[];
  team?: TeamRow;
}

interface HostResponse {
  events: unknown[];
  isMember: boolean;
  leagues: LeagueSummary[];
  members: { role: string; user: { id: string } }[];
  organization: { id: string; name: string; slug: string };
  posts: unknown[];
  userRole: string | null;
  videos: unknown[];
}

const baseLeague = {
  containerType: "league",
  locationLabel: "Kanis Park",
  name: "Spring League",
  sessionFormat: "social_rotate",
};

const testDb = () => createDb(env.DB);

const api = (
  path: string,
  options: {
    body?: unknown;
    cookie?: string;
    method?: string;
  } = {}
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

const hostSummary = async (slug: string, cookie?: string) => {
  const response = await api(`/api/v1/hosts/${slug}`, { cookie });
  expect(response.status).toBe(200);
  return (await response.json()) as HostResponse;
};

const signUp = async (name: string): Promise<TestUser> => {
  const username = `pl${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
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

const createClub = async (
  owner: TestUser,
  options: {
    city?: string;
    name?: string;
    slug?: string;
    state?: string;
  } = {}
) => {
  const slug = options.slug ?? `club-${crypto.randomUUID().slice(0, 8)}`;
  const response = await api("/api/v1/organizations", {
    body: {
      city: options.city ?? "Austin",
      name: options.name ?? "Test Club",
      slug,
      state: options.state ?? "TX",
    },
    cookie: owner.cookie,
    method: "POST",
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as {
    organization: { id: string; name: string; slug: string };
  };
  return body.organization;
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

const setupClub = async (
  options: {
    city?: string;
    name?: string;
    ownerName?: string;
    slug?: string;
    state?: string;
  } = {}
) => {
  const owner = await signUp(options.ownerName ?? "Club Owner");
  const club = await createClub(owner, options);
  return { club, owner };
};

const createLeagueRequest = (cookie: string, body: Record<string, unknown>) =>
  api("/api/v1/leagues", {
    body,
    cookie,
    method: "POST",
  });

const createLeagueOk = async (
  cookie: string,
  organizationId: string,
  overrides: Record<string, unknown> = {}
): Promise<LeagueSummary> => {
  const response = await createLeagueRequest(cookie, {
    ...baseLeague,
    organizationId,
    ...overrides,
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as CreatedLeagueResponse;
  return body.league;
};

const addDivision = async (
  leagueId: string,
  name: string,
  sortOrder = 0
): Promise<string> => {
  const id = createId();
  const now = new Date();
  await testDb().insert(leagueDivision).values({
    createdAt: now,
    id,
    leagueId,
    name,
    sortOrder,
    updatedAt: now,
  });
  return id;
};

const addSession = async (
  leagueId: string,
  options: {
    divisionId?: string | null;
    scheduledAt: Date;
    sessionFormat?:
      | "social_rotate"
      | "fixed_shuffle"
      | "pool_play"
      | "up_down_ladder";
    sessionNumber: number;
    status?: "scheduled" | "check_in" | "active" | "completed" | "cancelled";
    title?: string | null;
    weekNumber?: number;
  }
): Promise<string> => {
  const id = createId();
  const now = new Date();
  await testDb()
    .insert(leagueSession)
    .values({
      createdAt: now,
      id,
      leagueId,
      scheduledAt: options.scheduledAt,
      sessionNumber: options.sessionNumber,
      status: options.status ?? "scheduled",
      title: options.title ?? null,
      updatedAt: now,
      weekNumber: options.weekNumber ?? options.sessionNumber,
      ...(options.sessionFormat
        ? { sessionFormat: options.sessionFormat }
        : {}),
      ...(options.divisionId ? { divisionId: options.divisionId } : {}),
    });
  return id;
};

const addTeam = async (
  leagueId: string,
  captainUserId: string,
  name: string,
  overrides: Partial<typeof leagueTeam.$inferInsert> = {}
): Promise<string> => {
  const id = createId();
  const now = new Date();
  await testDb()
    .insert(leagueTeam)
    .values({
      active: true,
      captainUserId,
      createdAt: now,
      id,
      leagueId,
      name,
      updatedAt: now,
      ...overrides,
    });
  return id;
};

const addStanding = async (
  leagueId: string,
  values: Partial<typeof leagueStanding.$inferInsert> & {
    subjectId: string;
    subjectType: "team" | "user";
  }
): Promise<string> => {
  const { id: providedId, ...rest } = values;
  const id = providedId ?? createId();
  await testDb()
    .insert(leagueStanding)
    .values({
      id,
      leagueId,
      subjectId: rest.subjectId,
      subjectType: rest.subjectType,
      ...rest,
    });
  return id;
};

const insertLegacyLeague = async (
  hostUserId: string,
  overrides: Partial<typeof leagueTable.$inferInsert> = {}
): Promise<string> => {
  const id = createId();
  const now = new Date();
  await testDb()
    .insert(leagueTable)
    .values({
      createdAt: now,
      format: "doubles_fixed",
      hostUserId,
      id,
      locationLabel: "Old Courts",
      maxUnits: 8,
      name: "Legacy Personal League",
      seasonWeeks: 6,
      status: "recruiting",
      updatedAt: now,
      visibility: "public",
      ...overrides,
    });
  return id;
};

const setLeague = async (
  leagueId: string,
  values: Partial<typeof leagueTable.$inferInsert>
) => {
  await testDb()
    .update(leagueTable)
    .set(values)
    .where(eq(leagueTable.id, leagueId));
};

const publicDetail = (
  leagueId: string,
  options: { code?: string; cookie?: string } = {}
) =>
  api(
    `/api/v1/leagues/public/${leagueId}${
      options.code ? `?code=${encodeURIComponent(options.code)}` : ""
    }`,
    { cookie: options.cookie }
  );

const joinLeague = (
  code: string,
  cookie: string,
  body?: Record<string, unknown>
) =>
  api(`/api/v1/leagues/join/${encodeURIComponent(code)}`, {
    ...(body === undefined ? {} : { body }),
    cookie,
    method: "POST",
  });

const patchLeague = (
  leagueId: string,
  cookie: string,
  body: Record<string, unknown>
) =>
  api(`/api/v1/leagues/${leagueId}`, {
    body,
    cookie,
    method: "PATCH",
  });

const joinOk = async (
  code: string,
  cookie: string,
  body?: Record<string, unknown>
): Promise<JoinResponse> => {
  const response = await joinLeague(code, cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()) as JoinResponse;
};

const listRosterRows = (leagueId: string) =>
  testDb()
    .select()
    .from(leagueRosterMember)
    .where(eq(leagueRosterMember.leagueId, leagueId));

const listTeamRowsDb = (leagueId: string) =>
  testDb().select().from(leagueTeam).where(eq(leagueTeam.leagueId, leagueId));

const activeCount = async (leagueId: string): Promise<number> => {
  const rows = await listRosterRows(leagueId);
  return rows.filter((row) => row.active).length;
};

describe("public league discovery", () => {
  it("lists only public org-scoped leagues with eligible statuses", async () => {
    const ownerOfficial = await signUp("Official Host");
    const officialClub = await createClub(ownerOfficial, {
      city: "Little Rock",
      name: "Rallycasts",
      slug: "rallycasts",
      state: "AR",
    });
    const officialLeague = await createLeagueOk(
      ownerOfficial.cookie,
      officialClub.id,
      {
        locationLabel: "Official Courts",
        name: "Official Open",
      }
    );

    const ownerA = await signUp("River Host");
    const clubA = await createClub(ownerA, {
      city: "Austin",
      name: "River Club",
      state: "TX",
    });
    const aSocial = await createLeagueOk(ownerA.cookie, clubA.id, {
      description: "Social rotating play",
      locationLabel: "Kanis Park",
      name: "River Run Social",
    });
    const aLadder = await createLeagueOk(ownerA.cookie, clubA.id, {
      containerType: "ladder",
      locationLabel: "Kanis Park",
      name: "River Run Ladder",
      sessionFormat: "up_down_ladder",
    });
    const aPrivate = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Secret Society",
      visibility: "private",
    });
    const aHidden = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Hidden Club",
      visibility: "hidden",
    });
    const aCancelled = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Cancelled Club",
    });
    const cancelResponse = await api(
      `/api/v1/leagues/${aCancelled.id}/cancel`,
      {
        body: {},
        cookie: ownerA.cookie,
        method: "POST",
      }
    );
    expect(cancelResponse.status).toBe(200);
    const aCompleted = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Completed Club",
    });
    await setLeague(aCompleted.id, { status: "completed" });
    const aFutureEarly = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Early League",
    });
    const aFutureLate = await createLeagueOk(ownerA.cookie, clubA.id, {
      name: "Late League",
    });
    const legacyId = await insertLegacyLeague(ownerA.id, {
      name: "Legacy Outing",
    });

    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    await addSession(aFutureEarly.id, {
      scheduledAt: new Date(now + day),
      sessionNumber: 1,
    });
    await addSession(aFutureLate.id, {
      scheduledAt: new Date(now + 3 * day),
      sessionNumber: 1,
    });
    await addSession(aSocial.id, {
      scheduledAt: new Date(now - day),
      sessionNumber: 1,
      status: "cancelled",
    });
    const nextForSocial = await addSession(aSocial.id, {
      scheduledAt: new Date(now + 5 * day),
      sessionNumber: 2,
    });

    const ownerB = await signUp("Ozark Host");
    const clubB = await createClub(ownerB, {
      city: "Fayetteville",
      name: "Ozark Club",
      state: "AR",
    });
    const bSocial = await createLeagueOk(ownerB.cookie, clubB.id, {
      locationLabel: "Ozark Courts",
      name: "Ozark Pool",
    });

    const response = await api("/api/v1/leagues");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { leagues: LeagueSummary[] };
    const ids = body.leagues.map((item) => item.id);
    expect(ids[0]).toBe(officialLeague.id);
    expect(ids).toContain(aSocial.id);
    expect(ids).toContain(aLadder.id);
    expect(ids).toContain(aFutureEarly.id);
    expect(ids).toContain(aFutureLate.id);
    expect(ids).toContain(bSocial.id);
    expect(ids).not.toContain(aPrivate.id);
    expect(ids).not.toContain(aHidden.id);
    expect(ids).not.toContain(aCancelled.id);
    expect(ids).not.toContain(aCompleted.id);
    expect(ids).not.toContain(legacyId);
    expect(ids.indexOf(aFutureEarly.id)).toBeLessThan(
      ids.indexOf(aFutureLate.id)
    );
    expect(ids.indexOf(aFutureLate.id)).toBeLessThan(ids.indexOf(aSocial.id));
    expect(ids.indexOf(aSocial.id)).toBeLessThan(ids.indexOf(aLadder.id));

    for (const item of body.leagues) {
      expect(item.joinCode).toBeNull();
      expect(item.organizationId).not.toBeNull();
      expect(item.organization).not.toBeNull();
    }
    const socialEntry = body.leagues.find((item) => item.id === aSocial.id);
    expect(socialEntry?.nextSession).toEqual({
      id: nextForSocial,
      scheduledAt: new Date(now + 5 * day).toISOString(),
      sessionNumber: 2,
      status: "scheduled",
    });
    expect(socialEntry?.organization).toEqual({
      city: "Austin",
      id: clubA.id,
      isOfficial: false,
      logoUrl: null,
      name: "River Club",
      slug: clubA.slug,
      state: "TX",
    });

    const serialized = JSON.stringify(body);
    for (const created of [
      officialLeague,
      aSocial,
      aLadder,
      aPrivate,
      aHidden,
      aCancelled,
      aCompleted,
      aFutureEarly,
      aFutureLate,
      bSocial,
    ]) {
      expect(created.joinCode).toBeTruthy();
      expect(serialized).not.toContain(created.joinCode as string);
    }
  });

  it("filters by org, container, format, state, and query text with pagination", async () => {
    const ownerA = await signUp("Filter Host A");
    const clubA = await createClub(ownerA, {
      city: "Austin",
      name: "River Club",
      state: "TX",
    });
    const aSocial = await createLeagueOk(ownerA.cookie, clubA.id, {
      description: "Social rotating play",
      locationLabel: "Kanis Park",
      name: "River Run Social",
    });
    const aLadder = await createLeagueOk(ownerA.cookie, clubA.id, {
      containerType: "ladder",
      locationLabel: "Kanis Park",
      name: "River Run Ladder",
      sessionFormat: "up_down_ladder",
    });
    const ownerB = await signUp("Filter Host B");
    const clubB = await createClub(ownerB, {
      city: "Fayetteville",
      name: "Ozark Club",
      state: "AR",
    });
    const bSocial = await createLeagueOk(ownerB.cookie, clubB.id, {
      locationLabel: "Ozark Courts",
      name: "Ozark Pool",
    });

    const idsFor = async (query: string) => {
      const response = await api(`/api/v1/leagues${query}`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { leagues: LeagueSummary[] };
      return body.leagues.map((item) => item.id);
    };

    const orgAIds = await idsFor(`?organizationId=${clubA.id}`);
    expect(orgAIds.toSorted()).toEqual([aSocial.id, aLadder.id].toSorted());
    expect(await idsFor("?containerType=ladder")).toEqual([aLadder.id]);
    expect(await idsFor("?sessionFormat=up_down_ladder")).toEqual([aLadder.id]);
    const socialIds = await idsFor("?sessionFormat=social_rotate");
    expect(socialIds.toSorted()).toEqual([aSocial.id, bSocial.id].toSorted());
    expect(await idsFor("?state=ar")).toEqual([bSocial.id]);
    const txIds = await idsFor("?state=tx");
    expect(txIds.toSorted()).toEqual([aSocial.id, aLadder.id].toSorted());
    const kanisIds = await idsFor("?q=kanis");
    expect(kanisIds.toSorted()).toEqual([aSocial.id, aLadder.id].toSorted());
    expect(await idsFor("?q=ozark")).toEqual([bSocial.id]);
    expect(await idsFor("?q=social")).toEqual([aSocial.id]);

    const firstPage = await idsFor("?limit=1&offset=0");
    const secondPage = await idsFor("?limit=1&offset=1");
    expect(firstPage).toHaveLength(1);
    expect(secondPage).toHaveLength(1);
    expect(firstPage[0]).not.toBe(secondPage[0]);
    expect(await idsFor("?limit=2&offset=5")).toEqual([]);

    const invalidLimit = await api("/api/v1/leagues?limit=0");
    expect(invalidLimit.status).toBe(400);
    expect(await invalidLimit.json()).toEqual({
      code: "VALIDATION_ERROR",
      details: expect.any(Array),
      message: "Validation failed",
    });
    const invalidFormat = await api("/api/v1/leagues?sessionFormat=league");
    expect(invalidFormat.status).toBe(400);
  });
});

describe("league lifecycle", () => {
  it("requires an organization and rejects inconsistent presets, skill ranges, and seasons", async () => {
    const { club, owner } = await setupClub({ ownerName: "Create Host" });

    const withoutOrg = await createLeagueRequest(owner.cookie, baseLeague);
    expect(withoutOrg.status).toBe(422);
    expect(await withoutOrg.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { organizationId: null },
      message: expect.stringContaining("organizationId"),
    });

    const badShape = await createLeagueRequest(owner.cookie, {
      containerType: "league",
      locationLabel: "Kanis Park",
      organizationId: club.id,
      sessionFormat: "social_rotate",
    });
    expect(badShape.status).toBe(400);
    expect(await badShape.json()).toEqual({
      code: "VALIDATION_ERROR",
      details: expect.any(Array),
      message: "Validation failed",
    });

    const badMaxUnits = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      maxUnits: 3,
      organizationId: club.id,
    });
    expect(badMaxUnits.status).toBe(400);

    const leagueIntoLeague = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      containerType: "league",
      organizationId: club.id,
      sessionFormat: "up_down_ladder",
    });
    expect(leagueIntoLeague.status).toBe(422);
    expect(await leagueIntoLeague.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { containerType: "league", sessionFormat: "up_down_ladder" },
    });

    const ladderSocial = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      containerType: "ladder",
      organizationId: club.id,
      sessionFormat: "social_rotate",
    });
    expect(ladderSocial.status).toBe(422);

    const unsupportedMatchup = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      matchupType: "team",
      organizationId: club.id,
    });
    expect(unsupportedMatchup.status).toBe(422);

    const badSkill = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      organizationId: club.id,
      skillMax: 2,
      skillMin: 5,
    });
    expect(badSkill.status).toBe(422);
    expect(await badSkill.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { skillMax: 2, skillMin: 5 },
    });

    const badSeason = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      organizationId: club.id,
      seasonEndAt: "2027-01-01T00:00:00.000Z",
      seasonStartAt: "2027-02-01T00:00:00.000Z",
    });
    expect(badSeason.status).toBe(422);
    expect(await badSeason.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Season end must be after season start",
    });
  });

  it("accepts and validates IANA time zones on create and update", async () => {
    const { club, owner } = await setupClub({ ownerName: "Zone Host" });
    const invalidCreate = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      organizationId: club.id,
      timeZone: "Not/A_Zone",
    });
    expect(invalidCreate.status).toBe(400);

    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Zone League",
      timeZone: "America/Chicago",
    });
    expect(league.timeZone).toBe("America/Chicago");

    const invalidPatch = await patchLeague(league.id, owner.cookie, {
      timeZone: "Mars/Olympus_Mons",
    });
    expect(invalidPatch.status).toBe(400);

    const patched = await patchLeague(league.id, owner.cookie, {
      timeZone: "America/New_York",
    });
    expect(patched.status).toBe(200);
    expect(
      ((await patched.json()) as CreatedLeagueResponse).league.timeZone
    ).toBe("America/New_York");

    const cleared = await patchLeague(league.id, owner.cookie, {
      timeZone: null,
    });
    expect(cleared.status).toBe(200);
    expect(
      ((await cleared.json()) as CreatedLeagueResponse).league.timeZone
    ).toBeNull();
  });

  it("allows only organization owners and admins to create and applies preset defaults", async () => {
    const owner = await signUp("Org Owner");
    const admin = await signUp("Org Admin");
    const editor = await signUp("Org Editor");
    const outsider = await signUp("Outsider");
    const club = await createClub(owner, { name: "Preset Club" });
    await addOrgMember(owner, club.slug, "admin", admin.username);
    await addOrgMember(owner, club.slug, "editor", editor.username);

    const anon = await api("/api/v1/leagues", {
      body: { ...baseLeague, organizationId: club.id },
      method: "POST",
    });
    expect(anon.status).toBe(401);

    const outsiderResponse = await createLeagueRequest(outsider.cookie, {
      ...baseLeague,
      organizationId: club.id,
    });
    expect(outsiderResponse.status).toBe(403);
    expect(await outsiderResponse.json()).toMatchObject({
      code: "ORG_MANAGER_REQUIRED",
    });

    const editorResponse = await createLeagueRequest(editor.cookie, {
      ...baseLeague,
      organizationId: club.id,
    });
    expect(editorResponse.status).toBe(403);
    expect(await editorResponse.json()).toMatchObject({
      code: "ORG_MANAGER_REQUIRED",
    });

    const unknownOrg = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      organizationId: "org_missing",
    });
    expect(unknownOrg.status).toBe(404);
    expect(await unknownOrg.json()).toMatchObject({
      code: "ORGANIZATION_NOT_FOUND",
    });

    const ownerLeague = await createLeagueOk(owner.cookie, club.id, {
      format: "singles",
      locationLabel: "Kanis Park",
      name: "River Run Social",
    });
    expect(ownerLeague).toMatchObject({
      bestOf: 1,
      containerType: "league",
      courtLabels: ["Court 1", "Court 2", "Court 3"],
      currentUnits: 0,
      currentWeek: 0,
      format: "doubles_fixed",
      locationLabel: "Kanis Park",
      matchupType: "doubles",
      maxUnits: 24,
      name: "River Run Social",
      organizationId: club.id,
      pointTarget: 11,
      roundDurationMinutes: 12,
      roundsPerNight: 4,
      seasonWeeks: 8,
      sessionFormat: "social_rotate",
      status: "recruiting",
      visibility: "public",
      winBy: 2,
    });
    expect(ownerLeague.joinCode).toMatch(/^[A-Za-z0-9_-]{12}$/u);
    expect(ownerLeague.standingsSort[0]).toBe("win_pct");
    expect(ownerLeague.organization).toMatchObject({
      id: club.id,
      name: "Preset Club",
    });

    const adminLeague = await createLeagueOk(admin.cookie, club.id, {
      name: "Admin Social",
    });
    expect(adminLeague.organizationId).toBe(club.id);
    expect(adminLeague.joinCode).not.toBe(ownerLeague.joinCode);

    const ladder = await createLeagueOk(owner.cookie, club.id, {
      containerType: "ladder",
      locationLabel: "Ladder Courts",
      name: "River Run Ladder",
      sessionFormat: "up_down_ladder",
    });
    expect(ladder).toMatchObject({
      containerType: "ladder",
      format: "ladder",
      matchupType: "doubles",
      maxUnits: 32,
      seasonWeeks: 52,
      sessionFormat: "up_down_ladder",
    });
    expect(ladder.standingsSort).toContain("ladder_step");

    const singles = await createLeagueOk(owner.cookie, club.id, {
      matchupType: "singles",
      name: "Singles Social",
    });
    expect(singles).toMatchObject({
      format: "singles",
      matchupType: "singles",
    });

    const singlesLadder = await createLeagueOk(owner.cookie, club.id, {
      containerType: "ladder",
      matchupType: "singles",
      name: "Singles Ladder",
      sessionFormat: "up_down_ladder",
    });
    expect(singlesLadder).toMatchObject({
      bestOf: 3,
      containerType: "ladder",
      format: "ladder",
      matchupType: "singles",
      roundsPerNight: 1,
    });

    const small = await createLeagueOk(owner.cookie, club.id, {
      maxUnits: 4,
      name: "Tiny League",
      seasonWeeks: 2,
      visibility: "private",
    });
    expect(small).toMatchObject({
      maxUnits: 4,
      seasonWeeks: 2,
      visibility: "private",
    });

    const huge = await createLeagueOk(owner.cookie, club.id, {
      maxUnits: 512,
      name: "Huge League",
    });
    expect(huge.maxUnits).toBe(512);
  });

  it("mine lists only org leagues the caller owns or administers", async () => {
    const owner = await signUp("Mine Owner");
    const admin = await signUp("Mine Admin");
    const editor = await signUp("Mine Editor");
    const outsider = await signUp("Mine Outsider");
    const club = await createClub(owner, { name: "Mine Club" });
    await addOrgMember(owner, club.slug, "admin", admin.username);
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const ownerLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Owner League",
    });
    const adminLeague = await createLeagueOk(admin.cookie, club.id, {
      name: "Admin League",
    });
    const otherOwner = await signUp("Other Mine Owner");
    const otherClub = await createClub(otherOwner, { name: "Other Mine Club" });
    const otherLeague = await createLeagueOk(otherOwner.cookie, otherClub.id, {
      name: "Other League",
    });
    const legacyId = await insertLegacyLeague(owner.id, {
      name: "Unclaimed Legacy",
    });
    await setLeague(ownerLeague.id, {
      updatedAt: new Date(Date.now() + 60_000),
    });

    const anon = await api("/api/v1/leagues/mine");
    expect(anon.status).toBe(401);

    const mineResponse = await api("/api/v1/leagues/mine", {
      cookie: owner.cookie,
    });
    expect(mineResponse.status).toBe(200);
    const mine = (await mineResponse.json()) as {
      leagues: (LeagueSummary & { legacy?: boolean; role: string })[];
    };
    expect(mine.leagues.map((item) => item.id)).toEqual([
      ownerLeague.id,
      adminLeague.id,
    ]);
    expect(mine.leagues.every((item) => item.role === "owner")).toBe(true);
    expect(mine.leagues[0]).toMatchObject({
      id: ownerLeague.id,
      joinCode: ownerLeague.joinCode,
      organization: { id: club.id },
    });
    expect(mine.leagues[1]).toMatchObject({
      id: adminLeague.id,
      joinCode: adminLeague.joinCode,
    });
    expect(
      mine.leagues.some(
        (item) => item.id === legacyId || item.id === otherLeague.id
      )
    ).toBe(false);
    expect(mine.leagues.every((item) => item.legacy === undefined)).toBe(true);

    const adminMineResponse = await api("/api/v1/leagues/mine", {
      cookie: admin.cookie,
    });
    const adminMine = (await adminMineResponse.json()) as {
      leagues: (LeagueSummary & { role: string })[];
    };
    expect(adminMine.leagues.map((item) => item.id).toSorted()).toEqual(
      [ownerLeague.id, adminLeague.id].toSorted()
    );
    expect(adminMine.leagues.every((item) => item.role === "admin")).toBe(true);

    const editorMineResponse = await api("/api/v1/leagues/mine", {
      cookie: editor.cookie,
    });
    expect(
      ((await editorMineResponse.json()) as { leagues: LeagueSummary[] })
        .leagues
    ).toEqual([]);
    const outsiderMineResponse = await api("/api/v1/leagues/mine", {
      cookie: outsider.cookie,
    });
    expect(
      ((await outsiderMineResponse.json()) as { leagues: LeagueSummary[] })
        .leagues
    ).toEqual([]);
  });
});

describe("league manager routes", () => {
  it("returns manager detail with counts, divisions, and teams and enforces the role matrix", async () => {
    const owner = await signUp("Detail Owner");
    const admin = await signUp("Detail Admin");
    const editor = await signUp("Detail Editor");
    const outsider = await signUp("Detail Outsider");
    const club = await createClub(owner, { name: "Detail Club" });
    await addOrgMember(owner, club.slug, "admin", admin.username);
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const created = await createLeagueOk(owner.cookie, club.id, {
      name: "Detail League",
    });
    const divisionId = await addDivision(created.id, "Open", 0);

    const anon = await api(`/api/v1/leagues/${created.id}`);
    expect(anon.status).toBe(401);

    const detailResponse = await api(`/api/v1/leagues/${created.id}`, {
      cookie: owner.cookie,
    });
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as ManagerLeagueResponse;
    expect(detail.league).toMatchObject({
      id: created.id,
      joinCode: created.joinCode,
      name: "Detail League",
    });
    expect(detail.organization).toMatchObject({
      id: club.id,
      name: "Detail Club",
    });
    expect(detail.divisions).toEqual([
      {
        id: divisionId,
        ladderStepFloor: null,
        leagueId: created.id,
        maxUnits: null,
        name: "Open",
        skillMax: null,
        skillMin: null,
        sortOrder: 0,
      },
    ]);
    expect(detail.teams).toEqual([]);
    expect(detail.counts).toEqual({
      nextSession: null,
      rosterActive: 0,
      sessionsCompleted: 0,
      sessionsScheduled: 0,
      teamsActive: 0,
    });

    const adminDetail = await api(`/api/v1/leagues/${created.id}`, {
      cookie: admin.cookie,
    });
    expect(adminDetail.status).toBe(200);

    const deniedResults = await Promise.all(
      [editor, outsider].map(async (user) => {
        const denied = await api(`/api/v1/leagues/${created.id}`, {
          cookie: user.cookie,
        });
        return { body: await denied.json(), response: denied };
      })
    );
    for (const { body, response } of deniedResults) {
      expect(response.status).toBe(403);
      expect(body).toMatchObject({ code: "ORG_MANAGER_REQUIRED" });
    }

    const missing = await api("/api/v1/leagues/league_missing", {
      cookie: owner.cookie,
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const otherOwner = await signUp("Detail Other Owner");
    const otherClub = await createClub(otherOwner, {
      name: "Detail Other Club",
    });
    const otherLeague = await createLeagueOk(otherOwner.cookie, otherClub.id, {
      name: "Other Detail League",
    });
    const crossTenant = await api(`/api/v1/leagues/${otherLeague.id}`, {
      cookie: owner.cookie,
    });
    expect(crossTenant.status).toBe(403);
    expect(await crossTenant.json()).toMatchObject({
      code: "ORG_MANAGER_REQUIRED",
    });

    const caller = await signUp("Detail Caller");
    const partner = await signUp("Detail Partner");
    const doublesLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Detail Doubles",
      sessionFormat: "fixed_shuffle",
    });
    const joined = await joinOk(
      doublesLeague.joinCode as string,
      caller.cookie,
      {
        partnerUsername: partner.username,
      }
    );
    const now = Date.now();
    const day = 86_400_000;
    const scheduledId = await addSession(doublesLeague.id, {
      scheduledAt: new Date(now + day),
      sessionNumber: 1,
    });
    await addSession(doublesLeague.id, {
      scheduledAt: new Date(now - 2 * day),
      sessionNumber: 2,
      status: "completed",
    });
    const doubledDetailResponse = await api(
      `/api/v1/leagues/${doublesLeague.id}`,
      { cookie: owner.cookie }
    );
    const doubledDetail =
      (await doubledDetailResponse.json()) as ManagerLeagueResponse;
    expect(doubledDetail.teams).toHaveLength(1);
    expect(doubledDetail.teams[0]).toMatchObject({
      active: true,
      captainUserId: caller.id,
      divisionId: null,
      id: joined.team?.id,
      leagueId: doublesLeague.id,
      name: joined.team?.name,
      skill: null,
    });
    expect(doubledDetail.teams[0].starters).toHaveLength(2);
    expect(
      doubledDetail.teams[0].starters
        .map((starter) => starter.userId)
        .toSorted()
    ).toEqual([caller.id, partner.id].toSorted());
    expect(doubledDetail.teams[0].subs).toEqual([]);
    expect(doubledDetail.counts).toEqual({
      nextSession: {
        id: scheduledId,
        scheduledAt: new Date(now + day).toISOString(),
        sessionNumber: 1,
        status: "scheduled",
      },
      rosterActive: 2,
      sessionsCompleted: 1,
      sessionsScheduled: 1,
      teamsActive: 1,
    });
  });

  it("updates mutable fields and validates capacity, skill, and season constraints", async () => {
    const { club, owner } = await setupClub({ ownerName: "Patch Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Patch Me",
    });

    const update = await patchLeague(league.id, owner.cookie, {
      courtLabels: ["Court A", "Court B"],
      description: "Now with more pools",
      locationLabel: "New Courts",
      maxUnits: 32,
      name: "Patched League",
      seasonWeeks: 10,
      skillMax: 4,
      skillMin: 2,
      standingsSort: ["points_for", "win_pct"],
      visibility: "private",
    });
    expect(update.status).toBe(200);
    const updated = ((await update.json()) as CreatedLeagueResponse).league;
    expect(updated).toMatchObject({
      courtLabels: ["Court A", "Court B"],
      description: "Now with more pools",
      locationLabel: "New Courts",
      maxUnits: 32,
      name: "Patched League",
      seasonWeeks: 10,
      skillMax: 4,
      skillMin: 2,
      standingsSort: ["points_for", "win_pct"],
      visibility: "private",
    });

    const badSkill = await patchLeague(league.id, owner.cookie, {
      skillMax: 1,
      skillMin: 3,
    });
    expect(badSkill.status).toBe(422);
    expect(await badSkill.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { skillMax: 1, skillMin: 3 },
    });

    const badDates = await patchLeague(league.id, owner.cookie, {
      seasonEndAt: "2027-01-01T00:00:00.000Z",
      seasonStartAt: "2027-02-01T00:00:00.000Z",
    });
    expect(badDates.status).toBe(422);

    const schemaFailure = await patchLeague(league.id, owner.cookie, {
      maxUnits: 2,
    });
    expect(schemaFailure.status).toBe(400);
    expect(await schemaFailure.json()).toEqual({
      code: "VALIDATION_ERROR",
      details: expect.any(Array),
      message: "Validation failed",
    });

    await setLeague(league.id, { currentUnits: 10 });
    const belowRoster = await patchLeague(league.id, owner.cookie, {
      maxUnits: 6,
    });
    expect(belowRoster.status).toBe(422);
    expect(await belowRoster.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { currentUnits: 10, maxUnits: 6 },
    });

    const atRoster = await patchLeague(league.id, owner.cookie, {
      maxUnits: 10,
    });
    expect(atRoster.status).toBe(200);
    expect(
      ((await atRoster.json()) as CreatedLeagueResponse).league.maxUnits
    ).toBe(10);

    const editor = await signUp("Patch Editor");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const editorPatch = await patchLeague(league.id, editor.cookie, {
      name: "Nope",
    });
    expect(editorPatch.status).toBe(403);
    const outsider = await signUp("Patch Outsider");
    const outsiderPatch = await patchLeague(league.id, outsider.cookie, {
      name: "Nope",
    });
    expect(outsiderPatch.status).toBe(403);
    const anonPatch = await api(`/api/v1/leagues/${league.id}`, {
      body: { name: "Nope" },
      method: "PATCH",
    });
    expect(anonPatch.status).toBe(401);
  });

  it("locks format fields after sessions exist but allows pre-session format changes", async () => {
    const { club, owner } = await setupClub({ ownerName: "Lock Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Lock League",
    });

    const badCombination = await patchLeague(league.id, owner.cookie, {
      sessionFormat: "up_down_ladder",
    });
    expect(badCombination.status).toBe(422);

    const toLadder = await patchLeague(league.id, owner.cookie, {
      containerType: "ladder",
      sessionFormat: "up_down_ladder",
    });
    expect(toLadder.status).toBe(200);
    expect(
      ((await toLadder.json()) as CreatedLeagueResponse).league
    ).toMatchObject({
      containerType: "ladder",
      format: "ladder",
      matchupType: "doubles",
      roundsPerNight: 3,
      sessionFormat: "up_down_ladder",
      standingsSort: [
        "ladder_step",
        "avg_point_diff",
        "last_played_at",
        "points_for",
        "name",
      ],
    });

    const backToLeague = await patchLeague(league.id, owner.cookie, {
      containerType: "league",
      sessionFormat: "fixed_shuffle",
    });
    expect(backToLeague.status).toBe(200);
    expect(
      ((await backToLeague.json()) as CreatedLeagueResponse).league
    ).toMatchObject({
      containerType: "league",
      format: "doubles_fixed",
      matchupType: "doubles",
      roundsPerNight: 3,
      sessionFormat: "fixed_shuffle",
      standingsSort: [
        "win_pct",
        "avg_point_diff",
        "sessions_played",
        "points_for",
        "name",
      ],
    });

    await addSession(league.id, {
      scheduledAt: new Date(Date.now() + 86_400_000),
      sessionNumber: 1,
    });

    const lockedFormat = await patchLeague(league.id, owner.cookie, {
      sessionFormat: "social_rotate",
    });
    expect(lockedFormat.status).toBe(409);
    expect(await lockedFormat.json()).toMatchObject({ code: "LEAGUE_LOCKED" });

    const lockedContainer = await patchLeague(league.id, owner.cookie, {
      containerType: "ladder",
      sessionFormat: "up_down_ladder",
    });
    expect(lockedContainer.status).toBe(409);

    const lockedMatchup = await patchLeague(league.id, owner.cookie, {
      matchupType: "singles",
    });
    expect(lockedMatchup.status).toBe(409);

    const sameFormat = await patchLeague(league.id, owner.cookie, {
      containerType: "league",
      matchupType: "doubles",
      name: "Still Editable",
      sessionFormat: "fixed_shuffle",
    });
    expect(sameFormat.status).toBe(200);
    expect(
      ((await sameFormat.json()) as CreatedLeagueResponse).league
    ).toMatchObject({
      name: "Still Editable",
      sessionFormat: "fixed_shuffle",
    });

    const nameOnly = await patchLeague(league.id, owner.cookie, {
      visibility: "hidden",
    });
    expect(nameOnly.status).toBe(200);
    expect(
      ((await nameOnly.json()) as CreatedLeagueResponse).league.visibility
    ).toBe("hidden");
  });

  it("cancels the league and only future scheduled sessions while keeping data", async () => {
    const { club, owner } = await setupClub({ ownerName: "Cancel Host" });
    const editor = await signUp("Cancel Editor");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Cancel Me",
    });
    const divisionId = await addDivision(league.id, "Open", 0);
    const player = await signUp("Cancel Player");
    await joinOk(league.joinCode as string, player.cookie);

    const now = Date.now();
    const day = 86_400_000;
    const futureScheduled = await addSession(league.id, {
      scheduledAt: new Date(now + day),
      sessionNumber: 1,
    });
    const futureCheckIn = await addSession(league.id, {
      scheduledAt: new Date(now + 2 * day),
      sessionNumber: 2,
      status: "check_in",
    });
    const futureCompleted = await addSession(league.id, {
      scheduledAt: new Date(now + 3 * day),
      sessionNumber: 3,
      status: "completed",
    });
    const pastScheduled = await addSession(league.id, {
      scheduledAt: new Date(now - day),
      sessionNumber: 4,
    });

    const anon = await api(`/api/v1/leagues/${league.id}/cancel`, {
      body: {},
      method: "POST",
    });
    expect(anon.status).toBe(401);
    const editorCancel = await api(`/api/v1/leagues/${league.id}/cancel`, {
      body: {},
      cookie: editor.cookie,
      method: "POST",
    });
    expect(editorCancel.status).toBe(403);

    const cancelResponse = await api(`/api/v1/leagues/${league.id}/cancel`, {
      body: {},
      cookie: owner.cookie,
      method: "POST",
    });
    expect(cancelResponse.status).toBe(200);
    const cancelled = ((await cancelResponse.json()) as CreatedLeagueResponse)
      .league;
    expect(cancelled).toMatchObject({
      id: league.id,
      joinCode: league.joinCode,
      status: "cancelled",
    });

    const rows = await testDb()
      .select({ id: leagueSession.id, status: leagueSession.status })
      .from(leagueSession)
      .where(eq(leagueSession.leagueId, league.id));
    const statusById = new Map(rows.map((row) => [row.id, row.status]));
    expect(statusById.get(futureScheduled)).toBe("cancelled");
    expect(statusById.get(futureCheckIn)).toBe("cancelled");
    expect(statusById.get(futureCompleted)).toBe("completed");
    expect(statusById.get(pastScheduled)).toBe("scheduled");

    expect(await listRosterRows(league.id)).toHaveLength(1);
    expect(await activeCount(league.id)).toBe(1);
    const detailResponse = await api(`/api/v1/leagues/${league.id}`, {
      cookie: owner.cookie,
    });
    const detail = (await detailResponse.json()) as ManagerLeagueResponse;
    expect(detail.divisions[0].id).toBe(divisionId);
    expect(detail.counts.rosterActive).toBe(1);

    const publicCancelled = await publicDetail(league.id);
    expect(publicCancelled.status).toBe(200);
    expect(
      ((await publicCancelled.json()) as PublicLeagueResponse).canJoin
    ).toBe(false);
  });

  it("returns USE_SESSION_SCHEDULER for org league managers and keeps access guards", async () => {
    const { club, owner } = await setupClub({ ownerName: "Schedule Host" });
    const editor = await signUp("Schedule Editor");
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Schedule League",
    });

    const anon = await api(`/api/v1/leagues/${league.id}/schedule`, {
      body: {},
      method: "POST",
    });
    expect(anon.status).toBe(401);

    const editorResponse = await api(`/api/v1/leagues/${league.id}/schedule`, {
      body: {},
      cookie: editor.cookie,
      method: "POST",
    });
    expect(editorResponse.status).toBe(403);
    expect(await editorResponse.json()).toMatchObject({
      code: "ORG_MANAGER_REQUIRED",
    });

    const managerResponse = await api(`/api/v1/leagues/${league.id}/schedule`, {
      body: { teamIds: ["a", "b"] },
      cookie: owner.cookie,
      method: "POST",
    });
    expect(managerResponse.status).toBe(409);
    expect(await managerResponse.json()).toMatchObject({
      code: "USE_SESSION_SCHEDULER",
    });

    const noBody = await api(`/api/v1/leagues/${league.id}/schedule`, {
      cookie: owner.cookie,
      method: "POST",
    });
    expect(noBody.status).toBe(409);

    const missing = await api("/api/v1/leagues/league_missing/schedule", {
      cookie: owner.cookie,
      method: "POST",
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });
  });
});

const currentUnitsOf = async (leagueId: string) => {
  const [row] = await testDb()
    .select({ currentUnits: leagueTable.currentUnits })
    .from(leagueTable)
    .where(eq(leagueTable.id, leagueId));
  return row?.currentUnits;
};

describe("public league detail", () => {
  it("returns public detail with sessions, standings, playoff, and no private leakage", async () => {
    const { club, owner } = await setupClub({
      city: "Austin",
      name: "Public Club",
      ownerName: "Public Host",
      state: "TX",
    });
    const created = await createLeagueOk(owner.cookie, club.id, {
      locationLabel: "Kanis Park",
      name: "Public Social",
    });
    const divOpen = await addDivision(created.id, "Open", 0);
    const divAdvanced = await addDivision(created.id, "Advanced", 1);
    const now = Date.now();
    const day = 86_400_000;

    await addSession(created.id, {
      divisionId: divOpen,
      scheduledAt: new Date(now - day),
      sessionFormat: "social_rotate",
      sessionNumber: 1,
      status: "completed",
      title: "Week 1",
    });
    const upcomingIds = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        addSession(created.id, {
          divisionId: divOpen,
          scheduledAt: new Date(now + (index + 1) * day),
          sessionFormat: "social_rotate",
          sessionNumber: index + 2,
          status: index === 1 ? "check_in" : "scheduled",
          title: `Week ${index + 2}`,
        })
      )
    );
    await addSession(created.id, {
      scheduledAt: new Date(now + 20 * day),
      sessionNumber: 20,
      status: "cancelled",
    });

    const player = await signUp("Public Player");
    const teamAId = await addTeam(created.id, owner.id, "Ace Pair", {
      divisionId: divOpen,
      matchesLost: 1,
      matchesWon: 3,
      pointsDiff: 15,
      teamPoints: 45,
    });
    const teamBId = await addTeam(created.id, owner.id, "Baseline Crew", {
      divisionId: divAdvanced,
    });
    const lastPlayedAt = new Date(now - 2 * day);
    const standingAId = await addStanding(created.id, {
      avgPointDiff: 3.75,
      divisionId: divOpen,
      eligible: true,
      gamesLost: 2,
      gamesWon: 6,
      lastPlayedAt,
      matchesLost: 1,
      matchesTied: 0,
      matchesWon: 3,
      participationPct: 100,
      pointDiff: 15,
      pointsAgainst: 30,
      pointsFor: 45,
      rank: 1,
      sessionsEligible: 4,
      sessionsPlayed: 4,
      subjectId: teamAId,
      subjectType: "team",
      winPct: 0.75,
    });
    await addStanding(created.id, {
      divisionId: divAdvanced,
      eligible: false,
      pointsFor: 10,
      rank: 2,
      subjectId: teamBId,
      subjectType: "team",
    });

    const eventId = createId();
    await testDb()
      .insert(event)
      .values({
        id: eventId,
        name: "Public Finals",
        organizerUserId: owner.id,
        startsAt: new Date(now + 30 * day),
      });
    const seededAt = new Date(now - 60_000);
    await setLeague(created.id, {
      playoffEventId: eventId,
      playoffSeededAt: seededAt,
    });

    const response = await publicDetail(created.id);
    expect(response.status).toBe(200);
    const body = (await response.json()) as PublicLeagueResponse;
    expect(body.joinCode).toBe(created.joinCode);
    expect(body.league).toMatchObject({
      id: created.id,
      joinCode: created.joinCode,
      status: "recruiting",
      visibility: "public",
    });
    expect(body.league.nextSession).toEqual({
      id: upcomingIds[0],
      scheduledAt: new Date(now + day).toISOString(),
      sessionNumber: 2,
      status: "scheduled",
    });
    expect(body.canJoin).toBe(true);
    expect(body.organization).toEqual({
      city: "Austin",
      id: club.id,
      isOfficial: false,
      logoUrl: null,
      name: "Public Club",
      slug: club.slug,
      state: "TX",
    });
    expect(Object.keys(body.organization as object).toSorted()).toEqual([
      "city",
      "id",
      "isOfficial",
      "logoUrl",
      "name",
      "slug",
      "state",
    ]);
    expect(body.divisions.map((division) => division.id)).toEqual([
      divOpen,
      divAdvanced,
    ]);
    expect(body.viewer).toEqual({
      authenticated: false,
      onRoster: false,
      paymentStatus: null,
      teamId: null,
    });
    expect(body.playoff).toEqual({ eventId, seededAt: seededAt.toISOString() });
    expect(body.upcomingSessions).toHaveLength(5);
    expect(body.upcomingSessions.map((session) => session.id)).toEqual(
      upcomingIds.slice(0, 5)
    );
    expect(body.upcomingSessions[1]).toMatchObject({
      id: upcomingIds[1],
      status: "check_in",
    });
    expect(Object.keys(body.upcomingSessions[0]).toSorted()).toEqual(
      [
        "checkedInCount",
        "courtLabels",
        "currentRound",
        "divisionId",
        "id",
        "leagueId",
        "roundCount",
        "scheduledAt",
        "sessionFormat",
        "sessionNumber",
        "status",
        "title",
        "weekNumber",
      ].toSorted()
    );
    expect(body.standings).toHaveLength(2);
    expect(body.standings[0]).toMatchObject({
      avgPointDiff: 3.75,
      displayName: "Ace Pair",
      divisionId: divOpen,
      divisionName: "Open",
      eligible: true,
      gamesLost: 2,
      gamesWon: 6,
      id: standingAId,
      lastPlayedAt: lastPlayedAt.toISOString(),
      leagueId: created.id,
      matchesLost: 1,
      matchesTied: 0,
      matchesWon: 3,
      participationPct: 100,
      pointDiff: 15,
      pointsAgainst: 30,
      pointsFor: 45,
      rank: 1,
      sessionsEligible: 4,
      sessionsPlayed: 4,
      subjectId: teamAId,
      subjectType: "team",
      username: null,
      winPct: 0.75,
    });
    expect(body.standings[1]).toMatchObject({
      displayName: "Baseline Crew",
      divisionName: "Advanced",
      eligible: false,
      rank: 2,
      subjectId: teamBId,
      username: null,
    });

    const serialized = JSON.stringify(body);
    expect(body.viewer.paymentStatus).toBeNull();
    expect(serialized).not.toContain("checkInToken");
    expect(serialized).not.toContain("stripe");

    await joinOk(created.joinCode as string, player.cookie);
    await testDb()
      .update(leagueRosterMember)
      .set({ paymentStatus: "paid" })
      .where(
        and(
          eq(leagueRosterMember.leagueId, created.id),
          eq(leagueRosterMember.userId, player.id),
          eq(leagueRosterMember.active, true)
        )
      );
    const viewerResponse = await publicDetail(created.id, {
      cookie: player.cookie,
    });
    const viewerBody = (await viewerResponse.json()) as PublicLeagueResponse;
    expect(viewerBody.viewer).toEqual({
      authenticated: true,
      onRoster: true,
      paymentStatus: "paid",
      teamId: null,
    });
    expect(viewerBody.canJoin).toBe(false);
  });

  it("keeps private leagues hidden unless the viewer manages the org or supplies the code", async () => {
    const owner = await signUp("Private Owner");
    const admin = await signUp("Private Admin");
    const editor = await signUp("Private Editor");
    const outsider = await signUp("Private Outsider");
    const club = await createClub(owner, { name: "Private Club" });
    await addOrgMember(owner, club.slug, "admin", admin.username);
    await addOrgMember(owner, club.slug, "editor", editor.username);
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Private League",
      visibility: "private",
    });
    const code = league.joinCode as string;

    const deniedRequests = [
      await publicDetail(league.id),
      await publicDetail(league.id, { code: "wrong-code" }),
      await publicDetail(league.id, { cookie: outsider.cookie }),
      await publicDetail(league.id, { cookie: editor.cookie }),
    ];
    const deniedBodies = await Promise.all(
      deniedRequests.map((response) => response.json())
    );
    for (const [index, response] of deniedRequests.entries()) {
      expect(response.status).toBe(404);
      expect(deniedBodies[index]).toMatchObject({ code: "LEAGUE_NOT_FOUND" });
    }

    const byCode = await publicDetail(league.id, { code });
    expect(byCode.status).toBe(200);
    const byCodeBody = (await byCode.json()) as PublicLeagueResponse;
    expect(byCodeBody.joinCode).toBe(code);
    expect(byCodeBody.league.joinCode).toBe(code);
    expect(byCodeBody.canJoin).toBe(true);

    const managerViews = await Promise.all(
      [owner, admin].map(async (manager) => {
        const response = await publicDetail(league.id, {
          cookie: manager.cookie,
        });
        return {
          body: (await response.json()) as PublicLeagueResponse,
          response,
        };
      })
    );
    for (const { body, response } of managerViews) {
      expect(response.status).toBe(200);
      expect(body.joinCode).toBe(code);
      expect(body.viewer.authenticated).toBe(true);
    }

    const outsiderByCode = await publicDetail(league.id, {
      code,
      cookie: outsider.cookie,
    });
    expect(outsiderByCode.status).toBe(200);
    expect(
      ((await outsiderByCode.json()) as PublicLeagueResponse).joinCode
    ).toBe(code);

    await setLeague(league.id, { currentUnits: league.maxUnits });
    const fullResponse = await publicDetail(league.id, { code });
    const fullBody = (await fullResponse.json()) as PublicLeagueResponse;
    expect(fullBody.joinCode).toBe(code);
    expect(fullBody.canJoin).toBe(false);
  });

  it("hides hidden leagues from everyone and 404s unknown or legacy ids", async () => {
    const { club, owner } = await setupClub({ ownerName: "Hidden Owner" });
    const hidden = await createLeagueOk(owner.cookie, club.id, {
      name: "Hidden League",
      visibility: "hidden",
    });
    const hiddenCode = hidden.joinCode as string;
    const hiddenRequests = [
      await publicDetail(hidden.id),
      await publicDetail(hidden.id, { code: hiddenCode }),
      await publicDetail(hidden.id, { cookie: owner.cookie }),
      await publicDetail(hidden.id, { code: hiddenCode, cookie: owner.cookie }),
    ];
    const hiddenBodies = await Promise.all(
      hiddenRequests.map((response) => response.json())
    );
    for (const [index, response] of hiddenRequests.entries()) {
      expect(response.status).toBe(404);
      expect(hiddenBodies[index]).toMatchObject({ code: "LEAGUE_NOT_FOUND" });
    }

    const legacyId = await insertLegacyLeague(owner.id, {
      joinCode: "legacycode12",
      visibility: "public",
    });
    const legacyDetail = await publicDetail(legacyId, { code: "legacycode12" });
    expect(legacyDetail.status).toBe(404);
    expect(await legacyDetail.json()).toMatchObject({
      code: "LEAGUE_NOT_FOUND",
    });

    const missing = await publicDetail("league_missing");
    expect(missing.status).toBe(404);
  });

  it("exports only accessible non-cancelled sessions as a private-safe calendar", async () => {
    const { club, owner } = await setupClub({ ownerName: "Calendar Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Calendar League",
      visibility: "private",
    });
    await addSession(league.id, {
      scheduledAt: new Date("2027-01-07T23:30:00.000Z"),
      sessionNumber: 1,
      status: "scheduled",
      title: "Opening Night",
      weekNumber: 1,
    });
    await addSession(league.id, {
      scheduledAt: new Date("2027-01-14T23:30:00.000Z"),
      sessionNumber: 2,
      status: "cancelled",
      title: "Cancelled Night",
      weekNumber: 2,
    });

    const denied = await api(`/api/v1/leagues/${league.id}/calendar.ics`);
    expect(denied.status).toBe(404);
    expect(await denied.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const response = await api(
      `/api/v1/leagues/${league.id}/calendar.ics?code=${encodeURIComponent(league.joinCode ?? "")}`
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "text/calendar; charset=utf-8"
    );
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="league-${league.id}.ics"`
    );
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const calendar = await response.text();
    expect(calendar.match(/BEGIN:VEVENT/gu)).toHaveLength(1);
    expect(calendar).toContain("Opening Night");
    expect(calendar).toContain(`?code=${league.joinCode}`);
    expect(calendar).not.toContain("Cancelled Night");
  });
});

describe("league announcements", () => {
  it("limits writes to managers and hides draft recaps from non-managers", async () => {
    const { club, owner } = await setupClub({ ownerName: "Announcement Host" });
    const outsider = await signUp("Announcement Viewer");
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Announcement League",
    });
    const base = `/api/v1/leagues/${league.id}/posts`;
    const createdResponse = await api(base, {
      body: { bodyCopy: "Court 2 starts at six." },
      cookie: owner.cookie,
      method: "POST",
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      post: {
        authorDisplayName: string;
        bodyCopy: string;
        id: string;
        postType: string;
      };
    };
    expect(created.post).toMatchObject({
      authorDisplayName: owner.name,
      bodyCopy: "Court 2 starts at six.",
      postType: "announcement",
    });

    const rejectedSystemCreate = await api(base, {
      body: { bodyCopy: "Draft", postType: "draft_recap" },
      cookie: owner.cookie,
      method: "POST",
    });
    expect(rejectedSystemCreate.status).toBe(400);
    expect(await rejectedSystemCreate.json()).toMatchObject({
      code: "POST_TYPE_NOT_ALLOWED",
    });
    const rejectedOutsiderCreate = await api(base, {
      body: { bodyCopy: "Not a manager." },
      cookie: outsider.cookie,
      method: "POST",
    });
    expect(rejectedOutsiderCreate.status).toBe(403);
    expect(await rejectedOutsiderCreate.json()).toMatchObject({
      code: "ORG_MANAGER_REQUIRED",
    });

    const draftRecapId = createId();
    await testDb().insert(leaguePost).values({
      authorUserId: null,
      bodyCopy: "Internal draft recap.",
      createdAt: new Date(),
      id: draftRecapId,
      leagueId: league.id,
      matchupId: null,
      postType: "draft_recap",
      videoPlaybackUrl: null,
    });
    const publicFeedResponse = await api(base, { cookie: outsider.cookie });
    const publicFeed = (await publicFeedResponse.json()) as {
      nextOffset: number | null;
      posts: { id: string }[];
    };
    expect(publicFeed.posts.map((post) => post.id)).toEqual([created.post.id]);
    expect(publicFeed.nextOffset).toBeNull();
    const draftFilteredResponse = await api(`${base}?type=draft_recap`);
    const draftFiltered = (await draftFilteredResponse.json()) as {
      posts: unknown[];
    };
    expect(draftFiltered.posts).toEqual([]);
    const managerFeedResponse = await api(base, { cookie: owner.cookie });
    const managerFeed = (await managerFeedResponse.json()) as {
      posts: { id: string; postType: string }[];
    };
    expect(managerFeed.posts.map((post) => post.postType).toSorted()).toEqual([
      "announcement",
      "draft_recap",
    ]);

    const updatedResponse = await api(`${base}/${created.post.id}`, {
      body: { bodyCopy: "Court 2 starts at seven." },
      cookie: owner.cookie,
      method: "PATCH",
    });
    expect(updatedResponse.status).toBe(200);
    expect(await updatedResponse.json()).toMatchObject({
      post: { bodyCopy: "Court 2 starts at seven." },
    });
    const missingUpdate = await api(`${base}/missing`, {
      body: { bodyCopy: "Missing." },
      cookie: owner.cookie,
      method: "PATCH",
    });
    expect(missingUpdate.status).toBe(404);
    expect(await missingUpdate.json()).toMatchObject({
      code: "LEAGUE_POST_NOT_FOUND",
    });
    const deleted = await api(`${base}/${created.post.id}`, {
      cookie: owner.cookie,
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({
      deleted: true,
      id: created.post.id,
    });
    const missingDelete = await api(`${base}/missing`, {
      cookie: owner.cookie,
      method: "DELETE",
    });
    expect(missingDelete.status).toBe(404);
    expect(await missingDelete.json()).toMatchObject({
      code: "LEAGUE_POST_NOT_FOUND",
    });

    await setLeague(league.id, { visibility: "hidden" });
    const hiddenPublicRead = await api(base);
    expect(hiddenPublicRead.status).toBe(404);
    const hiddenManagerRead = await api(base, { cookie: owner.cookie });
    expect(hiddenManagerRead.status).toBe(200);
  });
});

describe("league join flow", () => {
  it("joins solo, returns member shape, is idempotent, and recomputes current units", async () => {
    const { club, owner } = await setupClub({ ownerName: "Join Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Solo Join League",
    });
    const openId = await addDivision(league.id, "Open", 0);
    await addDivision(league.id, "Advanced", 1);
    const code = league.joinCode as string;
    const player1 = await signUp("Solo Player One");
    const player2 = await signUp("Solo Player Two");

    const anon = await joinLeague(code, "");
    expect(anon.status).toBe(401);

    const firstResponse = await joinLeague(code, player1.cookie);
    expect(firstResponse.status).toBe(201);
    const firstBody = (await firstResponse.json()) as JoinResponse;
    expect(firstBody.team).toBeUndefined();
    expect(firstBody.members).toBeUndefined();
    expect(firstBody.member).toMatchObject({
      active: true,
      displayName: player1.name,
      divisionId: openId,
      image: null,
      isSub: false,
      paymentStatus: "free",
      rating: null,
      squadLine: "STARTER",
      subForUserId: null,
      teamId: null,
      teamName: null,
      userId: player1.id,
      username: player1.username,
    });
    expect(typeof firstBody.member.createdAt).toBe("string");
    expect(await listRosterRows(league.id)).toHaveLength(1);
    expect(await currentUnitsOf(league.id)).toBe(1);

    const rejoinResponse = await joinLeague(code, player1.cookie, {
      rating: 4,
    });
    expect(rejoinResponse.status).toBe(200);
    const rejoin = (await rejoinResponse.json()) as JoinResponse;
    expect(rejoin).toMatchObject({
      alreadyOnRoster: true,
      member: {
        active: true,
        id: firstBody.member.id,
        rating: null,
        teamId: null,
        userId: player1.id,
      },
    });
    expect(await listRosterRows(league.id)).toHaveLength(1);
    expect(await currentUnitsOf(league.id)).toBe(1);

    const secondBody = await joinOk(code, player2.cookie, {});
    expect(secondBody.member).toMatchObject({
      active: true,
      divisionId: openId,
      userId: player2.id,
    });
    expect(await activeCount(league.id)).toBe(2);
    expect(await currentUnitsOf(league.id)).toBe(2);
  });

  it("handles paid entry fees, division overrides, ratings, and join validation", async () => {
    const { club, owner } = await setupClub({ ownerName: "Paid Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      entryFeeCents: 2500,
      name: "Paid League",
    });
    const advancedId = await addDivision(league.id, "Advanced", 1);
    const code = league.joinCode as string;
    const player = await signUp("Paid Player");

    const joined = await joinOk(code, player.cookie, {
      divisionId: advancedId,
      rating: 3.5,
    });
    expect(joined.member).toMatchObject({
      divisionId: advancedId,
      paymentStatus: "pending",
      rating: 3.5,
    });

    const other = await signUp("Other Division Player");
    const missingDivision = await joinLeague(code, other.cookie, {
      divisionId: "division_missing",
    });
    expect(missingDivision.status).toBe(404);
    expect(await missingDivision.json()).toMatchObject({
      code: "DIVISION_NOT_FOUND",
    });

    const otherLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Other Division League",
    });
    const foreignDivisionId = await addDivision(otherLeague.id, "Foreign", 0);
    const foreignDivision = await joinLeague(code, other.cookie, {
      divisionId: foreignDivisionId,
    });
    expect(foreignDivision.status).toBe(404);
    expect(await foreignDivision.json()).toMatchObject({
      code: "DIVISION_NOT_FOUND",
    });

    const badRating = await joinLeague(code, other.cookie, { rating: 9 });
    expect(badRating.status).toBe(400);
    expect(await badRating.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Validation failed",
    });

    const emptyPartner = await joinLeague(code, other.cookie, {
      partnerUsername: "   ",
    });
    expect(emptyPartner.status).toBe(400);

    const unknownCode = await joinLeague("doesnotexist", other.cookie);
    expect(unknownCode.status).toBe(404);
    expect(await unknownCode.json()).toMatchObject({
      code: "LEAGUE_NOT_FOUND",
    });

    expect(await listRosterRows(league.id)).toHaveLength(1);
    expect(await activeCount(otherLeague.id)).toBe(0);
  });

  it("enforces capacity for solo joins and reactivates inactive members", async () => {
    const { club, owner } = await setupClub({ ownerName: "Capacity Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      maxUnits: 4,
      name: "Small League",
    });
    const code = league.joinCode as string;
    const players = [
      await signUp("Cap One"),
      await signUp("Cap Two"),
      await signUp("Cap Three"),
      await signUp("Cap Four"),
    ];
    const fifth = await signUp("Cap Five");
    const joinedIds: string[] = [];
    for (const player of players) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential joins exercise incremental capacity
      const joined = await joinOk(code, player.cookie);
      joinedIds.push(joined.member.id);
    }

    const full = await joinLeague(code, fifth.cookie);
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({
      code: "CAPACITY_REACHED",
      details: { activeCount: 4, maxUnits: 4, required: 1 },
      message: "This league is full",
    });
    expect(await listRosterRows(league.id)).toHaveLength(4);

    await testDb()
      .update(leagueRosterMember)
      .set({ active: false })
      .where(eq(leagueRosterMember.id, joinedIds[0]));
    const reactivated = await joinOk(code, players[0].cookie);
    expect(reactivated.member).toMatchObject({
      active: true,
      id: joinedIds[0],
      userId: players[0].id,
    });
    expect(await listRosterRows(league.id)).toHaveLength(4);
    expect(await activeCount(league.id)).toBe(4);
    expect(await currentUnitsOf(league.id)).toBe(4);

    const fullAgain = await joinLeague(code, fifth.cookie);
    expect(fullAgain.status).toBe(409);
    const publicResponse = await publicDetail(league.id);
    const publicBody = (await publicResponse.json()) as PublicLeagueResponse;
    expect(publicBody.league.currentUnits).toBe(4);
    expect(publicBody.canJoin).toBe(false);
  });

  it("creates a doubles team with both roster rows atomically", async () => {
    const { club, owner } = await setupClub({ ownerName: "Doubles Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Doubles League",
      sessionFormat: "fixed_shuffle",
    });
    const openId = await addDivision(league.id, "Open", 0);
    const code = league.joinCode as string;
    const caller = await signUp("Caller One");
    const partner = await signUp("Partner Two");

    const response = await joinLeague(code, caller.cookie, {
      partnerUsername: partner.username.toUpperCase(),
      rating: 4,
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as JoinResponse;
    const { team } = body;
    expect(team).toBeDefined();
    expect(body.members).toHaveLength(2);
    const callerMember = body.member;
    const partnerMember = body.members?.find(
      (member) => member.userId === partner.id
    );
    expect(callerMember).toMatchObject({
      active: true,
      displayName: caller.name,
      divisionId: openId,
      rating: 4,
      squadLine: "STARTER",
      teamId: team?.id,
      teamName: team?.name,
      userId: caller.id,
    });
    expect(partnerMember).toMatchObject({
      active: true,
      displayName: partner.name,
      divisionId: openId,
      rating: null,
      squadLine: "STARTER",
      teamId: team?.id,
      teamName: team?.name,
      userId: partner.id,
    });
    expect(team).toMatchObject({
      active: true,
      captainUserId: caller.id,
      divisionId: openId,
      id: expect.any(String),
      leagueId: league.id,
      name: `${caller.name} / ${partner.name}`,
      skill: null,
      subs: [],
    });
    expect(team?.starters).toHaveLength(2);
    expect(team?.starters.map((starter) => starter.userId).toSorted()).toEqual(
      [caller.id, partner.id].toSorted()
    );
    expect(
      team?.starters.find((starter) => starter.userId === caller.id)
    ).toMatchObject({
      displayName: caller.name,
      rating: 4,
      username: caller.username,
    });
    expect(
      team?.starters.find((starter) => starter.userId === partner.id)
    ).toMatchObject({
      displayName: partner.name,
      rating: null,
      username: partner.username,
    });

    const rosterRows = await listRosterRows(league.id);
    expect(rosterRows).toHaveLength(2);
    expect(
      rosterRows.every(
        (row) =>
          row.active &&
          row.teamId === team?.id &&
          row.divisionId === openId &&
          row.squadLine === "STARTER" &&
          row.paymentStatus === "free"
      )
    ).toBe(true);
    const teamRows = await listTeamRowsDb(league.id);
    expect(teamRows).toHaveLength(1);
    expect(teamRows[0]).toMatchObject({
      captainUserId: caller.id,
      id: team?.id,
      name: team?.name,
    });
    expect(await currentUnitsOf(league.id)).toBe(2);

    const detailResponse = await api(`/api/v1/leagues/${league.id}`, {
      cookie: owner.cookie,
    });
    const detail = (await detailResponse.json()) as ManagerLeagueResponse;
    expect(detail.teams).toHaveLength(1);
    expect(detail.counts).toMatchObject({ rosterActive: 2, teamsActive: 1 });
    expect(detail.teams[0].starters).toHaveLength(2);

    const callerResponse = await publicDetail(league.id, {
      cookie: caller.cookie,
    });
    const callerView = (await callerResponse.json()) as PublicLeagueResponse;
    expect(callerView.viewer).toEqual({
      authenticated: true,
      onRoster: true,
      paymentStatus: "free",
      teamId: team?.id,
    });
    expect(callerView.canJoin).toBe(false);
    const partnerResponse = await publicDetail(league.id, {
      cookie: partner.cookie,
    });
    const partnerView = (await partnerResponse.json()) as PublicLeagueResponse;
    expect(partnerView.viewer).toEqual({
      authenticated: true,
      onRoster: true,
      paymentStatus: "free",
      teamId: team?.id,
    });
    const anonResponse = await publicDetail(league.id);
    const anonView = (await anonResponse.json()) as PublicLeagueResponse;
    expect(anonView.viewer).toEqual({
      authenticated: false,
      onRoster: false,
      paymentStatus: null,
      teamId: null,
    });
    expect(anonView.canJoin).toBe(true);

    const rejoinResponse = await joinLeague(code, caller.cookie, {
      partnerUsername: partner.username,
    });
    expect(rejoinResponse.status).toBe(200);
    const rejoin = (await rejoinResponse.json()) as JoinResponse;
    expect(rejoin).toMatchObject({
      alreadyOnRoster: true,
      member: { id: callerMember.id, teamId: team?.id },
    });
    expect(await listRosterRows(league.id)).toHaveLength(2);
    expect(await listTeamRowsDb(league.id)).toHaveLength(1);

    const partnerRejoinResponse = await joinLeague(code, partner.cookie);
    expect(partnerRejoinResponse.status).toBe(200);
    const partnerRejoin = (await partnerRejoinResponse.json()) as JoinResponse;
    expect(partnerRejoin).toMatchObject({
      alreadyOnRoster: true,
      member: { id: partnerMember?.id, teamId: team?.id },
    });
  });

  it("rejects unknown partners, self partners, active partners, and singles partners", async () => {
    const { club, owner } = await setupClub({
      ownerName: "Partner Error Host",
    });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Partner Errors",
      sessionFormat: "fixed_shuffle",
    });
    const code = league.joinCode as string;
    const caller = await signUp("Partner Caller");
    const activePartner = await signUp("Active Partner");
    const observer = await signUp("Partner Observer");
    await joinOk(code, activePartner.cookie);

    const alreadyOnRoster = await joinLeague(code, caller.cookie, {
      partnerUsername: activePartner.username,
    });
    expect(alreadyOnRoster.status).toBe(409);
    expect(await alreadyOnRoster.json()).toEqual({
      code: "ALREADY_ON_ROSTER",
      details: { username: activePartner.username },
      message: "That player is already on the roster",
    });

    const unknown = await joinLeague(code, caller.cookie, {
      partnerUsername: "missing-player-xyz",
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: "USER_NOT_FOUND" });

    const self = await joinLeague(code, caller.cookie, {
      partnerUsername: caller.username,
    });
    expect(self.status).toBe(422);
    expect(await self.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "You can't partner with yourself",
    });

    expect(await listRosterRows(league.id)).toHaveLength(1);
    expect(await listTeamRowsDb(league.id)).toHaveLength(0);
    expect(await currentUnitsOf(league.id)).toBe(1);

    const singlesLeague = await createLeagueOk(owner.cookie, club.id, {
      matchupType: "singles",
      name: "Singles Only",
    });
    const singlesJoin = await joinLeague(
      singlesLeague.joinCode as string,
      caller.cookie,
      { partnerUsername: observer.username }
    );
    expect(singlesJoin.status).toBe(422);
    expect(await singlesJoin.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { partnerUsername: observer.username },
      message: "Singles leagues don't use partners",
    });
    expect(await listRosterRows(singlesLeague.id)).toHaveLength(0);
  });

  it("counts both the caller and a new partner against capacity", async () => {
    const { club, owner } = await setupClub({
      ownerName: "Pair Capacity Host",
    });
    const league = await createLeagueOk(owner.cookie, club.id, {
      maxUnits: 4,
      name: "Pair Capacity",
      sessionFormat: "fixed_shuffle",
    });
    const code = league.joinCode as string;
    const p1 = await signUp("Pair Cap One");
    const p2 = await signUp("Pair Cap Two");
    const p3 = await signUp("Pair Cap Three");
    const caller = await signUp("Pair Cap Caller");
    const partner = await signUp("Pair Cap Partner");
    for (const player of [p1, p2, p3]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential joins fill the roster one unit at a time
      await joinOk(code, player.cookie);
    }

    const full = await joinLeague(code, caller.cookie, {
      partnerUsername: partner.username,
    });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({
      code: "CAPACITY_REACHED",
      details: { activeCount: 3, maxUnits: 4, required: 2 },
      message: "This league is full",
    });
    const rosterRows = await listRosterRows(league.id);
    expect(rosterRows).toHaveLength(3);
    expect(
      rosterRows.some(
        (row) => row.userId === caller.id || row.userId === partner.id
      )
    ).toBe(false);
    expect(await listTeamRowsDb(league.id)).toHaveLength(0);
    expect(await currentUnitsOf(league.id)).toBe(3);
  });

  it("reactivates an inactive partner into a newly created team", async () => {
    const { club, owner } = await setupClub({ ownerName: "Reactivate Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      maxUnits: 4,
      name: "Reactivate League",
      sessionFormat: "fixed_shuffle",
    });
    const code = league.joinCode as string;
    const partner = await signUp("Reactivate Partner");
    const callerA = await signUp("Reactivate Caller A");
    const callerB = await signUp("Reactivate Caller B");

    const partnerSolo = await joinOk(code, partner.cookie);
    await testDb()
      .update(leagueRosterMember)
      .set({ active: false, teamId: null })
      .where(eq(leagueRosterMember.id, partnerSolo.member.id));
    const first = await joinOk(code, callerA.cookie, {
      partnerUsername: partner.username,
    });
    const firstTeamId = first.team?.id as string;
    const rowsAfterFirst = await listRosterRows(league.id);
    const partnerRowAfterFirst = rowsAfterFirst.find(
      (row) => row.userId === partner.id
    );
    expect(partnerRowAfterFirst).toMatchObject({
      active: true,
      id: partnerSolo.member.id,
      teamId: firstTeamId,
    });

    await testDb()
      .update(leagueRosterMember)
      .set({ active: false, teamId: null })
      .where(eq(leagueRosterMember.id, partnerSolo.member.id));
    const second = await joinOk(code, callerB.cookie, {
      partnerUsername: partner.username,
    });
    const secondTeamId = second.team?.id as string;
    expect(secondTeamId).toBeTruthy();
    expect(secondTeamId).not.toBe(firstTeamId);
    const rowsAfterSecond = await listRosterRows(league.id);
    const partnerRowAfterSecond = rowsAfterSecond.find(
      (row) => row.userId === partner.id
    );
    expect(partnerRowAfterSecond).toMatchObject({
      active: true,
      id: partnerSolo.member.id,
      teamId: secondTeamId,
    });
    expect(await listRosterRows(league.id)).toHaveLength(3);
    expect(await activeCount(league.id)).toBe(3);
    expect(await currentUnitsOf(league.id)).toBe(3);
    expect(await listTeamRowsDb(league.id)).toHaveLength(2);
  });

  it("rejects joins to hidden, cancelled, completed, and playoffs leagues while allowing active", async () => {
    const { club, owner } = await setupClub({ ownerName: "Closed Host" });
    const player = await signUp("Closed Player");

    const hidden = await createLeagueOk(owner.cookie, club.id, {
      name: "Hidden Join",
      visibility: "hidden",
    });
    const hiddenJoin = await joinLeague(
      hidden.joinCode as string,
      player.cookie
    );
    expect(hiddenJoin.status).toBe(404);
    expect(await hiddenJoin.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const cancelled = await createLeagueOk(owner.cookie, club.id, {
      name: "Cancelled Join",
    });
    await api(`/api/v1/leagues/${cancelled.id}/cancel`, {
      body: {},
      cookie: owner.cookie,
      method: "POST",
    });
    const cancelledJoin = await joinLeague(
      cancelled.joinCode as string,
      player.cookie
    );
    expect(cancelledJoin.status).toBe(409);
    expect(await cancelledJoin.json()).toMatchObject({ code: "LEAGUE_LOCKED" });

    const closedResults = await Promise.all(
      (["completed", "playoffs"] as const).map(async (status) => {
        const closedLeague = await createLeagueOk(owner.cookie, club.id, {
          name: `Join ${status}`,
        });
        await setLeague(closedLeague.id, { status });
        const response = await joinLeague(
          closedLeague.joinCode as string,
          player.cookie
        );
        return {
          body: await response.json(),
          response,
          rosterRows: await listRosterRows(closedLeague.id),
        };
      })
    );
    for (const { body, response, rosterRows } of closedResults) {
      expect(response.status).toBe(409);
      expect(body).toMatchObject({ code: "LEAGUE_LOCKED" });
      expect(rosterRows).toHaveLength(0);
    }

    const active = await createLeagueOk(owner.cookie, club.id, {
      name: "Active Join",
    });
    await setLeague(active.id, { status: "active" });
    const activeJoin = await joinOk(active.joinCode as string, player.cookie);
    expect(activeJoin.member).toMatchObject({
      active: true,
      userId: player.id,
    });

    expect(await listRosterRows(hidden.id)).toHaveLength(0);
    expect(await listRosterRows(cancelled.id)).toHaveLength(0);
  });
});

describe("league matchups and standings", () => {
  it("serves public matchups and standings with division and eligibility filters", async () => {
    const { club, owner } = await setupClub({ ownerName: "Standings Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Standings League",
    });
    const divisionId = await addDivision(league.id, "Open", 0);
    const otherDivisionId = await addDivision(league.id, "Advanced", 1);
    const teamA = await addTeam(league.id, owner.id, "Team Alpha", {
      divisionId,
    });
    const teamB = await addTeam(league.id, owner.id, "Team Bravo", {
      divisionId: otherDivisionId,
    });
    const teamC = await addTeam(league.id, owner.id, "Team Charlie", {
      divisionId,
    });

    const matchupWeek2 = createId();
    const matchupWeek1 = createId();
    await testDb()
      .insert(leagueMatchup)
      .values([
        {
          awayTeamId: teamB,
          homeTeamId: teamA,
          id: matchupWeek2,
          leagueId: league.id,
          weekNumber: 2,
        },
        {
          awayTeamId: teamC,
          homeTeamId: teamB,
          id: matchupWeek1,
          leagueId: league.id,
          weekNumber: 1,
        },
      ]);

    const standingA = await addStanding(league.id, {
      divisionId,
      eligible: true,
      pointsFor: 40,
      rank: 1,
      subjectId: teamA,
      subjectType: "team",
    });
    const standingC = await addStanding(league.id, {
      divisionId,
      eligible: false,
      pointsFor: 12,
      rank: 3,
      subjectId: teamC,
      subjectType: "team",
    });

    const matchupsResponse = await api(`/api/v1/leagues/${league.id}/matchups`);
    expect(matchupsResponse.status).toBe(200);
    const matchupsBody = (await matchupsResponse.json()) as {
      matchups: Record<string, unknown>[];
    };
    expect(matchupsBody.matchups).toHaveLength(2);
    expect(matchupsBody.matchups[0]).toMatchObject({
      awayTeamId: teamC,
      homeTeamId: teamB,
      id: matchupWeek1,
      leagueId: league.id,
      status: "scheduled",
      weekNumber: 1,
    });
    expect(matchupsBody.matchups[1]).toMatchObject({
      awayTeamId: teamB,
      homeTeamId: teamA,
      id: matchupWeek2,
      leagueId: league.id,
      weekNumber: 2,
    });
    expect(matchupsBody.matchups[0]).not.toHaveProperty("checkInToken");
    expect(matchupsBody.matchups.map((row) => row.id)).toEqual([
      matchupWeek1,
      matchupWeek2,
    ]);

    const standingsResponse = await api(
      `/api/v1/leagues/${league.id}/standings`
    );
    expect(standingsResponse.status).toBe(200);
    const standingsBody = (await standingsResponse.json()) as {
      standings: StandingRow[];
    };
    expect(standingsBody.standings.map((row) => row.id)).toEqual([
      standingA,
      standingC,
    ]);
    expect(standingsBody.standings[0]).toMatchObject({
      displayName: "Team Alpha",
      divisionId,
      divisionName: "Open",
      eligible: true,
      leagueId: league.id,
      rank: 1,
      subjectId: teamA,
      username: null,
    });

    const filteredDivision = await api(
      `/api/v1/leagues/${league.id}/standings?divisionId=${otherDivisionId}`
    );
    expect(
      ((await filteredDivision.json()) as { standings: StandingRow[] })
        .standings
    ).toEqual([]);
    const onlyEligible = await api(
      `/api/v1/leagues/${league.id}/standings?includeIneligible=0`
    );
    const eligibleBody = (await onlyEligible.json()) as {
      standings: StandingRow[];
    };
    expect(eligibleBody.standings.map((row) => row.id)).toEqual([standingA]);
    const includeEligible = await api(
      `/api/v1/leagues/${league.id}/standings?includeIneligible=true`
    );
    expect(
      ((await includeEligible.json()) as { standings: StandingRow[] }).standings
    ).toHaveLength(2);
  });

  it("falls back to live team rows when no standing snapshot exists", async () => {
    const { club, owner } = await setupClub({ ownerName: "Live Sort Host" });
    const league = await createLeagueOk(owner.cookie, club.id, {
      name: "Live Standings",
    });
    const divisionId = await addDivision(league.id, "Open", 0);
    const winner = await addTeam(league.id, owner.id, "Winning Team", {
      divisionId,
      matchesLost: 1,
      matchesWon: 4,
      pointsDiff: 20,
      teamPoints: 70,
    });
    await addTeam(league.id, owner.id, "Second Team", {
      divisionId,
      matchesLost: 3,
      matchesWon: 1,
      pointsDiff: -5,
      teamPoints: 30,
    });

    const response = await api(`/api/v1/leagues/${league.id}/standings`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { standings: StandingRow[] };
    expect(body.standings).toHaveLength(2);
    expect(body.standings[0]).toMatchObject({
      avgPointDiff: 4,
      displayName: "Winning Team",
      divisionId,
      divisionName: "Open",
      eligible: true,
      matchesLost: 1,
      matchesWon: 4,
      pointsAgainst: 50,
      pointsFor: 70,
      rank: 1,
      subjectId: winner,
      subjectType: "team",
      winPct: 0.8,
    });
    expect(body.standings[1]).toMatchObject({
      avgPointDiff: -1.25,
      displayName: "Second Team",
      rank: 2,
      winPct: 0.25,
    });
  });

  it("enforces visibility and access on matchups and standings for private and hidden leagues", async () => {
    const owner = await signUp("Hidden View Owner");
    const editor = await signUp("Hidden View Editor");
    const outsider = await signUp("Hidden View Outsider");
    const club = await createClub(owner, { name: "Hidden View Club" });
    await addOrgMember(owner, club.slug, "editor", editor.username);

    const secret = await createLeagueOk(owner.cookie, club.id, {
      name: "Secret Standings",
      visibility: "private",
    });
    const code = secret.joinCode as string;
    const secretTeam = await addTeam(secret.id, owner.id, "Secret Team");
    await addStanding(secret.id, {
      rank: 1,
      subjectId: secretTeam,
      subjectType: "team",
    });

    const outsiderPaths = [
      `/api/v1/leagues/${secret.id}/matchups`,
      `/api/v1/leagues/${secret.id}/standings`,
      `/api/v1/leagues/${secret.id}/matchups?code=wrong`,
      `/api/v1/leagues/${secret.id}/standings?code=wrong`,
    ];
    const outsiderChecks = await Promise.all(
      outsiderPaths.map(async (path) => {
        const response = await api(path, { cookie: outsider.cookie });
        return { body: await response.json(), response };
      })
    );
    for (const { body, response } of outsiderChecks) {
      expect(response.status).toBe(404);
      expect(body).toMatchObject({ code: "LEAGUE_NOT_FOUND" });
    }
    const memberPaths = [
      `/api/v1/leagues/${secret.id}/matchups`,
      `/api/v1/leagues/${secret.id}/standings`,
    ];
    const memberChecks = await Promise.all(
      memberPaths.map(async (path) => ({
        editorResponse: await api(path, { cookie: editor.cookie }),
        outsiderByCode: await api(`${path}?code=${encodeURIComponent(code)}`, {
          cookie: outsider.cookie,
        }),
        ownerResponse: await api(path, { cookie: owner.cookie }),
      }))
    );
    for (const {
      editorResponse,
      outsiderByCode,
      ownerResponse,
    } of memberChecks) {
      expect(editorResponse.status).toBe(404);
      expect(ownerResponse.status).toBe(200);
      expect(outsiderByCode.status).toBe(200);
    }

    const hidden = await createLeagueOk(owner.cookie, club.id, {
      name: "Hidden Standings",
      visibility: "hidden",
    });
    const hiddenCode = hidden.joinCode as string;
    const hiddenPaths = [
      `/api/v1/leagues/${hidden.id}/matchups`,
      `/api/v1/leagues/${hidden.id}/standings`,
      `/api/v1/leagues/${hidden.id}/matchups?code=${encodeURIComponent(hiddenCode)}`,
      `/api/v1/leagues/${hidden.id}/standings?code=${encodeURIComponent(hiddenCode)}`,
    ];
    const hiddenChecks = await Promise.all(
      hiddenPaths.map(async (path) => ({
        anon: await api(path),
        ownerResponse: await api(path, { cookie: owner.cookie }),
        path,
      }))
    );
    for (const { anon, ownerResponse, path } of hiddenChecks) {
      expect(anon.status).toBe(404);
      // Managers can read standings on hidden leagues; matchups stay hidden.
      expect(ownerResponse.status).toBe(
        path.includes("/standings") ? 200 : 404
      );
    }

    const legacyId = await insertLegacyLeague(owner.id, {
      joinCode: "legacystand12",
    });
    const legacyPaths = [
      `/api/v1/leagues/${legacyId}/matchups`,
      `/api/v1/leagues/${legacyId}/standings`,
      `/api/v1/leagues/${legacyId}/standings?code=legacystand12`,
    ];
    const legacyChecks = await Promise.all(
      legacyPaths.map(async (path) => ({
        anon: await api(path),
        ownerResponse: await api(path, { cookie: owner.cookie }),
      }))
    );
    for (const { anon, ownerResponse } of legacyChecks) {
      expect(anon.status).toBe(404);
      expect(ownerResponse.status).toBe(404);
    }
  });

  it("never manages or mutates null-organization legacy leagues", async () => {
    const owner = await signUp("Legacy Lock Owner");
    const legacyId = await insertLegacyLeague(owner.id, {
      joinCode: "legacylock12",
    });

    const detail = await api(`/api/v1/leagues/${legacyId}`, {
      cookie: owner.cookie,
    });
    expect(detail.status).toBe(404);
    expect(await detail.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const patch = await patchLeague(legacyId, owner.cookie, {
      name: "Hijacked",
    });
    expect(patch.status).toBe(404);
    expect(await patch.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const cancel = await api(`/api/v1/leagues/${legacyId}/cancel`, {
      body: {},
      cookie: owner.cookie,
      method: "POST",
    });
    expect(cancel.status).toBe(404);
    expect(await cancel.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const schedule = await api(`/api/v1/leagues/${legacyId}/schedule`, {
      cookie: owner.cookie,
      method: "POST",
    });
    expect(schedule.status).toBe(404);
    expect(await schedule.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const join = await joinLeague("legacylock12", owner.cookie);
    expect(join.status).toBe(404);
    expect(await join.json()).toMatchObject({ code: "LEAGUE_NOT_FOUND" });

    const [row] = await testDb()
      .select({ name: leagueTable.name, status: leagueTable.status })
      .from(leagueTable)
      .where(eq(leagueTable.id, legacyId));
    expect(row).toEqual({
      name: "Legacy Personal League",
      status: "recruiting",
    });
  });
});

describe("host profile leagues", () => {
  it("lists public org leagues with next sessions and hides join codes from non-managers", async () => {
    const owner = await signUp("Host Leagues Owner");
    const admin = await signUp("Host Leagues Admin");
    const editor = await signUp("Host Leagues Editor");
    const player = await signUp("Host Leagues Player");
    const club = await createClub(owner, {
      city: "Austin",
      name: "Host Leagues Club",
      state: "TX",
    });
    await addOrgMember(owner, club.slug, "admin", admin.username);
    await addOrgMember(owner, club.slug, "editor", editor.username);

    const publicLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Public Social",
    });
    const activeLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Active League",
    });
    await setLeague(activeLeague.id, { status: "active" });
    const playoffsLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Playoffs League",
    });
    await setLeague(playoffsLeague.id, { status: "playoffs" });
    const privateLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Private League",
      visibility: "private",
    });
    const hiddenLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Hidden League",
      visibility: "hidden",
    });
    const cancelledLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Cancelled League",
    });
    await api(`/api/v1/leagues/${cancelledLeague.id}/cancel`, {
      body: {},
      cookie: owner.cookie,
      method: "POST",
    });
    const completedLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Host Completed League",
    });
    await setLeague(completedLeague.id, { status: "completed" });

    const otherOwner = await signUp("Host Other Owner");
    const otherClub = await createClub(otherOwner, { name: "Other Host Club" });
    const otherLeague = await createLeagueOk(otherOwner.cookie, otherClub.id, {
      name: "Other Host League",
    });

    const now = Date.now();
    const day = 86_400_000;
    const nextSession = await addSession(publicLeague.id, {
      scheduledAt: new Date(now + 2 * day),
      sessionNumber: 1,
      status: "check_in",
    });
    await addSession(publicLeague.id, {
      scheduledAt: new Date(now - day),
      sessionNumber: 0,
      status: "completed",
    });

    const anon = await hostSummary(club.slug);
    const publicIds = [
      publicLeague.id,
      activeLeague.id,
      playoffsLeague.id,
      otherLeague.id,
    ];
    const hostIds = [publicLeague.id, activeLeague.id, playoffsLeague.id];
    expect(anon.leagues.map((item) => item.id).toSorted()).toEqual(
      hostIds.toSorted()
    );
    expect(anon.leagues.map((item) => item.id)).not.toContain(privateLeague.id);
    expect(anon.leagues.map((item) => item.id)).not.toContain(hiddenLeague.id);
    expect(anon.leagues.map((item) => item.id)).not.toContain(
      cancelledLeague.id
    );
    expect(anon.leagues.map((item) => item.id)).not.toContain(
      completedLeague.id
    );
    expect(anon.leagues.every((item) => item.joinCode === null)).toBe(true);
    expect(
      anon.leagues.every((item) => item.organization?.id === club.id)
    ).toBe(true);
    const publicEntry = anon.leagues.find(
      (item) => item.id === publicLeague.id
    );
    expect(publicEntry?.nextSession).toEqual({
      id: nextSession,
      scheduledAt: new Date(now + 2 * day).toISOString(),
      sessionNumber: 1,
      status: "check_in",
    });
    expect(anon.leagues[0].id).toBe(publicLeague.id);
    expect(anon.organization).toMatchObject({
      city: "Austin",
      id: club.id,
      name: "Host Leagues Club",
      slug: club.slug,
      state: "TX",
    });
    expect(anon.isMember).toBe(false);
    expect(anon.userRole).toBeNull();
    expect(anon.members.map((member) => member.role).toSorted()).toEqual(
      ["admin", "editor", "owner"].toSorted()
    );
    expect(anon.events).toEqual([]);
    expect(anon.videos).toEqual([]);
    expect(anon.posts).toEqual([]);
    expect(publicIds).toContain(otherLeague.id);

    const serializedAnon = JSON.stringify(anon);
    for (const item of [publicLeague, activeLeague, playoffsLeague]) {
      expect(serializedAnon).not.toContain(item.joinCode as string);
    }

    const managerBodies = await Promise.all(
      (
        [
          [owner, "owner"],
          [admin, "admin"],
        ] as const
      ).map(async ([manager, role]) => ({
        body: await hostSummary(club.slug, manager.cookie),
        role,
      }))
    );
    for (const { body, role } of managerBodies) {
      expect(body.isMember).toBe(true);
      expect(body.userRole).toBe(role);
      expect(body.leagues.map((item) => item.id).toSorted()).toEqual(
        hostIds.toSorted()
      );
      for (const item of body.leagues) {
        const created = [publicLeague, activeLeague, playoffsLeague].find(
          (entry) => entry.id === item.id
        );
        expect(item.joinCode).toBe(created?.joinCode);
      }
    }

    const editorBody = await hostSummary(club.slug, editor.cookie);
    expect(editorBody.isMember).toBe(true);
    expect(editorBody.userRole).toBe("editor");
    expect(editorBody.leagues.every((item) => item.joinCode === null)).toBe(
      true
    );

    const playerBody = await hostSummary(club.slug, player.cookie);
    expect(playerBody.isMember).toBe(false);
    expect(playerBody.userRole).toBeNull();
    expect(playerBody.leagues.every((item) => item.joinCode === null)).toBe(
      true
    );

    const missing = await api("/api/v1/hosts/no-such-host");
    expect(missing.status).toBe(404);
  });
});

const modeView = (league: LeagueSummary) =>
  league as LeagueSummary & {
    matchWindowDays: number;
    operationMode: string;
    startTrigger: string | null;
  };

describe("autonomous league routes", () => {
  it("creates autonomous leagues with preset defaults and validates mode rules", async () => {
    const { club, owner } = await setupClub({ ownerName: "Autonomous Host" });

    const created = await createLeagueRequest(owner.cookie, {
      casterMode: "required",
      containerType: "league",
      locationLabel: "Kanis Park",
      matchWindowDays: 10,
      name: "Auto Flex",
      operationMode: "autonomous",
      organizationId: club.id,
      roundsPerNight: 3,
      timeZone: "America/Chicago",
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as CreatedLeagueResponse;
    const createdLeague = modeView(createdBody.league);
    expect(createdLeague).toMatchObject({
      checkInMode: false,
      matchWindowDays: 10,
      operationMode: "autonomous",
      roundsPerNight: 3,
      sessionFormat: "social_rotate",
      startTrigger: "on_full",
      timeZone: "America/Chicago",
    });
    const [row] = await testDb()
      .select()
      .from(leagueTable)
      .where(eq(leagueTable.id, createdLeague.id));
    expect(row).toMatchObject({
      casterMode: "optional",
      checkInMode: false,
      isVideoLeague: true,
      matchWindowDays: 10,
      operationMode: "autonomous",
      roundsPerNight: 3,
      startTrigger: "on_full",
    });

    const defaultWindow = await createLeagueOk(owner.cookie, club.id, {
      casterMode: "none",
      name: "Auto Default Window",
      operationMode: "autonomous",
    });
    expect(modeView(defaultWindow).matchWindowDays).toBe(7);
    const [defaultRow] = await testDb()
      .select()
      .from(leagueTable)
      .where(eq(leagueTable.id, defaultWindow.id));
    expect(defaultRow).toMatchObject({
      casterMode: "none",
      matchWindowDays: 7,
      operationMode: "autonomous",
      roundsPerNight: 2,
    });

    const ladder = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      containerType: "ladder",
      name: "Auto Ladder",
      operationMode: "autonomous",
      organizationId: club.id,
      sessionFormat: undefined,
    });
    expect(ladder.status).toBe(201);
    const ladderLeague = modeView(
      ((await ladder.json()) as CreatedLeagueResponse).league
    );
    expect(ladderLeague.sessionFormat).toBe("up_down_ladder");

    const singlesLadder = await createLeagueOk(owner.cookie, club.id, {
      containerType: "ladder",
      matchupType: "singles",
      name: "Auto Singles Ladder",
      operationMode: "autonomous",
      sessionFormat: undefined,
    });
    const [singlesLadderRow] = await testDb()
      .select()
      .from(leagueTable)
      .where(eq(leagueTable.id, singlesLadder.id));
    expect(singlesLadderRow).toMatchObject({
      bestOf: 3,
      roundsPerNight: 1,
      sessionFormat: "up_down_ladder",
    });

    const teamLeague = await createLeagueRequest(owner.cookie, {
      containerType: "league",
      locationLabel: "Kanis Park",
      matchupType: "team",
      name: "Auto Team Pool",
      operationMode: "autonomous",
      organizationId: club.id,
      sessionFormat: undefined,
    });
    expect(teamLeague.status).toBe(201);
    const [teamLeagueRow] = await testDb()
      .select()
      .from(leagueTable)
      .where(
        eq(
          leagueTable.id,
          ((await teamLeague.json()) as CreatedLeagueResponse).league.id
        )
      );
    expect(teamLeagueRow).toMatchObject({
      matchupType: "team",
      sessionFormat: "pool_play",
    });

    const staffedManual = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      name: "Staffed Manual",
      operationMode: "staffed",
      organizationId: club.id,
      startTrigger: "manual",
    });
    expect(staffedManual.status).toBe(422);
    expect(await staffedManual.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { startTrigger: "manual" },
    });

    const scheduledMissingStart = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      name: "Missing Start",
      operationMode: "autonomous",
      organizationId: club.id,
      startTrigger: "scheduled",
    });
    expect(scheduledMissingStart.status).toBe(422);
    expect(await scheduledMissingStart.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { seasonStartAt: null },
    });

    const scheduled = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      name: "Scheduled Flex",
      operationMode: "autonomous",
      organizationId: club.id,
      seasonStartAt: new Date(Date.now() + 86_400_000).toISOString(),
      startTrigger: "scheduled",
    });
    expect(scheduled.status).toBe(201);
    expect(
      modeView(((await scheduled.json()) as CreatedLeagueResponse).league)
    ).toMatchObject({ operationMode: "autonomous", startTrigger: "scheduled" });

    const manual = await createLeagueRequest(owner.cookie, {
      ...baseLeague,
      name: "Manual Flex",
      operationMode: "autonomous",
      organizationId: club.id,
      startTrigger: "manual",
    });
    expect(manual.status).toBe(422);
    expect(await manual.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { startTrigger: "manual" },
      message: "Autonomous leagues can't use manual starts",
    });

    for (const matchWindowDays of [2, 15]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each invalid window is a separate request
      const badWindow = await createLeagueRequest(owner.cookie, {
        ...baseLeague,
        matchWindowDays,
        name: "Bad Window",
        operationMode: "autonomous",
        organizationId: club.id,
      });
      expect(badWindow.status).toBe(400);
    }
  });

  it("locks operationMode after recruiting and applies autonomous constraints on PATCH", async () => {
    const { club, owner } = await setupClub({ ownerName: "Mode Host" });
    const recruitLeague = await createLeagueOk(owner.cookie, club.id, {
      name: "Recruiting Switch",
    });

    // While recruiting, switching into autonomous applies the preset fields.
    const switched = await patchLeague(recruitLeague.id, owner.cookie, {
      casterMode: "required",
      matchWindowDays: 9,
      operationMode: "autonomous",
    });
    expect(switched.status).toBe(200);
    const switchedBody = (await switched.json()) as CreatedLeagueResponse;
    expect(modeView(switchedBody.league)).toMatchObject({
      checkInMode: false,
      matchWindowDays: 9,
      operationMode: "autonomous",
    });
    const [switchedRow] = await testDb()
      .select()
      .from(leagueTable)
      .where(eq(leagueTable.id, recruitLeague.id));
    expect(switchedRow).toMatchObject({
      casterMode: "optional",
      checkInMode: false,
      isVideoLeague: true,
      matchWindowDays: 9,
      operationMode: "autonomous",
    });

    const backToStaffed = await patchLeague(recruitLeague.id, owner.cookie, {
      operationMode: "staffed",
    });
    expect(backToStaffed.status).toBe(200);
    const [staffedRow] = await testDb()
      .select()
      .from(leagueTable)
      .where(eq(leagueTable.id, recruitLeague.id));
    expect(staffedRow).toMatchObject({
      checkInMode: true,
      operationMode: "staffed",
    });
    const switchedAgain = await patchLeague(recruitLeague.id, owner.cookie, {
      operationMode: "autonomous",
    });
    expect(switchedAgain.status).toBe(200);

    const manualPatch = await patchLeague(recruitLeague.id, owner.cookie, {
      startTrigger: "manual",
    });
    expect(manualPatch.status).toBe(422);

    const staffedPatch = await createLeagueOk(owner.cookie, club.id, {
      name: "Staffed Trigger",
    });
    const staffedScheduled = await patchLeague(staffedPatch.id, owner.cookie, {
      startTrigger: "scheduled",
    });
    expect(staffedScheduled.status).toBe(422);

    await testDb()
      .update(leagueTable)
      .set({ status: "active" })
      .where(eq(leagueTable.id, recruitLeague.id));

    const locked = await patchLeague(recruitLeague.id, owner.cookie, {
      operationMode: "staffed",
    });
    expect(locked.status).toBe(409);
    expect(await locked.json()).toMatchObject({ code: "MODE_LOCKED" });

    // Re-sending the same mode after recruiting is still allowed.
    const sameMode = await patchLeague(recruitLeague.id, owner.cookie, {
      matchWindowDays: 11,
      operationMode: "autonomous",
    });
    expect(sameMode.status).toBe(200);
    expect(
      modeView(((await sameMode.json()) as CreatedLeagueResponse).league)
        .matchWindowDays
    ).toBe(11);
  });

  it("exposes organization.isOfficial on public list and detail responses", async () => {
    const { club, owner } = await setupClub({
      name: "Official Club",
      ownerName: "Official Host",
    });
    const created = await createLeagueOk(owner.cookie, club.id, {
      name: "Official Flex",
      operationMode: "autonomous",
      visibility: "public",
    });
    await testDb()
      .update(organization)
      .set({ isOfficial: true })
      .where(eq(organization.id, club.id));

    const listResponse = await api(`/api/v1/leagues?organizationId=${club.id}`);
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      leagues: { organization: { isOfficial: boolean } | null }[];
    };
    expect(listBody.leagues).toHaveLength(1);
    expect(
      listBody.leagues.every((item) => item.organization?.isOfficial === true)
    ).toBe(true);

    const detailResponse = await api(`/api/v1/leagues/public/${created.id}`);
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.json()) as PublicLeagueResponse;
    expect(detailBody.organization).toMatchObject({
      id: club.id,
      isOfficial: true,
    });
  });
});
