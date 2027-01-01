import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActiveModeData } from "@/lib/active-mode";

import { AtThisPark, ParkTiles } from "./park-section";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
    ...props
  }: {
    children: ReactNode;
    params?: { id?: string };
    to?: string;
  } & Record<string, unknown>) => (
    <a {...props} href={String(to).replace("$id", String(params?.id ?? ""))}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
});

const data: ActiveModeData = {
  caster: null,
  casterQuote: { hourlyRateCents: 2500, nearbyCount: 0 },
  event: null,
  league: null,
  place: {
    busyByHour: Array.from({ length: 24 }, () => 0),
    leagues: [],
    upcoming: [],
  },
  playersHere: [],
  playersHereCount: 0,
  serverTime: "2026-12-27T13:00:00Z",
  venue: {
    city: "Austin",
    courtCount: 8,
    distanceMeters: 40,
    id: "v1",
    name: "Zilker Park",
    venueType: "park",
  },
  viewerHere: true,
  viewerLookingUntil: null,
};

const mode = {
  challenge: { isPending: false, mutate: vi.fn() },
  setLooking: { isPending: false, mutate: vi.fn() },
} as unknown as Parameters<typeof ParkTiles>[0]["mode"];

describe("park sheet tiles", () => {
  it("renders six equal tiles including Get recorded and no check in", () => {
    render(
      <ParkTiles data={data} mode={mode} onClose={vi.fn()} onView={vi.fn()} />
    );
    const grid = screen.getByTestId("park-tiles");
    expect(grid.className).toContain("grid-cols-2");
    for (const label of [
      "Find a game",
      "Challenge",
      "Get recorded",
      "Go live",
      "Log a match",
      "Upload video",
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText(/check in/iu)).toBeNull();
    expect(screen.getByTestId("park-tiles").children).toHaveLength(6);
    expect(
      screen.getByRole("link", { name: /Get recorded/u }).getAttribute("href")
    ).toBe("/u/casts/new");
  });

  it("pairs Park page with Hide me today", () => {
    const onHide = vi.fn();
    render(<AtThisPark data={data} onClose={vi.fn()} onHide={onHide} />);
    expect(
      screen.getByRole("link", { name: "Park page" }).getAttribute("href")
    ).toBe("/venues/v1");
    const hide = screen.getByRole("button", { name: "Hide me today" });
    hide.click();
    expect(onHide).toHaveBeenCalledTimes(1);
  });
});
