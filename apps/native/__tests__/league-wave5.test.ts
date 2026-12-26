// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  type Wave5MatchupFields,
  buildCheckoutReturnTo,
  buildMatchDetailPath,
  isStaffedLeague,
  paymentStatusLabel,
  selectSessionMatchups,
  showPayAndJoin,
} from "../lib/league-wave5";

describe("buildMatchDetailPath", () => {
  it("keeps the invite code on the match link", () => {
    expect(buildMatchDetailPath("lg1", "m9", "AB 12/x")).toBe(
      "/leagues/lg1/matches/m9?code=AB%2012%2Fx"
    );
  });

  it("never appends a code when the join code is missing", () => {
    expect(buildMatchDetailPath("lg1", "m9", null)).toBe(
      "/leagues/lg1/matches/m9"
    );
    expect(buildMatchDetailPath("lg1", "m9")).toBe("/leagues/lg1/matches/m9");
  });
});

describe("buildCheckoutReturnTo", () => {
  it("returns to the league with the invite code preserved", () => {
    expect(buildCheckoutReturnTo("lg1", "CODE1")).toBe(
      "rallycaststv://leagues/lg1?code=CODE1"
    );
  });

  it("returns to the plain league route when there is no code", () => {
    expect(buildCheckoutReturnTo("lg1", null)).toBe("rallycaststv://leagues/lg1");
  });
});

describe("payment state", () => {
  it("labels paid and free spots and hides Pay & Join once paid", () => {
    expect(paymentStatusLabel("paid")).toBe("Paid");
    expect(paymentStatusLabel("free")).toBe("Free");
    expect(paymentStatusLabel(null)).toBeNull();
    expect(showPayAndJoin("paid", 2500)).toBe(false);
    expect(showPayAndJoin("free", 2500)).toBe(false);
    expect(showPayAndJoin("pending", 2500)).toBe(true);
    expect(showPayAndJoin(null, 0)).toBe(false);
  });
});

describe("staffed Game Day", () => {
  it("flags only staffed leagues", () => {
    expect(isStaffedLeague("staffed")).toBe(true);
    expect(isStaffedLeague("autonomous")).toBe(false);
    expect(isStaffedLeague(undefined)).toBe(false);
  });
});

describe("selectSessionMatchups", () => {
  it("does not pull games from another session in the same week", () => {
    const matchups: Array<{ id: string } & Wave5MatchupFields> = [
      { id: "a", joinCode: null, sessionId: "s1" },
      { id: "b", joinCode: null, sessionId: "s2" },
      { id: "c", joinCode: null, sessionId: null },
    ];
    expect(selectSessionMatchups(matchups, "s1").map((m) => m.id)).toEqual([
      "a",
    ]);
  });
});
