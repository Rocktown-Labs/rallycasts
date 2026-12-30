// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, test } from "bun:test";

import {
  canRedispatch,
  castingDayOptions,
  castingNotes,
  castingQuote,
  castingTimeSlots,
  filterCastingJobs,
  formatSlot,
  needsPayment,
  type CastingJob,
} from "../lib/casting";
import {
  challengeActions,
  challengeStatusLabel,
  storedResult,
  type Challenge,
} from "../lib/challenges";
import {
  profileFormFrom,
  profilePatch,
  usernameError,
} from "../lib/profile-form";
import { isPublishable, studioDraftError, studioPatch, studioStatus } from "../lib/studio";

const job = (overrides: Partial<CastingJob>): CastingJob => ({
  id: "job",
  requestedHours: 1,
  requesterUserId: "me",
  startsAt: "2026-12-28T15:00:00.000Z",
  status: "requested",
  ...overrides,
});

describe("casting requests", () => {
  test("tabs bucket jobs like the web inbox", () => {
    const jobs = [
      job({ id: "a", status: "requested" }),
      job({ id: "b", status: "recording" }),
      job({ id: "c", status: "completed" }),
      job({ id: "d", status: "cancelled" }),
    ];
    expect(filterCastingJobs(jobs, "all")).toHaveLength(4);
    expect(filterCastingJobs(jobs, "pending").map((j) => j.id)).toEqual(["a"]);
    expect(filterCastingJobs(jobs, "approved").map((j) => j.id)).toEqual(["b"]);
    expect(filterCastingJobs(jobs, "completed").map((j) => j.id)).toEqual(["c"]);
  });

  test("only unpaid, priced, open requests ask for payment", () => {
    expect(needsPayment(job({ priceCents: 2500 }))).toBe(true);
    expect(needsPayment(job({ paymentStatus: "paid", priceCents: 2500 }))).toBe(false);
    expect(needsPayment(job({ priceCents: 0 }))).toBe(false);
    expect(needsPayment(job({ priceCents: 2500, status: "accepted" }))).toBe(false);
  });

  test("only the requester can re-dispatch an accepted job after the no-show window", () => {
    const start = Date.parse("2026-12-28T15:00:00.000Z");
    const late = start + 31 * 60 * 1000;
    expect(canRedispatch(job({ status: "accepted" }), "me", late)).toBe(true);
    expect(canRedispatch(job({ status: "accepted" }), "caster", late)).toBe(false);
    expect(canRedispatch(job({ status: "requested" }), "me", late)).toBe(false);
    expect(canRedispatch(job({ status: "accepted" }), "me", start)).toBe(false);
    expect(canRedispatch(job({ status: "accepted" }), "me", start + 29 * 60 * 1000)).toBe(false);
  });

  test("prices follow $25 an hour or the $80 tournament block, plus tip", () => {
    expect(castingQuote("hourly", 3, 500)).toEqual({
      baseCents: 7500,
      hours: 3,
      tipCents: 500,
      totalCents: 8000,
    });
    expect(castingQuote("hourly", 20, 0).hours).toBe(8);
    expect(castingQuote("tournament", 1, 1000)).toEqual({
      baseCents: 8000,
      hours: 4,
      tipCents: 1000,
      totalCents: 9000,
    });
  });

  test("start times skip the past and leave the caster 30 minutes", () => {
    const now = new Date(2026, 11, 27, 9, 10);
    const [today, tomorrow] = castingDayOptions(now, 2);
    const slots = castingTimeSlots(today, now);
    expect(slots[0]).toBe(10 * 60);
    expect(castingTimeSlots(tomorrow, now)[0]).toBe(6 * 60);
    expect(formatSlot(today, 18 * 60 + 30)).not.toContain("18:30");
  });

  test("notes carry the place, package and total for the caster", () => {
    const notes = castingNotes({
      casterName: "Sam",
      court: "Court 3",
      pkg: "tournament",
      place: "Riverside Park",
      quote: castingQuote("tournament", 4, 0),
    });
    expect(notes).toContain("Place: Riverside Park");
    expect(notes).toContain("Court: Court 3");
    expect(notes).toContain("Requested caster: Sam");
    expect(notes).toContain("Tournament block (4 hrs, $80)");
    expect(notes).toContain("Total Paid at Checkout: $80");
  });
});

const challenge = (overrides: Partial<Challenge>): Challenge => ({
  challengedUserId: "me",
  challengerUserId: "rival",
  id: "c1",
  status: "issued",
  ...overrides,
});

describe("challenges", () => {
  test("the challenged player accepts or declines, the challenger cancels", () => {
    expect(challengeActions(challenge({}), "me")).toEqual({
      canAccept: true,
      canCancel: false,
      canDecline: true,
      canReport: false,
    });
    expect(challengeActions(challenge({}), "rival").canCancel).toBe(true);
    expect(challengeActions(challenge({ status: "accepted" }), "me").canReport).toBe(true);
  });

  test("results are stored from the challenger's side", () => {
    expect(storedResult("won", true)).toBe("lost");
    expect(storedResult("lost", true)).toBe("won");
    expect(storedResult("won", false)).toBe("won");
    expect(storedResult("draw", true)).toBe("draw");
    expect(challengeStatusLabel(challenge({ result: "lost", status: "completed" }), "me")).toBe(
      "You won"
    );
  });
});

describe("profile settings", () => {
  test("usernames follow the server rules", () => {
    expect(usernameError("ab")).not.toBeNull();
    expect(usernameError("good_name1")).toBeNull();
    expect(usernameError("bad name")).not.toBeNull();
  });

  test("only changed fields are sent", () => {
    const original = profileFormFrom({ homeCity: "Austin", name: "Pat", username: "pat" });
    const patch = profilePatch({ ...original, homeCity: " Dallas ", skillLevel: "pro" }, original);
    expect(patch).toEqual({ homeCity: "Dallas", skillLevel: "pro" });
  });
});

describe("video studio", () => {
  test("publishing needs a ready Mux asset", () => {
    expect(isPublishable({ id: "v", muxPlaybackId: "p", status: "ready", title: "t" })).toBe(true);
    expect(isPublishable({ id: "v", status: "ready", title: "t" })).toBe(false);
    expect(studioStatus({ id: "v", publishedAt: "2026-12-01", title: "t" }).label).toBe("Published");
  });

  test("drafts are checked and trimmed before saving", () => {
    expect(studioDraftError({ description: "", title: " ", visibility: "public" })).not.toBeNull();
    expect(studioPatch({ description: "  ", title: " Finals ", visibility: "friends" }, true)).toEqual({
      description: undefined,
      publish: true,
      title: "Finals",
      visibility: "friends",
    });
  });
});
