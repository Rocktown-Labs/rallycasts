import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  league,
  leagueRosterMember,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { createId } from "../ids";
import { loadLeagueSideLabels, resolveSideLabel, sideLabel } from "./labels";

const db = () => createDb(env.DB);

const seedUser = async (id: string) => {
  await db()
    .insert(user)
    .values({ email: `${id}@example.com`, id, name: id });
};

describe("loadLeagueSideLabels", () => {
  it("prefers captains, then STARTER over SUB, then earliest active member", async () => {
    const leagueId = createId();
    await db().insert(league).values({
      containerType: "league",
      format: "doubles_fixed",
      id: leagueId,
      locationLabel: "Kanis Park",
      matchupType: "doubles",
      maxUnits: 4,
      name: "Labels League",
      operationMode: "autonomous",
      roundsPerNight: 1,
      seasonWeeks: 2,
      sessionFormat: "social_rotate",
      status: "active",
      timeZone: "America/Chicago",
    });
    const [
      captainA,
      captainB,
      precedence,
      earlyTie,
      lateTie,
      inactiveHis,
      inactiveOther,
      teamless,
    ] = [
      createId(),
      createId(),
      createId(),
      createId(),
      createId(),
      createId(),
      createId(),
      createId(),
    ];
    await Promise.all(
      [
        captainA,
        captainB,
        precedence,
        earlyTie,
        lateTie,
        inactiveHis,
        inactiveOther,
        teamless,
      ].map((id) => seedUser(id))
    );
    const teamA = createId();
    const teamB = createId();
    await db()
      .insert(leagueTeam)
      .values([
        {
          captainUserId: captainA,
          id: teamA,
          leagueId,
          name: "Team Alpha",
        },
        {
          captainUserId: captainB,
          id: teamB,
          leagueId,
          name: "Team Bravo",
        },
      ]);
    const roster = (
      userId: string,
      teamId: string | null,
      overrides: Partial<typeof leagueRosterMember.$inferInsert> = {}
    ) => ({
      displayName: userId,
      id: createId(),
      leagueId,
      paymentStatus: "free" as const,
      teamId,
      userId,
      ...overrides,
    });
    await db()
      .insert(leagueRosterMember)
      .values([
        // Captain also on another team's roster: captain mapping wins.
        roster(captainA, teamB),
        // Earlier SUB row on Alpha, later STARTER row on Bravo: STARTER wins.
        roster(precedence, teamA, {
          createdAt: new Date(1000),
          squadLine: "SUB",
        }),
        roster(precedence, teamB, {
          createdAt: new Date(2000),
          squadLine: "STARTER",
        }),
        // Both STARTER: earliest joiner wins.
        roster(earlyTie, teamA, { createdAt: new Date(1000) }),
        roster(lateTie, teamB, { createdAt: new Date(2000) }),
        // Inactive row ignored; teamless active row has no label.
        roster(inactiveHis, teamA, {
          active: false,
          createdAt: new Date(500),
        }),
        roster(teamless, null, { createdAt: new Date(500) }),
        // Inactive member on a team only: ignored.
        roster(inactiveOther, teamB, {
          active: false,
          createdAt: new Date(500),
        }),
      ]);

    const { teamNameById, teamNameByUser } = await loadLeagueSideLabels(
      db(),
      leagueId
    );
    expect(teamNameById.get(teamA)).toBe("Team Alpha");
    expect(teamNameById.get(teamB)).toBe("Team Bravo");
    expect(teamNameByUser.get(captainA)).toBe("Team Alpha");
    expect(teamNameByUser.get(captainB)).toBe("Team Bravo");
    expect(teamNameByUser.get(precedence)).toBe("Team Bravo");
    expect(teamNameByUser.get(earlyTie)).toBe("Team Alpha");
    expect(teamNameByUser.get(lateTie)).toBe("Team Bravo");
    expect(teamNameByUser.has(inactiveHis)).toBe(false);
    expect(teamNameByUser.has(inactiveOther)).toBe(false);
    expect(teamNameByUser.has(teamless)).toBe(false);
  });
});

describe("sideLabel", () => {
  const alex = { displayName: "Alex", userId: "u1" };
  const sam = { displayName: "Sam", userId: "u2" };

  it("joins doubles names", () => {
    expect(sideLabel([alex, sam], "doubles")).toBe("Alex / Sam");
  });

  it("uses the one name for singles", () => {
    expect(sideLabel([alex], "singles")).toBe("Alex");
  });

  it("prefers the team name", () => {
    expect(sideLabel([alex, sam], "doubles", "Dinkers")).toBe("Dinkers");
    expect(sideLabel([{ ...alex, teamName: "Smash" }, sam], "team")).toBe(
      "Smash"
    );
  });
});

describe("resolveSideLabel", () => {
  it("uses the stored label first", () => {
    expect(
      resolveSideLabel({ explicitLabel: "Seed 1", teamId: "t1", userId: "u1" })
    ).toBe("Seed 1");
  });

  it("falls back to the team by id, then by user", () => {
    const teamNameById = new Map([["t1", "Dinkers"]]);
    const teamNameByUser = new Map([["u2", "Smash"]]);
    expect(resolveSideLabel({ teamId: "t1", teamNameById, userId: "u1" })).toBe(
      "Dinkers"
    );
    expect(resolveSideLabel({ teamNameByUser, userId: "u2" })).toBe("Smash");
  });

  it("falls back to the user's names in order", () => {
    expect(
      resolveSideLabel({
        userId: "u1",
        userSummary: { displayName: null, name: "Alex R", username: "alex" },
      })
    ).toBe("Alex R");
    expect(
      resolveSideLabel({ userId: "u1", userSummary: { username: "alex" } })
    ).toBe("alex");
  });

  it("returns null for an empty slot", () => {
    expect(resolveSideLabel({ userId: null })).toBeNull();
    expect(resolveSideLabel({ userId: "u1" })).toBeNull();
  });
});
