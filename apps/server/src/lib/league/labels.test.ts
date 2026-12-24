import { describe, expect, it } from "vitest";

import { resolveSideLabel, sideLabel } from "./labels";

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
