import { describe, expect, it } from "vitest";

import { CASTER_HOURLY_CENTS, TOURNAMENT_BLOCK_CENTS } from "./active-mode";
import {
  adjustLength,
  cancelTerms,
  defaultLaterSlot,
  formatCourt,
  formatOrderLength,
  formatOrderWhen,
  isAsapOrder,
  isValidTipCents,
  LATER_DAYS_AHEAD,
  laterDayChips,
  lengthHours,
  lengthPriceCents,
  MAX_TIP_CENTS,
  orderCode,
  orderPayoutCents,
  orderTimeline,
  suggestedTipCents,
  TIP_SHARES,
  tipOptions,
  toDateInputValue,
  validateLaterSlot,
} from "./casting-orders";
import type { CastingOrder } from "./casting-orders";

const baseOrder: CastingOrder = {
  createdAt: "2026-12-30T12:00:00Z",
  id: "abcdef12-3456-7890-abcd-ef1234567890",
  priceCents: 3000,
  requestedHours: 1,
  requesterUserId: "req",
  startsAt: "2026-12-30T12:00:00Z",
  status: "requested",
  tipCents: 500,
};

const order = (overrides: Partial<CastingOrder>): CastingOrder => ({
  ...baseOrder,
  ...overrides,
});

const NOW = new Date(2026, 11, 30, 12, 0, 0);

describe("casting order pricing", () => {
  it("matches the server hourly and tournament prices", () => {
    expect(CASTER_HOURLY_CENTS).toBe(2500);
    expect(lengthPriceCents({ count: 1, package: "hourly" })).toBe(2500);
    expect(lengthPriceCents({ count: 4, package: "hourly" })).toBe(10_000);
    expect(lengthPriceCents({ count: 1, package: "tournament" })).toBe(
      TOURNAMENT_BLOCK_CENTS
    );
    expect(lengthPriceCents({ count: 2, package: "tournament" })).toBe(16_000);
    expect(lengthHours({ count: 2, package: "tournament" })).toBe(8);
  });

  it("clamps the length stepper to 1-8 hours or 1-3 blocks", () => {
    expect(adjustLength({ count: 1, package: "hourly" }, -1).count).toBe(1);
    expect(adjustLength({ count: 8, package: "hourly" }, 1).count).toBe(8);
    expect(adjustLength({ count: 1, package: "tournament" }, -1).count).toBe(1);
    expect(adjustLength({ count: 3, package: "tournament" }, 1).count).toBe(3);
    expect(adjustLength({ count: 2, package: "tournament" }, 1).count).toBe(3);
  });

  it("rounds tips to the nearest 50 cents", () => {
    expect(TIP_SHARES).toEqual([15, 20, 25]);
    expect(suggestedTipCents(2500, 15)).toBe(400);
    expect(suggestedTipCents(2500, 20)).toBe(500);
    expect(suggestedTipCents(2500, 25)).toBe(650);
    expect(suggestedTipCents(8000, 20)).toBe(1600);
    expect(tipOptions(2500)).toEqual([
      { cents: 400, share: 15 },
      { cents: 500, share: 20 },
      { cents: 650, share: 25 },
    ]);
    expect(isValidTipCents(0)).toBe(true);
    expect(isValidTipCents(MAX_TIP_CENTS)).toBe(true);
    expect(isValidTipCents(-100)).toBe(false);
    expect(isValidTipCents(MAX_TIP_CENTS + 50)).toBe(false);
    expect(isValidTipCents(123.5)).toBe(false);
  });

  it("pays the caster 90% of base price plus 100% of tip", () => {
    expect(orderPayoutCents({ priceCents: 3000, tipCents: 500 })).toBe(2750);
    expect(orderPayoutCents({ payoutCents: 1234, priceCents: 3000 })).toBe(
      1234
    );
  });
});

describe("casting order dates", () => {
  it("offers Today, Tomorrow and the next day chips", () => {
    const chips = laterDayChips(NOW);
    expect(chips[0]?.label).toBe("Today");
    expect(chips[1]?.label).toBe("Tomorrow");
    expect(chips[2]?.label).toContain("Fri");
    expect(chips[0]?.date).toBe("2026-12-30");
    expect(chips[1]?.date).toBe("2026-12-31");
    expect(chips[2]?.date).toBe("2027-01-01");
  });

  it("defaults Later to the next hour", () => {
    expect(defaultLaterSlot(NOW)).toEqual({
      date: "2026-12-30",
      time: "13:00",
    });
  });

  it("defaults to the next morning when it is late", () => {
    const late = new Date(2026, 11, 30, 22, 30, 0);
    expect(defaultLaterSlot(late)).toEqual({
      date: "2026-12-31",
      time: "09:00",
    });
  });

  it("validates later slots: future, in range, open hours", () => {
    expect(validateLaterSlot("2026-12-30", "11:59", NOW)).toBe(
      "Pick a time in the future."
    );
    expect(validateLaterSlot("2026-12-30", "13:00", NOW)).toBeNull();
    expect(validateLaterSlot("2026-12-31", "05:30", NOW)).toContain(
      "Book between"
    );
    expect(validateLaterSlot("2026-12-30", "23:00", NOW)).toContain(
      "Book between"
    );
    expect(
      validateLaterSlot(toDateInputValue(new Date(2027, 0, 20)), "13:00", NOW)
    ).toBe(`Pick a day in the next ${LATER_DAYS_AHEAD} days.`);
    expect(validateLaterSlot("2026-02-31", "13:00", NOW)).toBe(
      "Pick a valid day and time."
    );
  });
});

