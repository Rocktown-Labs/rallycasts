// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  arrivalAlertKey,
  MAX_WATCHED_PARKS,
  parkRegions,
  shouldRewatch,
} from "@/lib/geofence-regions";

const here = { latitude: 30.5, longitude: -97.8 };

describe("background park geofences", () => {
  it("watches the closest parks first, with the server's radius", () => {
    const regions = parkRegions(
      [
        { courtCount: 8, id: "far", latitude: 30.6, longitude: -97.8 },
        { courtCount: 2, id: "near", latitude: 30.501, longitude: -97.8 },
        { id: "no-coords", latitude: null, longitude: null },
      ],
      here
    );
    expect(regions.map((region) => region.identifier)).toEqual(["near", "far"]);
    expect(regions[0]?.radius).toBe(200);
    expect(regions[1]?.radius).toBe(300);
    expect(regions[0]?.notifyOnEnter && regions[0]?.notifyOnExit).toBe(true);
  });

  it("stays under the iOS region limit", () => {
    const parks = Array.from({ length: 40 }, (_, index) => ({
      id: `park-${index}`,
      latitude: 30.5 + index / 1000,
      longitude: -97.8,
    }));
    const regions = parkRegions(parks, here);
    expect(regions).toHaveLength(MAX_WATCHED_PARKS);
    expect(regions.at(-1)?.identifier).toBe(`park-${MAX_WATCHED_PARKS - 1}`);
  });

  it("re-picks parks only after a real move", () => {
    expect(shouldRewatch(null, here)).toBe(true);
    expect(shouldRewatch(here, { ...here, latitude: 30.51 })).toBe(false);
    expect(shouldRewatch(here, { ...here, latitude: 30.6 })).toBe(true);
  });

  it("alerts once per park per day", () => {
    expect(arrivalAlertKey("p1", "2026-12-27")).toBe(
      "active-mode:arrived:p1:2026-12-27"
    );
  });
});
