import { describe, expect, it } from "vitest";

import {
  CHECK_IN_TOKEN_TTL_MS,
  applyBackIn,
  applyPlayNow,
  applySitOut,
  buildCheckInRecord,
  checkInTokenWindow,
  generateCheckInToken,
  isAvailableForRound,
  isCheckInTokenValid,
  selectEligibleParticipants,
  sortParticipants,
  summarizeCheckIn,
} from "./check-in";
import type { CheckInRecord, EligibleRosterMember } from "./check-in";

const NOW = new Date("2026-06-01T18:00:00.000Z");

const record = (
  userId: string,
  overrides: Partial<CheckInRecord> = {}
): CheckInRecord => ({
  availableFromRound: 0,
  checkedInAt: NOW,
  checkedInByUserId: null,
  late: false,
  method: "qr",
  status: "checked_in",
  userId,
  ...overrides,
});

const rosterMember = (
  userId: string,
  overrides: Partial<EligibleRosterMember> = {}
): EligibleRosterMember => ({
  active: true,
  displayName: userId.toUpperCase(),
  userId,
  ...overrides,
});

const allOnes = () => new Uint8Array(24).fill(255);

describe("check-in tokens", () => {
  it("generates 32 URL-safe characters", () => {
    const token = generateCheckInToken();
    expect(token).toMatch(/^[\w-]{32}$/u);
    expect(generateCheckInToken()).not.toBe(token);
  });

  it("is deterministic for injected bytes", () => {
    expect(generateCheckInToken(allOnes)).toBe("_".repeat(32));
  });

  it("opens before the session and expires 24h after the start", () => {
    const window = checkInTokenWindow({
      checkInWindowMinutes: 30,
      scheduledAt: NOW,
    });
    expect(window.opensAt.toISOString()).toBe("2026-06-01T17:30:00.000Z");
    expect(window.expiresAt.getTime()).toBe(
      NOW.getTime() + CHECK_IN_TOKEN_TTL_MS
    );
  });

  it("expires when the session ends, but never before the start", () => {
    const ended = new Date(NOW.getTime() + 3_600_000);
    expect(
      checkInTokenWindow({
        checkInWindowMinutes: 30,
        endedAt: ended,
        scheduledAt: NOW,
      }).expiresAt
    ).toEqual(ended);
    expect(
      checkInTokenWindow({
        checkInWindowMinutes: 30,
        endedAt: new Date(NOW.getTime() - 1000),
        scheduledAt: NOW,
      }).expiresAt
    ).toEqual(NOW);
  });

  it("accepts a token inside the window", () => {
    expect(
      isCheckInTokenValid({
        expiresAt: new Date(NOW.getTime() + 1),
        now: NOW,
        opensAt: NOW,
        token: "abc",
      }).ok
    ).toBe(true);
  });

  it("rejects a revoked, expired, or not-yet-open token", () => {
    const revoked = isCheckInTokenValid({
      expiresAt: null,
      now: NOW,
      token: "abc",
    });
    expect(!revoked.ok && revoked.code).toBe("CHECK_IN_TOKEN_INVALID");

    const expired = isCheckInTokenValid({
      expiresAt: NOW,
      now: NOW,
      token: "abc",
    });
    expect(!expired.ok && expired.code).toBe("CHECK_IN_TOKEN_EXPIRED");

    const early = isCheckInTokenValid({
      expiresAt: new Date(NOW.getTime() + 10_000),
      now: NOW,
      opensAt: new Date(NOW.getTime() + 1000),
      token: "abc",
    });
    expect(!early.ok && early.code).toBe("CHECK_IN_TOKEN_INVALID");
    expect(!early.ok && early.details?.reason).toBe("NOT_OPEN");
  });
});

describe("buildCheckInRecord", () => {
  const base = {
    checkedInByUserId: null,
    method: "qr" as const,
    now: NOW,
    userId: "u1",
  };

  it("is available right away before round 1", () => {
    const result = buildCheckInRecord({
      ...base,
      session: { currentRound: 0, status: "check_in" },
    });
    expect(result.ok && result.value).toMatchObject({
      availableFromRound: 0,
      late: false,
      status: "checked_in",
    });
  });

  it("marks a late arrival for the next round", () => {
    const result = buildCheckInRecord({
      ...base,
      session: { currentRound: 2, status: "active" },
    });
    expect(result.ok && result.value).toMatchObject({
      availableFromRound: 3,
      late: true,
    });
  });

  it("returns the existing record on a repeat scan", () => {
    const existing = record("u1", { availableFromRound: 3, late: true });
    const result = buildCheckInRecord({
      ...base,
      existing,
      session: { currentRound: 4, status: "active" },
    });
    expect(result.ok && result.value).toBe(existing);
  });

  it("gives a withdrawn player a fresh record", () => {
    const result = buildCheckInRecord({
      ...base,
      existing: record("u1", { status: "withdrawn" }),
      session: { currentRound: 0, status: "scheduled" },
    });
    expect(result.ok && result.value.status).toBe("checked_in");
  });

  it("is closed for completed or cancelled sessions", () => {
    for (const status of ["completed", "cancelled"] as const) {
      const result = buildCheckInRecord({
        ...base,
        session: { currentRound: 3, status },
      });
      expect(!result.ok && result.code).toBe("SESSION_NOT_ACTIVE");
    }
  });
});

