// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  defaultLiveTitle,
  formatBitrate,
  formatLiveDuration,
  goLiveHref,
  liveShareUrl,
  liveStatus,
  publishUrl,
} from "@/lib/go-live";
import { isNativeNotificationHref } from "@/lib/notification-routes";

describe("native go live", () => {
  it("opens the native screen, prefilled from Active Mode", () => {
    expect(goLiveHref()).toBe("/u/live");
    expect(goLiveHref({ eventId: "evt 1", title: "Live from Court 3" })).toBe(
      "/u/live?eventId=evt+1&title=Live+from+Court+3"
    );
    expect(goLiveHref({ title: "   " })).toBe("/u/live");
    expect(isNativeNotificationHref("/u/live")).toBe(true);
  });

  it("titles the stream for the place", () => {
    expect(defaultLiveTitle("Riverside Park")).toBe("Live from Riverside Park");
    expect(defaultLiveTitle(null)).toBe("");
    expect(defaultLiveTitle("x".repeat(200))).toHaveLength(160);
  });

  it("publishes to the Mux ingest with the key as the last path part", () => {
    expect(publishUrl("rtmps://global-live.mux.com:443/app", "abc")).toBe(
      "rtmps://global-live.mux.com:443/app/abc"
    );
    expect(publishUrl("rtmps://global-live.mux.com:443/app/", " abc ")).toBe(
      "rtmps://global-live.mux.com:443/app/abc"
    );
  });

  it("says Live only once Mux shows the stream to viewers", () => {
    expect(liveStatus("idle").label).toBe("Ready");
    expect(liveStatus("connecting").tone).toBe("working");
    expect(liveStatus("streaming", "idle").label).toBe("Starting");
    expect(liveStatus("streaming", "active")).toEqual({
      label: "Live",
      tone: "live",
    });
    expect(liveStatus("disconnected", "active", true).label).toBe(
      "Reconnecting"
    );
    expect(liveStatus("auth_error").tone).toBe("problem");
  });

  it("formats the clock, bitrate and share link", () => {
    expect(formatLiveDuration(5)).toBe("0:05");
    expect(formatLiveDuration(724)).toBe("12:04");
    expect(formatLiveDuration(3723)).toBe("1:02:03");
    expect(formatBitrate(0)).toBeNull();
    expect(formatBitrate(850_000)).toBe("850 kbps");
    expect(formatBitrate(2_100_000)).toBe("2.1 Mbps");
    expect(liveShareUrl("ls_1")).toBe("https://rallycasts.com/live/ls_1");
  });
});
