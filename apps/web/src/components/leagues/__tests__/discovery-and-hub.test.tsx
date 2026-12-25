import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrganizationGroupView } from "@/components/organizations/organization-group-view";

import { LeaguesDiscoverySection } from "../public/leagues-discovery-section";
import { makeLeague } from "./fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const state = vi.hoisted(() => ({
  publicLeagues: {} as Record<string, unknown>,
}));

vi.mock("@/lib/hooks/use-leagues", async () => ({
  ...(await vi.importActual<object>("@/lib/hooks/use-leagues")),
  usePublicLeagues: () => state.publicLeagues,
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "me" } } }) },
}));

vi.mock("@/lib/hooks/use-organizations", () => ({
  useJoinOrganization: () => ({ isPending: false, mutate: vi.fn() }),
  useLeaveOrganization: () => ({ isPending: false, mutate: vi.fn() }),
}));

vi.mock("@/components/organizations/organization-composer", () => ({
  OrganizationComposer: () => null,
}));

afterEach(() => {
  cleanup();
});

describe("/events Leagues & Ladders section", () => {
  it("shows three skeletons while loading", () => {
    state.publicLeagues = { data: undefined, isError: false, isPending: true };
    render(<LeaguesDiscoverySection />);
    expect(screen.getAllByTestId("league-card-skeleton")).toHaveLength(3);
  });

  it("hides when there is nothing public, or on error", () => {
    state.publicLeagues = {
      data: { leagues: [] },
      isError: false,
      isPending: false,
    };
    const empty = render(<LeaguesDiscoverySection />);
    expect(empty.container.innerHTML).toBe("");
    empty.unmount();

    state.publicLeagues = { data: undefined, isError: true, isPending: false };
    const failed = render(<LeaguesDiscoverySection />);
    expect(failed.container.innerHTML).toBe("");
  });

  it("lists leagues with Players/Teams counts and an Official badge", () => {
    state.publicLeagues = {
      data: {
        leagues: [
          makeLeague({
            organization: {
              ...makeLeague().organization,
              isOfficial: true,
            } as never,
          }),
          makeLeague({
            currentUnits: 3,
            id: "lg-2",
            maxUnits: 16,
            name: "Partner Night",
            sessionFormat: "fixed_shuffle",
          }),
        ],
      },
      isError: false,
      isPending: false,
    };
    render(<LeaguesDiscoverySection />);
    expect(
      screen.getByRole("heading", { name: /Leagues & Ladders/u })
    ).toBeTruthy();
    expect(screen.getByText("6 of 24 players")).toBeTruthy();
    expect(screen.getByText("3 of 16 teams")).toBeTruthy();
    expect(screen.getAllByText("Official")).toHaveLength(1);
    expect(screen.getAllByText("Tuesdays at 6:30 PM")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/\bunits\b/iu);
  });
});

const hubData = (
  overrides: Partial<Parameters<typeof OrganizationGroupView>[0]["data"]> = {}
) => ({
  events: [],
  isMember: true,
  leagues: [],
  members: [{ role: "member", user: { id: "me", name: "Me" } }],
  organization: {
    createdAt: "2026-01-01T00:00:00.000Z",
    id: "org-1",
    name: "Rock Club",
    slug: "rock-club",
  },
  posts: [],
  userRole: "member",
  videos: [],
  ...overrides,
});

describe("club hub Leagues & Ladders tab", () => {
  it("lists the club's public leagues", () => {
    render(
      <OrganizationGroupView
        data={hubData({ leagues: [makeLeague()] })}
        slug="rock-club"
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Leagues & Ladders (1)" })
    );
    expect(screen.getByText("Tuesday Social")).toBeTruthy();
    expect(screen.queryByText("Create league")).toBeNull();
  });

  it("is hidden for members when the club has no leagues", () => {
    render(<OrganizationGroupView data={hubData()} slug="rock-club" />);
    expect(
      screen.queryByRole("button", { name: /Leagues & Ladders/u })
    ).toBeNull();
  });

  it("shows managers an empty state with a create link", () => {
    render(
      <OrganizationGroupView
        data={hubData({
          members: [{ role: "owner", user: { id: "me", name: "Me" } }],
          userRole: "owner",
        })}
        slug="rock-club"
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Leagues & Ladders (0)" })
    );
    expect(screen.getByText("No public leagues or ladders yet.")).toBeTruthy();
    expect(
      screen.getByText("Create league").closest("a")?.getAttribute("href")
    ).toBe("/u/organizer/leagues/new");
  });
});
