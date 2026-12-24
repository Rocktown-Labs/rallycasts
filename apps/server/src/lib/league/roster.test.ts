import { describe, expect, it } from "vitest";

import {
  chooseSubForStarter,
  findMultiTeamPlayers,
  groupRosterByTeam,
  pairKey,
  resolveTeamSide,
  validateDoublesTeam,
} from "./roster";
import type { TeamRosterMember } from "./roster";

const member = (
  userId: string,
  overrides: Partial<TeamRosterMember> = {}
): TeamRosterMember => ({
  active: true,
  displayName: userId.toUpperCase(),
  squadLine: "STARTER",
  teamId: "t1",
  userId,
  ...overrides,
});

describe("pairKey", () => {
  it("ignores order", () => {
    expect(pairKey("b", "a")).toBe("a|b");
    expect(pairKey("a", "b")).toBe("a|b");
  });
});

describe("groupRosterByTeam", () => {
  it("groups active members into starters and subs", () => {
    const groups = groupRosterByTeam([
      member("a"),
      member("b", { squadLine: "A_TEAM" }),
      member("c", { squadLine: "SUB" }),
      member("d", { teamId: "t2" }),
      member("e", { teamId: null }),
      member("f", { active: false }),
    ]);
    expect([...groups.keys()]).toEqual(["t1", "t2"]);
    expect(groups.get("t1")?.starters.map((m) => m.userId)).toEqual(["a", "b"]);
    expect(groups.get("t1")?.subs.map((m) => m.userId)).toEqual(["c"]);
  });
});

describe("chooseSubForStarter", () => {
  const subs = [
    member("s1", { squadLine: "SUB" }),
    member("s2", { squadLine: "SUB", subForUserId: "b" }),
  ];

  it("prefers the sub assigned to the missing starter", () => {
    expect(
      chooseSubForStarter({
        available: () => true,
        missingStarterId: "b",
        subs,
      })?.userId
    ).toBe("s2");
  });

  it("falls back to any available sub", () => {
    expect(
      chooseSubForStarter({
        available: (id) => id !== "s2",
        missingStarterId: "b",
        subs,
      })?.userId
    ).toBe("s1");
  });

  it("returns null when nobody can cover", () => {
    expect(
      chooseSubForStarter({
        available: () => false,
        missingStarterId: "b",
        subs,
      })
    ).toBeNull();
  });
});

describe("resolveTeamSide", () => {
  const starters = [member("a"), member("b")];
  const subs = [member("s1", { squadLine: "SUB", subForUserId: "b" })];

  it("fields the starters when both are here", () => {
    const result = resolveTeamSide({
      available: () => true,
      requiredPlayers: 2,
      starters,
      subs,
      teamId: "t1",
      teamName: "Dinkers",
    });
    expect(result.ok && result.value.map((slot) => slot.userId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("fills a missing starter with their sub", () => {
    const result = resolveTeamSide({
      available: (id) => id !== "b",
      requiredPlayers: 2,
      starters,
      subs,
      teamId: "t1",
      teamName: "Dinkers",
    });
    expect(result.ok && result.value[1]).toEqual({
      displayName: "S1",
      isSub: true,
      subForUserId: "b",
      teamId: "t1",
      teamName: "Dinkers",
      userId: "s1",
    });
  });

  it("fails when the team can't field enough players", () => {
    const result = resolveTeamSide({
      available: (id) => id === "a",
      requiredPlayers: 2,
      starters,
      subs: [],
      teamId: "t1",
      teamName: "Dinkers",
    });
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_PLAYERS");
  });

  it("does not mutate its input", () => {
    const input = [member("a"), member("b")];
    const snapshot = structuredClone(input);
    resolveTeamSide({
      available: (id) => id !== "a",
      requiredPlayers: 2,
      starters: input,
      subs,
      teamId: "t1",
      teamName: "Dinkers",
    });
    expect(input).toEqual(snapshot);
  });
});

describe("validateDoublesTeam", () => {
  it("accepts two starters and a sub", () => {
    expect(
      validateDoublesTeam({
        starters: [member("a"), member("b")],
        subs: [member("c", { squadLine: "SUB" })],
      }).ok
    ).toBe(true);
  });

  it("rejects a third starter", () => {
    const result = validateDoublesTeam({
      starters: [member("a"), member("b"), member("c")],
      subs: [],
    });
    expect(!result.ok && result.code).toBe("TEAM_FULL");
  });

  it("rejects a player listed twice", () => {
    const result = validateDoublesTeam({
      starters: [member("a")],
      subs: [member("a", { squadLine: "SUB" })],
    });
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });
});

describe("findMultiTeamPlayers", () => {
  it("rejects a player on two teams", () => {
    const result = findMultiTeamPlayers([
      member("a"),
      member("a", { teamId: "t2" }),
    ]);
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("ignores inactive rows", () => {
    expect(
      findMultiTeamPlayers([
        member("a"),
        member("a", { active: false, teamId: "t2" }),
      ]).ok
    ).toBe(true);
  });
});
