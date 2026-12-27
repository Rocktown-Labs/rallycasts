import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GameDayHooks from "@/lib/hooks/use-game-day";
import { qualifiersPreviewPath } from "@/lib/hooks/use-game-day";
import { rosterCsvPath } from "@/lib/hooks/use-league-operations";
import { postsQueryPath } from "@/lib/hooks/use-league-posts";
import type * as PostHooks from "@/lib/hooks/use-league-posts";
import type * as LeagueHooks from "@/lib/hooks/use-leagues";
import {
  leagueCalendarUrl,
  leagueLinkCode,
  pickSessionMatchup,
  readContainerType,
  readJoinCode,
  readPaymentStatus,
  readScoreRules,
  readSessionId,
  readViewerSkipped,
} from "@/lib/league-wave5";

import { ManageLeagueAnnouncements } from "../announcements/league-announcements";
import { YourMatchCard } from "../game-day/your-match-card";
import { PlayoffsPanel } from "../playoffs/playoffs-panel";
import { supportsPoolQualifiers } from "../playoffs/pool-qualifiers";
import { makeLeague } from "./fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u-me" } } }) },
}));

const hooks = vi.hoisted(() => ({
  create: vi.fn(),
  myMatchups: vi.fn(),
  playoff: vi.fn(),
  posts: vi.fn(),
  preview: vi.fn(),
  publicLeague: vi.fn(),
  remove: vi.fn(),
  seed: vi.fn(),
  standings: vi.fn(),
  update: vi.fn(),
}));

const idle = (mutate: (...args: unknown[]) => void) => ({
  error: null,
  isPending: false,
  mutate,
});

vi.mock("@/lib/hooks/use-league-posts", async () => {
  const actual = await vi.importActual<typeof PostHooks>(
    "@/lib/hooks/use-league-posts"
  );
  return {
    ...actual,
    useCreateLeaguePost: () => idle(hooks.create),
    useDeleteLeaguePost: () => idle(hooks.remove),
    useLeaguePosts: (...args: unknown[]) => hooks.posts(...args),
    useUpdateLeaguePost: () => idle(hooks.update),
  };
});

vi.mock("@/lib/hooks/use-leagues", async () => {
  const actual = await vi.importActual<typeof LeagueHooks>(
    "@/lib/hooks/use-leagues"
  );
  return {
    ...actual,
    usePublicLeague: (...args: unknown[]) => hooks.publicLeague(...args),
  };
});

vi.mock("@/lib/hooks/use-game-day", async () => {
  const actual = await vi.importActual<typeof GameDayHooks>(
    "@/lib/hooks/use-game-day"
  );
  return {
    ...actual,
    useMyMatchups: () => hooks.myMatchups(),
    usePlayoff: () => hooks.playoff(),
    useQualifiersPreview: (...args: unknown[]) => hooks.preview(...args),
    useScoreMatchup: () => idle(vi.fn()),
    useSeedPlayoffs: () => idle(hooks.seed),
    useStandings: () => hooks.standings(),
    useVenueSearch: () => ({ data: [] }),
  };
});

const loaded = (data: unknown) => ({
  data,
  error: null,
  isError: false,
  isPending: false,
  isSuccess: true,
  refetch: vi.fn(),
});

beforeEach(() => {
  for (const mock of Object.values(hooks)) {
    mock.mockReset();
  }
  hooks.publicLeague.mockReturnValue({ data: undefined, isPending: true });
});

afterEach(() => {
  cleanup();
});