describe("casting order ticket copy", () => {
  it("formats order codes, courts and lengths", () => {
    expect(orderCode(order({ code: "RC-4F7K" }))).toBe("RC-4F7K");
    expect(orderCode(baseOrder)).toBe("RC-ABCD");
    expect(formatCourt({ courtLabel: "3" })).toBe("Court 3");
    expect(formatCourt({ courtLabel: "Court 3" })).toBe("Court 3");
    expect(formatCourt({ courtLabel: "Not sure" })).toBe("Court not sure");
    expect(formatCourt({ courtLabel: null })).toBe("Court not sure");
    expect(
      formatOrderLength(order({ package: "hourly", requestedHours: 1 }))
    ).toBe("1 hr");
    expect(
      formatOrderLength(order({ package: "hourly", requestedHours: 3 }))
    ).toBe("3 hrs");
    expect(
      formatOrderLength(order({ package: "tournament", requestedHours: 4 }))
    ).toBe("4-hour block");
    expect(
      formatOrderLength(order({ package: "tournament", requestedHours: 8 }))
    ).toBe("2 blocks · 8 hrs");
  });

  it("treats orders placed for right now as ASAP", () => {
    expect(
      isAsapOrder({
        createdAt: "2026-12-30T12:00:00Z",
        startsAt: "2026-12-30T12:02:00Z",
      })
    ).toBe(true);
    expect(formatOrderWhen(baseOrder)).toBe("ASAP");
    expect(
      isAsapOrder({
        createdAt: "2026-12-30T12:00:00Z",
        startsAt: "2026-12-31T15:00:00Z",
      })
    ).toBe(false);
  });
});

describe("casting order timeline", () => {
  it("lists the eight ticket steps in order", () => {
    expect(orderTimeline(baseOrder).map((step) => step.label)).toEqual([
      "Paid",
      "Finding caster",
      "Caster assigned",
      "On the way",
      "Arrived",
      "Recording",
      "Uploading",
      "Delivered",
    ]);
  });

  it("marks paid and finding caster as done and current", () => {
    const steps = orderTimeline(order({ paymentStatus: "paid" }));
    expect(steps[0]?.state).toBe("done");
    expect(steps[1]?.state).toBe("current");
    expect(steps[2]?.state).toBe("todo");
  });

  it("follows status through to delivered", () => {
    expect(
      orderTimeline(order({ status: "en_route" })).findIndex(
        (step) => step.state === "current"
      )
    ).toBe(3);
    expect(
      orderTimeline(order({ status: "completed" })).every(
        (step) => step.state === "done"
      )
    ).toBe(true);
  });
});

describe("casting cancellation terms", () => {
  it("refunds in full before a caster accepts", () => {
    const terms = cancelTerms(
      order({ paymentStatus: "paid", status: "requested" })
    );
    expect(terms).toMatchObject({
      canCancel: true,
      feeCents: 0,
      refundCents: 3000,
      summary: "Full refund",
    });
  });

  it("keeps a $10 trip fee once the caster is on the way", () => {
    const accepted = cancelTerms(
      order({ paymentStatus: "paid", status: "accepted" })
    );
    expect(accepted).toMatchObject({
      canCancel: true,
      feeCents: 1000,
      refundCents: 2000,
    });
    expect(accepted.summary).toContain("$20 back");
    expect(accepted.summary).toContain("$10 goes to your caster");

    const enRoute = cancelTerms(
      order({ paymentStatus: "paid", status: "en_route" })
    );
    expect(enRoute.feeCents).toBe(1000);

    const cheap = cancelTerms(
      order({ paymentStatus: "paid", priceCents: 600, status: "accepted" })
    );
    expect(cheap.feeCents).toBe(600);
    expect(cheap.refundCents).toBe(0);
  });

  it("does not cancel after recording starts", () => {
    for (const status of ["recording", "uploading", "completed"] as const) {
      const terms = cancelTerms(order({ status }));
      expect(terms.canCancel).toBe(false);
      expect(terms.summary).toBe("This order can't be cancelled.");
      expect(terms.warning).toContain("Recording has started");
    }
  });
});
