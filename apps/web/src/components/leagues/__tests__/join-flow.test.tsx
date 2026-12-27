import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GameDayHooks from "@/lib/hooks/use-game-day";
import type * as LeagueHooks from "@/lib/hooks/use-leagues";

import { PublicLeaguePage } from "../public/public-league-page";
import { makeDetail } from "./fixtures";

type LeagueHooksModule = typeof LeagueHooks;

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const mutation = vi.hoisted(() => (mutate: () => void) => ({
  isPending: false,
  mutate,
}));

const hooks = vi.hoisted(() => ({
  board: vi.fn(),
  checkout: vi.fn(),
  joinCode: undefined as string | null | undefined,
  leave: vi.fn(),
  mutate: vi.fn(),
  posts: vi.fn(),
  publicLeague: vi.fn(),
  skip: vi.fn(),
}));

vi.mock("@/lib/hooks/use-league-posts", () => ({
  useCreateLeaguePost: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteLeaguePost: () => ({ isPending: false, mutate: vi.fn() }),
  useLeaguePosts: (id: string, code?: string) => hooks.posts(id, code),
  useUpdateLeaguePost: () => ({ isPending: false, mutate: vi.fn() }),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u-me" } } }) },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

vi.mock("@/lib/hooks/use-game-day", async () => {
  const actual = await vi.importActual<typeof GameDayHooks>(
    "@/lib/hooks/use-game-day"
  );
  return {
    ...actual,
    useLeagueBoard: () => hooks.board(),
    useLeagueCheckout: () => mutation(hooks.checkout),
    useLeaveLeague: () => mutation(hooks.leave),
    useSkipWeek: () => mutation(hooks.skip),
  };
});

vi.mock("@/lib/hooks/use-leagues", async () => {
  const actual = await vi.importActual<LeagueHooksModule>(
    "@/lib/hooks/use-leagues"
  );
  return {
    ...actual,
    useJoinLeague: (code: string | null | undefined) => {
      hooks.joinCode = code;
      return { error: null, isPending: false, mutate: hooks.mutate };
    },
    usePublicLeague: (id: string, code?: string) =>
      hooks.publicLeague(id, code),
  };
});

const loaded = (data: unknown) => ({
  data,
  error: null,
  isPending: false,
  refetch: vi.fn(),
});

beforeEach(() => {
  hooks.mutate.mockReset();
  hooks.publicLeague.mockReset();
  hooks.checkout.mockReset();
  hooks.skip.mockReset();
  hooks.leave.mockReset();
  hooks.board.mockReturnValue({ data: { matchups: [], weeks: [] } });
  hooks.posts.mockReset();
  hooks.posts.mockReturnValue(postsPage([]));
});

const postsPage = (posts: unknown[]) => ({
  data: { pageParams: [0], pages: [{ nextOffset: null, posts }] },
  error: null,
  hasNextPage: false,
  isError: false,
  isPending: false,
  isSuccess: true,
});

const announcement = {
  authorDisplayName: "Coach Kim",
  authorImage: null,
  authorUserId: "u-org",
  authorUsername: "kim",
  bodyCopy: "Courts 3 and 4 are closed tonight.",
  createdAt: "2026-12-20T18:00:00.000Z",
  id: "lpost_1",
  leagueId: "lg-1",
  matchupId: null,
  postType: "announcement",
  system: false,
  videoPlaybackUrl: null,
};

const player = (userId: string, displayName: string) => ({
  displayName,
  image: null,
  isSub: false,
  subForUserId: null,
  userId,
  username: null,
});

const parkMatch = (status: string) => ({
  canDispute: false,
  canSchedule: true,
  canScore: true,
  castingJobId: null,
  dueAt: "2027-01-10T05:59:00.000Z",
  games: [],
  id: "m-1",
  roundNumber: 1,
  scheduledFor: null,
  sideA: {
    label: null,
    players: [player("u-me", "Me")],
    score: null,
    teamId: null,
  },
  sideAScore: null,
  sideB: {
    label: null,
    players: [player("u-2", "Pat")],
    score: null,
    teamId: null,
  },
  sideBScore: null,
  status,
  video: null,
  weekNumber: 2,
  winnerSide: null,
});

afterEach(() => {
  cleanup();
});

describe("public league join flow", () => {
  it("passes the ?code= invite through and joins with the revealed code", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(makeDetail({ joinCode: "PRIV42" }, { visibility: "private" }))
    );
    render(<PublicLeaguePage code="PRIV42" id="lg-1" />);

    expect(hooks.publicLeague).toHaveBeenCalledWith("lg-1", "PRIV42");
    expect(hooks.joinCode).toBe("PRIV42");
    expect(screen.getByRole("button", { name: /Copy invite/u })).toBeTruthy();
  });

  it("joins solo for social formats", () => {
    hooks.publicLeague.mockReturnValue(loaded(makeDetail()));
    render(<PublicLeaguePage id="lg-1" />);

    expect(screen.queryByLabelText(/Partner's username/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Join league" }));
    expect(hooks.mutate).toHaveBeenCalledWith(
      { divisionId: undefined, partnerUsername: undefined },
      expect.anything()
    );
  });

  it("joins a doubles team format with a partner username", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(makeDetail({}, { sessionFormat: "fixed_shuffle" }))
    );
    render(<PublicLeaguePage id="lg-1" />);

    const join = screen.getByRole("button", { name: "Join league" });
    expect((join as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Partner's username/u), {
      target: { value: "@pat" },
    });
    fireEvent.click(join);
    expect(hooks.mutate).toHaveBeenCalledWith(
      { divisionId: undefined, partnerUsername: "pat" },
      expect.anything()
    );

    fireEvent.click(screen.getByRole("button", { name: /Solo/u }));
    expect(screen.queryByLabelText(/Partner's username/u)).toBeNull();
  });

  it("shows a clean not-found state for 404s", async () => {
    const { LeagueApiError } = await import("@/lib/hooks/use-leagues");
    hooks.publicLeague.mockReturnValue({
      data: undefined,
      error: new LeagueApiError("League not found", 404, "LEAGUE_NOT_FOUND"),
      isPending: false,
      refetch: vi.fn(),
    });
    render(<PublicLeaguePage id="missing" />);
    expect(
      screen.getByRole("heading", { name: "League not found" })
    ).toBeTruthy();
  });

  it("shows full, signed-out and already-joined states", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(makeDetail({ canJoin: false }, { currentUnits: 24, maxUnits: 24 }))
    );
    const { unmount } = render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText("League is full")).toBeTruthy();
    expect(screen.getByText(/All 24 player spots/u)).toBeTruthy();
    unmount();

    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail({
          viewer: { authenticated: false, onRoster: false, teamId: null },
        })
      )
    );
    const signedOut = render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText("Sign in to join")).toBeTruthy();
    signedOut.unmount();

    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail({
          canJoin: false,
          viewer: { authenticated: true, onRoster: true, teamId: null },
        })
      )
    );
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText("You're on the roster")).toBeTruthy();
  });

  it("explains the ladder in plain English", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail(
          {},
          { containerType: "ladder", sessionFormat: "up_down_ladder" }
        )
      )
    );
    render(<PublicLeaguePage id="lg-1" />);
    expect(
      screen.getByText(/top 2 on each court move up one Step/u)
    ).toBeTruthy();
    expect(screen.getByText(/start in the middle of the ladder/u)).toBeTruthy();
  });
});

