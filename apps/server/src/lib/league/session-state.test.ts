import { describe, expect, it } from "vitest";

import {
  HISTORY_CAP,
  byeCounts,
  generateSessionTimestamps,
  mergePlanState,
  nextSessionNumber,
  rewindPlanState,
} from "./session-state";
import type { SessionPlanState } from "./types";

const empty: SessionPlanState = {
  matchupType: "doubles",
  preset: "social_rotate",
  seedOrder: [],
  seedSource: "rating",
  version: 1,
};

describe("mergePlanState", () => {
  it("adds history, counters, and byes without mutating", () => {
    const next = mergePlanState(empty, {
      byes: [{ userId: "e" }],
      opponentPairs: ["a|c"],
      partnerPairs: ["a|b", "a|b"],
      playedIds: ["a", "b", "a"],
      roundNumber: 1,
    });
    expect(next.partnerHistory).toEqual(["a|b"]);
    expect(next.opponentHistory).toEqual(["a|c"]);
    expect(next.roundCounters).toEqual({ a: 1, b: 1 });
    expect(next.byesByRound).toEqual({ 1: ["e"] });
    expect(empty.partnerHistory).toBeUndefined();
  });

  it("records team byes by team id", () => {
    const next = mergePlanState(empty, {
      byes: [
        { teamId: "t1", userId: "a" },
        { teamId: "t1", userId: "b" },
      ],
      roundNumber: 2,
    });
    expect(next.byesByRound?.[2]).toEqual(["t1"]);
  });

  it("caps history and keeps the newest entries", () => {
    const pairs = Array.from({ length: HISTORY_CAP + 50 }, (_, i) => `p${i}`);
    const next = mergePlanState(empty, { partnerPairs: pairs, roundNumber: 1 });
    expect(next.partnerHistory).toHaveLength(HISTORY_CAP);
    expect(next.partnerHistory?.at(-1)).toBe(`p${HISTORY_CAP + 49}`);
    expect(next.partnerHistory?.[0]).toBe("p50");
  });

  it("replaces a regenerated round instead of double-counting it", () => {
    const update = { playedIds: ["a", "b"], roundNumber: 1 };
    const once = mergePlanState(empty, update);
    const twice = mergePlanState(once, update);
    expect(twice.roundCounters).toEqual({ a: 1, b: 1 });
    const swapped = mergePlanState(twice, { playedIds: ["a"], roundNumber: 1 });
    expect(swapped.roundCounters).toEqual({ a: 1 });
  });

  it("rewinds byes and counters from a round onward", () => {
    let state = mergePlanState(empty, {
      byes: [{ userId: "c" }],
      partnerPairs: ["a|b"],
      playedIds: ["a", "b"],
      roundNumber: 1,
    });
    state = mergePlanState(state, {
      byes: [{ userId: "a" }],
      playedIds: ["b", "c"],
      roundNumber: 2,
    });
    const rewound = rewindPlanState(state, 2);
    expect(rewound.roundCounters).toEqual({ a: 1, b: 1 });
    expect(rewound.byesByRound).toEqual({ 1: ["c"] });
    expect(rewound.partnerHistory).toEqual(["a|b"]);
  });

  it("counts byes across rounds", () => {
    const counts = byeCounts({
      ...empty,
      byesByRound: { 1: ["a"], 2: ["a", "b"] },
    });
    expect(counts.get("a")).toBe(2);
    expect(counts.get("b")).toBe(1);
    expect(byeCounts(null).size).toBe(0);
  });
});

