import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LeagueWizard } from "../wizard/league-wizard";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  navigate: vi.fn(),
  orgs: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => state.navigate,
}));

vi.mock("@/lib/hooks/use-organizations", () => ({
  useMyOrganizations: () => state.orgs,
}));

vi.mock("@/lib/hooks/use-leagues", async () => ({
  ...(await vi.importActual<object>("@/lib/hooks/use-leagues")),
  useCreateLeague: () => ({ isPending: false, mutate: state.mutate }),
}));

const membership = (id: string, name: string, role: string) => ({
  organization: { id, name },
  role,
});

const withOrgs = (...memberships: ReturnType<typeof membership>[]) => {
  state.orgs = {
    data: { organizations: memberships },
    isError: false,
    isPending: false,
  };
};

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const lastPayload = () =>
  state.mutate.mock.calls.at(-1)?.[0] as Record<string, unknown>;

beforeEach(() => {
  state.mutate.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("organizer league wizard", () => {
  it("gates users without an owner/admin club", () => {
    withOrgs(membership("org-x", "Friends", "member"));
    render(<LeagueWizard />);
    expect(
      screen.getByRole("heading", { name: "Leagues are hosted by a club" })
    ).toBeTruthy();
    expect(
      screen.getByText("Set up a club").closest("a")?.getAttribute("href")
    ).toBe("/u/organizer/organizations");
  });

  it("only offers managed clubs and preselects ?orgId", () => {
    withOrgs(
      membership("org-1", "Rock Club", "owner"),
      membership("org-2", "Park Crew", "admin"),
      membership("org-3", "Editors", "editor")
    );
    render(<LeagueWizard requestedOrgId="org-2" />);
    expect(screen.queryByRole("button", { name: /Editors/u })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Park Crew/u })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: /Rock Club/u })
        .getAttribute("aria-pressed")
    ).toBe("false");
  });

  it("explains the ladder in plain words and builds a ladder payload", () => {
    withOrgs(membership("org-1", "Rock Club", "owner"));
    render(<LeagueWizard />);
    expect(document.body.textContent).toContain(
      "The top 2 on each court move up one Step and the bottom 2 move down one Step."
    );
    fireEvent.click(screen.getByRole("button", { name: /Up & Down Ladder/u }));
    expect(screen.getByLabelText("Max players")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Change format" }));
    expect(screen.getByRole("heading", { name: "Pick a format" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Up & Down Ladder/u }));

    fill("League name", "Kanis Ladder");
    fill("Where you play", "Kanis Park");
    fill("Entry fee (USD)", "20.50");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Create league" }));

    expect(lastPayload()).toMatchObject({
      containerType: "ladder",
      entryFeeCents: 2050,
      locationLabel: "Kanis Park",
      name: "Kanis Ladder",
      organizationId: "org-1",
      sessionFormat: "up_down_ladder",
    });
  });

  it("blocks Continue until step two is valid", () => {
    withOrgs(membership("org-1", "Rock Club", "owner"));
    render(<LeagueWizard />);
    fireEvent.click(screen.getByRole("button", { name: /Social Rotate/u }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      screen.getByText("Give the league a name (at least 2 letters).")
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create league" })).toBeNull();
  });

  it("counts teams for fixed-partner formats", () => {
    withOrgs(membership("org-1", "Rock Club", "owner"));
    render(<LeagueWizard />);
    fireEvent.click(
      screen.getByRole("button", { name: /Fixed Teams Shuffle/u })
    );
    expect(screen.getByLabelText("Max teams")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bunits?\b/iu);
  });
});