describe("hands-off park league page", () => {
  const park = { operationMode: "autonomous", status: "active" } as const;

  it("links the park to Google Maps", () => {
    hooks.publicLeague.mockReturnValue(loaded(makeDetail()));
    render(<PublicLeaguePage id="lg-1" />);
    const link = screen.getByRole("link", { name: "Kanis Park" });
    expect(link.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Kanis%20Park"
    );
  });

  it("shows the week view with Skip this week, and Undo once skipped", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail(
          { viewer: { authenticated: true, onRoster: true, teamId: null } },
          park
        )
      )
    );
    hooks.board.mockReturnValue({
      data: {
        matchups: [],
        weeks: [
          {
            dueAt: "2027-01-10T05:59:00.000Z",
            matchups: [parkMatch("scheduled")],
            sessionId: "s-2",
            status: "active",
            weekNumber: 2,
          },
        ],
      },
    });
    const { unmount } = render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText("Week 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip this week" }));
    expect(hooks.skip).toHaveBeenCalledWith(
      { undo: false, weekNumber: 2 },
      expect.anything()
    );
    unmount();

    hooks.board.mockReturnValue({
      data: {
        matchups: [],
        weeks: [
          {
            dueAt: null,
            matchups: [parkMatch("void")],
            sessionId: "s-2",
            status: "active",
            weekNumber: 2,
          },
        ],
      },
    });
    render(<PublicLeaguePage id="lg-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Undo my skip" }));
    expect(hooks.skip).toHaveBeenCalledWith(
      { undo: true, weekNumber: 2 },
      expect.anything()
    );
  });

  it("sends paid hands-off joins to checkout", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail({}, { entryFeeCents: 2000, operationMode: "autonomous" })
      )
    );
    hooks.mutate.mockImplementation((_body, options) =>
      options.onSuccess({
        checkoutRequired: true,
        member: { paymentStatus: "pending" },
      })
    );
    render(<PublicLeaguePage id="lg-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Join league" }));
    expect(hooks.checkout).toHaveBeenCalledTimes(1);
  });

  it("offers Pay and Leave after a cancelled checkout", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail(
          { viewer: { authenticated: true, onRoster: true, teamId: null } },
          { entryFeeCents: 2000, operationMode: "autonomous" }
        )
      )
    );
    render(<PublicLeaguePage checkout="cancel" id="lg-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Pay entry fee" }));
    expect(hooks.checkout).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Leave league" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, leave" }));
    expect(hooks.leave).toHaveBeenCalledTimes(1);
  });
});