describe("generateSessionTimestamps", () => {
  // A Tuesday.
  const start = new Date("2026-03-03T23:30:00.000Z");

  it("repeats weekly", () => {
    const dates = generateSessionTimestamps({ count: 3, startAt: start });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-03-03T23:30:00.000Z",
      "2026-03-10T23:30:00.000Z",
      "2026-03-17T23:30:00.000Z",
    ]);
  });

  it("moves to the chosen weekday and time", () => {
    const dates = generateSessionTimestamps({
      count: 2,
      dayOfWeek: 4,
      startAt: start,
      startTime: "18:00",
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-03-05T18:00:00.000Z",
      "2026-03-12T18:00:00.000Z",
    ]);
  });

  it("ignores an invalid start time", () => {
    const [date] = generateSessionTimestamps({
      count: 1,
      startAt: start,
      startTime: "24:00",
    });
    expect(date?.toISOString()).toBe(start.toISOString());
  });

  it("skips dates without shortening the season", () => {
    const dates = generateSessionTimestamps({
      count: 3,
      skipDates: ["2026-03-10"],
      startAt: start,
    });
    expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual([
      "2026-03-03",
      "2026-03-17",
      "2026-03-24",
    ]);
  });

  it("returns nothing for zero sessions", () => {
    expect(generateSessionTimestamps({ count: 0, startAt: start })).toEqual([]);
  });

  it("keeps local wall-clock time across spring forward in America/Chicago", () => {
    // 2026-03-03 18:30 CST = 2026-03-04T00:30Z; after Mar 8 DST it stays
    // 18:30 local, which is 23:30Z.
    const dates = generateSessionTimestamps({
      count: 3,
      startAt: new Date("2026-03-04T00:30:00.000Z"),
      timeZone: "America/Chicago",
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-03-04T00:30:00.000Z",
      "2026-03-10T23:30:00.000Z",
      "2026-03-17T23:30:00.000Z",
    ]);
  });

  it("keeps local wall-clock time across fall back in America/Chicago", () => {
    // 2026-10-27 18:30 CDT = 23:30Z; after Nov 1 DST ends and it becomes
    // 18:30 CST = next-day 00:30Z.
    const dates = generateSessionTimestamps({
      count: 3,
      startAt: new Date("2026-10-27T23:30:00.000Z"),
      timeZone: "America/Chicago",
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-10-27T23:30:00.000Z",
      "2026-11-04T00:30:00.000Z",
      "2026-11-11T00:30:00.000Z",
    ]);
  });

  it("moves to the chosen local weekday and time across DST", () => {
    // Start is Tuesday 2026-03-03 in Chicago; target Sunday 10:00 local.
    const dates = generateSessionTimestamps({
      count: 3,
      dayOfWeek: 0,
      startAt: new Date("2026-03-03T18:30:00.000Z"),
      startTime: "10:00",
      timeZone: "America/Chicago",
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      // Mar 8 is the spring-forward day, so 10:00 CDT = 15:00Z.
      "2026-03-08T15:00:00.000Z",
      "2026-03-15T15:00:00.000Z",
      "2026-03-22T15:00:00.000Z",
    ]);
  });

  it("shifts a spring-forward gap start time to the next valid local time", () => {
    const [date] = generateSessionTimestamps({
      count: 1,
      dayOfWeek: 0,
      startAt: new Date("2026-03-03T18:30:00.000Z"),
      startTime: "02:30",
      timeZone: "America/Chicago",
    });
    expect(date?.toISOString()).toBe("2026-03-08T08:30:00.000Z");
  });

  it("matches skip dates against the league's local calendar", () => {
    const dates = generateSessionTimestamps({
      count: 3,
      skipDates: ["2026-03-10"],
      startAt: new Date("2026-03-04T00:30:00.000Z"),
      timeZone: "America/Chicago",
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-03-04T00:30:00.000Z",
      "2026-03-17T23:30:00.000Z",
      "2026-03-24T23:30:00.000Z",
    ]);
  });

  it("treats null or undefined timeZone as UTC", () => {
    const dates = generateSessionTimestamps({
      count: 2,
      startAt: start,
      timeZone: null,
    });
    expect(dates.map((d) => d.toISOString())).toEqual([
      "2026-03-03T23:30:00.000Z",
      "2026-03-10T23:30:00.000Z",
    ]);
  });
});

describe("nextSessionNumber", () => {
  it("is one past the highest", () => {
    expect(nextSessionNumber([])).toBe(1);
    expect(
      nextSessionNumber([{ sessionNumber: 2 }, { sessionNumber: 5 }])
    ).toBe(6);
  });
});
