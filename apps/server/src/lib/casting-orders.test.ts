import { describe, expect, it } from "vitest";

import {
  makeMeetupCode,
  makeOrderCode,
  presenceExpired,
  redactForViewer,
  suggestedTipsCents,
} from "./casting-orders";

describe("casting orders", () => {
  it("makes readable order codes", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(makeOrderCode()).toMatch(/^RC-[2-9A-HJ-NP-Z]{4}$/u);
    }
  });

  it("makes 4-digit meet-up codes", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(makeMeetupCode()).toMatch(/^[1-9]\d{3}$/u);
    }
  });

  it("suggests 15, 20 and 25 percent tips rounded to 50 cents", () => {
    expect(suggestedTipsCents(5000)).toEqual([
      { cents: 750, share: 15 },
      { cents: 1000, share: 20 },
      { cents: 1250, share: 25 },
    ]);
    expect(suggestedTipsCents(2500)[0]).toEqual({ cents: 400, share: 15 });
  });

  it("expires the presence window only before recording", () => {
    const past = new Date(Date.now() - 1000);
    expect(
      presenceExpired({ presenceDeadlineAt: past, status: "accepted" })
    ).toBe(true);
    expect(
      presenceExpired({ presenceDeadlineAt: past, status: "recording" })
    ).toBe(false);
    expect(
      presenceExpired({ presenceDeadlineAt: null, status: "accepted" })
    ).toBe(false);
    expect(
      presenceExpired({
        presenceDeadlineAt: new Date(Date.now() + 60_000),
        status: "accepted",
      })
    ).toBe(false);
  });

  it("hides the meet-up code from everyone but the requester", () => {
    const job = { meetupCode: "4821", requesterUserId: "a" };
    expect(redactForViewer(job, "a").meetupCode).toBe("4821");
    expect(redactForViewer(job, "b").meetupCode).toBeNull();
  });
});