const onRoster = (paymentStatus: string | null) =>
  makeDetail(
    {
      viewer: {
        authenticated: true,
        onRoster: true,
        paymentStatus,
        teamId: null,
      } as never,
    },
    { entryFeeCents: 2000, operationMode: "autonomous" }
  );

describe("Wave 5 league page", () => {
  const park = { operationMode: "autonomous", status: "active" } as const;
  it("shows Paid and hides Pay once the entry fee is paid", () => {
    hooks.publicLeague.mockReturnValue(loaded(onRoster("paid")));
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pay entry fee" })).toBeNull();
  });

  it("hides Pay for a free spot", () => {
    hooks.publicLeague.mockReturnValue(loaded(onRoster("free")));
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.queryByText("Paid")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pay entry fee" })).toBeNull();
  });

  it("makes Pay the main action while payment is pending", () => {
    hooks.publicLeague.mockReturnValue(loaded(onRoster("pending")));
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByRole("button", { name: "Pay entry fee" })).toBeTruthy();
    expect(screen.queryByText(/Already paid\?/u)).toBeNull();
  });

  it("keeps the old Pay hint when the server has no payment status", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail(
          { viewer: { authenticated: true, onRoster: true, teamId: null } },
          { entryFeeCents: 2000, operationMode: "autonomous" }
        )
      )
    );
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByText(/Already paid\?/u)).toBeTruthy();
  });

  it("trusts viewerSkipped over the void-matchup guess", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(
        makeDetail(
          { viewer: { authenticated: true, onRoster: true, teamId: null } },
          park
        )
      )
    );
    hooks.board.mockReturnValue({
      data: {
        matchups: [],
        weeks: [
          {
            dueAt: null,
            matchups: [parkMatch("void")],
            sessionId: "s-2",
            status: "active",
            viewerSkipped: false,
            weekNumber: 2,
          },
        ],
      },
    });
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.getByRole("button", { name: "Skip this week" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo my skip" })).toBeNull();
  });

  it("links the calendar and feed with the invite code", () => {
    hooks.publicLeague.mockReturnValue(
      loaded(makeDetail({ joinCode: "PRIV42" }, { visibility: "private" }))
    );
    hooks.posts.mockReturnValue(postsPage([announcement]));
    render(<PublicLeaguePage code="PRIV42" id="lg-1" />);
    const calendar = screen.getByRole("link", { name: /Add to calendar/u });
    expect(calendar.getAttribute("href")).toMatch(
      /\/api\/v1\/leagues\/lg-1\/calendar\.ics\?code=PRIV42$/u
    );
    expect(hooks.posts).toHaveBeenCalledWith("lg-1", "PRIV42");
    expect(screen.getByText("Announcements")).toBeTruthy();
    expect(screen.getByText(announcement.bodyCopy)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Edit announcement" })
    ).toBeNull();
  });

  it("hides the feed when there are no posts", () => {
    hooks.publicLeague.mockReturnValue(loaded(makeDetail()));
    render(<PublicLeaguePage id="lg-1" />);
    expect(screen.queryByText("Announcements")).toBeNull();
    expect(
      screen
        .getByRole("link", { name: /Add to calendar/u })
        .getAttribute("href")
    ).toMatch(/calendar\.ics$/u);
  });
});