describe("organizer overrides", () => {
  it("play now makes a late player available this round", () => {
    const late = record("u1", { availableFromRound: 3, late: true });
    expect(isAvailableForRound(late, 2)).toBe(false);
    const now = applyPlayNow(late, 2);
    expect(isAvailableForRound(now, 2)).toBe(true);
    expect(now.late).toBe(true);
  });

  it("sit out and back in toggle availability", () => {
    const sitting = applySitOut(record("u1"));
    expect(isAvailableForRound(sitting, 1)).toBe(false);
    expect(isAvailableForRound(applyBackIn(sitting), 1)).toBe(true);
  });
});

describe("summarizeCheckIn", () => {
  const roster = ["a", "b", "c", "d", "e"].map((userId) => ({
    active: true,
    userId,
  }));
  const checkIns = [
    record("a"),
    record("b", { availableFromRound: 3, late: true }),
    record("c", { status: "sitting_out" }),
  ];

  it("counts the desk in check-in mode", () => {
    const summary = summarizeCheckIn({
      checkInMode: true,
      checkIns,
      nextRound: 2,
      roster: [...roster, { active: false, userId: "z" }],
    });
    expect(summary.counts).toEqual({
      checkedIn: 3,
      notCheckedIn: 2,
      playing: 1,
      roster: 5,
      sittingOut: 1,
    });
    expect(summary.availableUserIds).toEqual(["a"]);
    expect(summary.lateUserIds).toEqual(["b"]);
  });

  it("plays everyone not sitting out when check-in is off", () => {
    const summary = summarizeCheckIn({
      checkInMode: false,
      checkIns,
      nextRound: 1,
      roster,
    });
    expect(summary.availableUserIds).toEqual(["a", "b", "d", "e"]);
  });
});

describe("sortParticipants", () => {
  const rows = [
    {
      displayName: "cara",
      ladderStep: 2,
      rating: 3.5,
      standingRank: 3,
      userId: "c",
    },
    {
      displayName: "Ben",
      ladderStep: 1,
      rating: 4.5,
      standingRank: 2,
      userId: "b",
    },
    {
      displayName: "Avi",
      ladderStep: null,
      rating: null,
      standingRank: 1,
      userId: "a",
    },
  ];

  it("sorts ladders by Step, missing last", () => {
    expect(
      sortParticipants(rows, "standing", "ladder").map((r) => r.userId)
    ).toEqual(["b", "c", "a"]);
  });

  it("sorts leagues by standing rank", () => {
    expect(
      sortParticipants(rows, "standing", "league").map((r) => r.userId)
    ).toEqual(["a", "b", "c"]);
  });

  it("sorts by rating then case-insensitive name without mutating", () => {
    const copy = structuredClone(rows);
    expect(
      sortParticipants(rows, "rating", "league").map((r) => r.userId)
    ).toEqual(["b", "c", "a"]);
    expect(
      sortParticipants(rows, "name", "league").map((r) => r.userId)
    ).toEqual(["a", "b", "c"]);
    expect(rows).toEqual(copy);
  });
});

describe("selectEligibleParticipants", () => {
  const roster = ["a", "b", "c", "d", "e"].map((id) => rosterMember(id));

  it("includes checked-in players available for the round", () => {
    const result = selectEligibleParticipants({
      checkInMode: true,
      checkIns: [
        record("a"),
        record("b"),
        record("c"),
        record("d"),
        record("e", { availableFromRound: 3 }),
      ],
      matchupType: "doubles",
      roster,
      roundNumber: 2,
      snapshot: new Map([["a", { ladderStep: 2 }]]),
    });
    expect(result.ok && result.value.map((p) => p.userId)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(result.ok && result.value[0]?.ladderStep).toBe(2);
  });

  it("fails with counts when too few are available", () => {
    const result = selectEligibleParticipants({
      checkInMode: true,
      checkIns: [
        record("a"),
        record("b"),
        record("c", { status: "sitting_out" }),
      ],
      matchupType: "doubles",
      roster,
      roundNumber: 1,
    });
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_CHECKED_IN");
    expect(!result.ok && result.details).toEqual({
      available: 2,
      checkedIn: 3,
      minimum: 4,
    });
  });

  it("uses the whole active roster when check-in is off", () => {
    const result = selectEligibleParticipants({
      checkInMode: false,
      checkIns: [record("e", { status: "sitting_out" })],
      matchupType: "doubles",
      roster: [...roster, rosterMember("f", { active: false })],
      roundNumber: 1,
    });
    expect(result.ok && result.value.map((p) => p.userId)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("filters to one division", () => {
    const result = selectEligibleParticipants({
      checkInMode: false,
      checkIns: [],
      divisionId: "d1",
      matchupType: "singles",
      roster: [
        rosterMember("a", { divisionId: "d1" }),
        rosterMember("b", { divisionId: "d1" }),
        rosterMember("c", { divisionId: "d2" }),
      ],
      roundNumber: 1,
    });
    expect(result.ok && result.value.map((p) => p.userId)).toEqual(["a", "b"]);
  });
});