describe("Wave 5 field readers", () => {
  it("tells a missing field apart from a null one", () => {
    expect(readSessionId({})).toBeUndefined();
    expect(readSessionId({ sessionId: null })).toBeNull();
    expect(readSessionId({ sessionId: "s-1" })).toBe("s-1");
    expect(readJoinCode({ joinCode: "JOIN42" })).toBe("JOIN42");
    expect(readViewerSkipped({})).toBeUndefined();
    expect(readViewerSkipped({ viewerSkipped: true })).toBe(true);
  });

  it("reads payment status, rules and container type defensively", () => {
    expect(readPaymentStatus({ paymentStatus: "paid" })).toBe("paid");
    expect(readPaymentStatus({ paymentStatus: null })).toBeNull();
    expect(readPaymentStatus({})).toBeUndefined();
    expect(readScoreRules({ bestOf: 3, pointTarget: 11, winBy: 2 })).toEqual({
      bestOf: 3,
      pointTarget: 11,
      winBy: 2,
    });
    expect(readScoreRules({ bestOf: 3 })).toBeNull();
    expect(readContainerType({ containerType: "ladder" })).toBe("ladder");
    expect(readContainerType({})).toBeUndefined();
  });

  it("picks the matchup for this session, newest round first", () => {
    const rows = [
      { id: "old", leagueId: "lg-1", roundNumber: 3, sessionId: "s-old" },
      { id: "now-1", leagueId: "lg-1", roundNumber: 1, sessionId: "s-now" },
      { id: "now-2", leagueId: "lg-1", roundNumber: 2, sessionId: "s-now" },
      { id: "other", leagueId: "lg-2", roundNumber: 9, sessionId: "s-now" },
    ];
    expect(pickSessionMatchup(rows, "lg-1", "s-now")?.id).toBe("now-2");
    // Older servers omit sessionId: newest round in the league wins.
    const legacy = rows.map(({ sessionId: _omit, ...row }) => row);
    expect(pickSessionMatchup(legacy, "lg-1", "s-now")?.id).toBe("old");
  });

  it("builds calendar, posts, preview and roster URLs", () => {
    expect(leagueCalendarUrl("https://api.test/", "lg-1", "A B")).toBe(
      "https://api.test/api/v1/leagues/lg-1/calendar.ics?code=A%20B"
    );
    expect(leagueCalendarUrl("https://api.test", "lg-1")).toBe(
      "https://api.test/api/v1/leagues/lg-1/calendar.ics"
    );
    expect(postsQueryPath("lg-1", 20, "JOIN42")).toBe(
      "/lg-1/posts?limit=20&offset=20&code=JOIN42"
    );
    expect(
      qualifiersPreviewPath("lg-1", {
        divisionId: "div-1",
        includeIneligible: false,
        perPool: 2,
        qualifierMode: "pool_top_n",
      })
    ).toBe(
      "/lg-1/playoffs/qualifiers-preview?includeIneligible=0&qualifierMode=pool_top_n&perPool=2&divisionId=div-1"
    );
    expect(rosterCsvPath("lg-1", true)).toBe(
      "/lg-1/roster.csv?includeInactive=1"
    );
    expect(rosterCsvPath("lg-1", false)).toBe("/lg-1/roster.csv");
  });

  it("carries the arrival code, else the invite code off public leagues", () => {
    expect(leagueLinkCode("public", undefined, "JOIN1")).toBeUndefined();
    expect(leagueLinkCode("private", undefined, "JOIN1")).toBe("JOIN1");
    expect(leagueLinkCode("public", "ARRIVED", null)).toBe("ARRIVED");
  });

  it("offers per-pool seeding only for pool play leagues", () => {
    expect(
      supportsPoolQualifiers({
        containerType: "league",
        sessionFormat: "pool_play",
      })
    ).toBe(true);
    expect(
      supportsPoolQualifiers({
        containerType: "ladder",
        sessionFormat: "pool_play",
      })
    ).toBe(false);
  });
});

const player = (userId: string, displayName: string) => ({
  displayName,
  image: null,
  isSub: false,
  subForUserId: null,
  userId,
  username: null,
});

const myMatch = (overrides: Record<string, unknown>) => ({
  canScore: true,
  games: [],
  id: "m-1",
  leagueId: "lg-1",
  roundNumber: 1,
  sideA: { label: null, players: [player("u-me", "Me")], teamId: null },
  sideB: { label: null, players: [player("u-2", "Pat")], teamId: null },
  ...overrides,
});

