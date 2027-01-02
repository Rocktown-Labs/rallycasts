// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  canAcceptOffer,
  casterJobLabel,
  casterStatusCopy,
  isActiveCasterJob,
  nextCasterStep,
  type CasterHub,
  type CasterOffer,
} from "../lib/caster-hub";
import { formatWatchTime } from "../lib/watch-time";

const caster = (over: Partial<NonNullable<CasterHub["caster"]>> = {}) => ({
  hourlyRateCents: 2500,
  payoutsReady: true,
  serviceRadiusMiles: 25,
  status: "active" as const,
  ...over,
});

const offer = (priceCents: number): CasterOffer => ({
  job: {
    id: "job-1",
    payoutCents: Math.round(priceCents * 0.9),
    priceCents,
    requestedHours: 1,
    startsAt: "2026-12-30T15:00:00.000Z",
    status: "requested",
  },
  offerId: "offer-1",
});

describe("caster hub", () => {
  it("walks an on-site job forward one step at a time", () => {
    expect(nextCasterStep("accepted")?.status).toBe("en_route");
    expect(nextCasterStep("en_route")?.status).toBe("arrived");
    expect(nextCasterStep("arrived")?.status).toBe("recording");
    expect(nextCasterStep("recording")?.status).toBe("uploading");
    expect(nextCasterStep("uploading")?.status).toBe("completed");
    expect(nextCasterStep("completed")).toBeNull();
    expect(isActiveCasterJob({ ...offer(2500).job, status: "cancelled" })).toBe(false);
  });

  it("words job chips for the caster", () => {
    expect(casterJobLabel("accepted")).toBe("Booked");
    expect(casterJobLabel("en_route")).toBe("On the way");
    expect(casterJobLabel("arrived")).toBe("On site");
    expect(casterJobLabel("completed")).toBe("Delivered");
  });

  it("needs payouts before claiming a paid job", () => {
    const ready: CasterHub = { caster: caster() };
    const noPayouts: CasterHub = { caster: caster({ payoutsReady: false }) };
    const pending: CasterHub = { caster: caster({ status: "pending" }) };
    expect(canAcceptOffer(ready, offer(2500))).toBe(true);
    expect(canAcceptOffer(noPayouts, offer(2500))).toBe(false);
    expect(canAcceptOffer(noPayouts, offer(0))).toBe(true);
    expect(canAcceptOffer(pending, offer(0))).toBe(false);
  });

  it("explains the caster's status in plain words", () => {
    expect(casterStatusCopy(caster({ status: "pending" }))).toContain("under review");
    expect(casterStatusCopy(caster({ payoutsReady: false }))).toContain("payouts");
    expect(casterStatusCopy(caster())).toContain("live for offers");
  });

  it("formats watch time like the web page", () => {
    expect(formatWatchTime(45)).toBe("45s");
    expect(formatWatchTime(125)).toBe("2m");
    expect(formatWatchTime(3900)).toBe("1h 5m");
    expect(formatWatchTime(7200)).toBe("2h");
  });
});