describe("Your match on the check-in page", () => {
  it("uses this session's match and the check-in rules", () => {
    hooks.myMatchups.mockReturnValue(
      loaded({
        matchups: [
          myMatch({ id: "m-old", roundNumber: 4, sessionId: "s-old" }),
          myMatch({
            id: "m-now",
            roundNumber: 2,
            sessionId: "s-now",
            sideB: {
              label: null,
              players: [player("u-3", "Alex")],
              teamId: null,
            },
          }),
        ],
      })
    );
    render(
      <YourMatchCard
        leagueId="lg-1"
        rules={{ bestOf: 1, pointTarget: 11, winBy: 2 }}
        sessionId="s-now"
      />
    );
    expect(screen.getByText("Your match · Round 2")).toBeTruthy();
    expect(screen.getAllByText("Alex").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Send score" })).toBeTruthy();
    // No public read: it fails on private leagues.
    expect(hooks.publicLeague).toHaveBeenLastCalledWith("");
  });

  it("orders the heading like the score columns when you are side B", () => {
    hooks.myMatchups.mockReturnValue(
      loaded({
        matchups: [
          myMatch({
            sessionId: "s-now",
            sideA: {
              label: null,
              players: [player("u-2", "Pat")],
              teamId: null,
            },
            sideB: {
              label: null,
              players: [player("u-me", "Me")],
              teamId: null,
            },
          }),
        ],
      })
    );
    render(
      <YourMatchCard
        leagueId="lg-1"
        rules={{ bestOf: 1, pointTarget: 11, winBy: 2 }}
        sessionId="s-now"
      />
    );
    const heading = screen.getByText("vs", { exact: false }).parentElement;
    expect(heading?.textContent).toBe("Pat vs Me");
    const inputs = screen.getAllByRole("textbox");
    expect(inputs[0]?.getAttribute("aria-label")).toBe("Game 1 Pat");
    expect(inputs[1]?.getAttribute("aria-label")).toBe("Game 1 Me");
  });

  it("falls back to the public league rules on older servers", () => {
    hooks.myMatchups.mockReturnValue(loaded({ matchups: [myMatch({})] }));
    render(<YourMatchCard leagueId="lg-1" sessionId="s-now" />);
    expect(hooks.publicLeague).toHaveBeenLastCalledWith("lg-1");
  });
});

const post = (overrides: Record<string, unknown>) => ({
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
  ...overrides,
});

const postsPage = (posts: unknown[]) => ({
  ...loaded({ pageParams: [0], pages: [{ nextOffset: null, posts }] }),
  hasNextPage: false,
});

describe("Organizer announcements", () => {
  it("posts a trimmed announcement and limits the length", () => {
    hooks.posts.mockReturnValue(postsPage([]));
    render(<ManageLeagueAnnouncements leagueId="lg-1" />);
    expect(screen.getByText("No announcements yet.")).toBeTruthy();
    const submit = screen.getByRole("button", { name: /Post announcement/u });
    expect(submit.hasAttribute("disabled")).toBe(true);

    fireEvent.change(screen.getByLabelText("New announcement"), {
      target: { value: "  Rain delay, start 7:30  " },
    });
    fireEvent.click(submit);
    expect(hooks.create).toHaveBeenCalledWith(
      "  Rain delay, start 7:30  ",
      expect.any(Object)
    );

    fireEvent.change(screen.getByLabelText("New announcement"), {
      target: { value: "x".repeat(2001) },
    });
    expect(screen.getByText("2001/2000")).toBeTruthy();
    expect(submit.hasAttribute("disabled")).toBe(true);
  });

  it("edits and deletes an announcement", () => {
    hooks.posts.mockReturnValue(postsPage([post({})]));
    render(<ManageLeagueAnnouncements leagueId="lg-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Edit announcement" }));
    fireEvent.change(screen.getByLabelText("Edit announcement"), {
      target: { value: "Only court 3 is closed." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(hooks.update).toHaveBeenCalledWith(
      { bodyCopy: "Only court 3 is closed.", postId: "lpost_1" },
      expect.any(Object)
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete post" }));
    expect(screen.getByText("Delete this post for everyone?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(hooks.remove).toHaveBeenCalledWith("lpost_1", expect.any(Object));
  });

  it("lets automatic posts be deleted but not edited", () => {
    hooks.posts.mockReturnValue(
      postsPage([
        post({
          authorDisplayName: null,
          bodyCopy: "Playoffs are set: top 2 from each pool.",
          id: "lpost_playoff_ev-1",
          system: true,
        }),
      ])
    );
    render(<ManageLeagueAnnouncements leagueId="lg-1" />);
    expect(screen.getByText("Auto")).toBeTruthy();
    expect(screen.getByText("RallyCasts")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Edit announcement" })
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Delete post" })).toBeTruthy();
  });
});

const standingRow = (id: string, rank: number) => ({
  displayName: `Player ${id}`,
  divisionId: null,
  eligible: true,
  id,
  image: null,
  matchesLost: 1,
  matchesWon: 3,
  rank,
});

const poolPreview = {
  perPool: 2,
  pools: [
    {
      poolLabel: "Pool A",
      rows: [
        {
          avgPointDiff: 3,
          displayName: "Avery",
          eligible: true,
          losses: 0,
          pointsFor: 33,
          qualifying: true,
          rankInPool: 1,
          subjectId: "p-1",
          winPct: 1,
          wins: 3,
        },
        {
          avgPointDiff: -3,
          displayName: "Blake",
          eligible: true,
          losses: 3,
          pointsFor: 20,
          qualifying: false,
          rankInPool: 3,
          subjectId: "p-3",
          winPct: 0,
          wins: 0,
        },
      ],
    },
  ],
  qualifierMode: "pool_top_n",
  qualifiers: [],
  session: {
    id: "s-4",
    poolCount: 2,
    scheduledAt: "2026-12-18T00:00:00.000Z",
    weekNumber: 4,
  },
  totalQualifiers: 4,
};

const managedLeague = (overrides: Record<string, unknown>) =>
  makeLeague({
    status: "active",
    timeZone: "America/Chicago",
    ...overrides,
  }) as never;

describe("Pool play playoffs", () => {
  beforeEach(() => {
    hooks.playoff.mockReturnValue(loaded({ playoff: null }));
    hooks.standings.mockReturnValue(
      loaded({
        divisions: [],
        standings: [1, 2, 3, 4].map((rank) => standingRow(`p-${rank}`, rank)),
      })
    );
    hooks.preview.mockReturnValue(loaded(poolPreview));
  });

  it("seeds the top N from each pool with the server preview", () => {
    render(
      <PlayoffsPanel
        league={managedLeague({
          containerType: "league",
          sessionFormat: "pool_play",
        })}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Top N per pool" }));
    fireEvent.click(screen.getByRole("button", { name: "Top 2" }));
    expect(screen.getByText("Pool A")).toBeTruthy();
    expect(screen.getByText("4 qualify from 1 pool · Week 4")).toBeTruthy();
    expect(hooks.preview).toHaveBeenLastCalledWith(
      "lg-1",
      expect.objectContaining({ perPool: 2, qualifierMode: "pool_top_n" }),
      true
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Seed Playoff Bracket/u })
    );
    const [body] = hooks.seed.mock.calls[0] as [Record<string, unknown>];
    expect(body).toMatchObject({ perPool: 2, qualifierMode: "pool_top_n" });
    expect(body).not.toHaveProperty("qualifiers");
  });

  it("blocks per-pool seeding until a pool night is complete", () => {
    hooks.preview.mockReturnValue(
      loaded({ ...poolPreview, pools: [], session: null, totalQualifiers: 0 })
    );
    render(
      <PlayoffsPanel
        league={managedLeague({
          containerType: "league",
          sessionFormat: "pool_play",
        })}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Top N per pool" }));
    expect(screen.getByText(/Finish a pool play night first/u)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: /Seed Playoff Bracket/u })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("keeps overall seeding only for other formats", () => {
    render(
      <PlayoffsPanel
        league={managedLeague({
          containerType: "league",
          sessionFormat: "fixed_shuffle",
        })}
      />
    );
    expect(screen.queryByRole("button", { name: "Top N per pool" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /Seed Playoff Bracket/u })
    );
    const [body] = hooks.seed.mock.calls[0] as [Record<string, unknown>];
    expect(body).toMatchObject({ qualifiers: 4 });
    expect(body).not.toHaveProperty("qualifierMode");
  });
});
