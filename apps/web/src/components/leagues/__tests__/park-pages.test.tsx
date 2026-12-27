import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GameDayHooks from "@/lib/hooks/use-game-day";
import type * as LeagueHooks from "@/lib/hooks/use-leagues";

import { MatchDetailPage } from "../park/match-detail-page";
import { MyMatchesPage } from "../park/my-matches-page";
import { makeDetail } from "./fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    search,
    to,
  }: {
    children: ReactNode;
    search?: { code?: string };
    to: string;
  }) => (
    <a href={search?.code ? `${to}?code=${search.code}` : to}>{children}</a>
  ),
}));

const mutation = vi.hoisted(() => (mutate: () => void) => ({
  error: null,
  isPending: false,
  mutate,
}));

const hooks = vi.hoisted(() => ({
  attach: vi.fn(),
  board: vi.fn(),
  dispute: vi.fn(),
  myMatchups: vi.fn(),
  publicLeague: vi.fn(),
  remove: vi.fn(),
  schedule: vi.fn(),
  score: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u-me" } } }) },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

vi.mock("@/lib/hooks/use-videos", () => ({
  useMyVideos: () => ({
    data: { videos: [{ id: "v-1", title: "Sunday match" }] },
    isPending: false,
  }),
}));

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
    useAttachMatchupVideo: () => mutation(hooks.attach),
    useDisputeMatchup: () => mutation(hooks.dispute),
    useLeagueBoard: (...args: unknown[]) => hooks.board(...args),
    useMyMatchups: (status: string) => hooks.myMatchups(status),
    useRemoveMatchupVideo: () => mutation(hooks.remove),
    useScheduleMatchup: () => mutation(hooks.schedule),
    useScoreMatchup: () => mutation(hooks.score),
  };
});

const loaded = (data: unknown) => ({
  data,
  error: null,
  isPending: false,
  isSuccess: true,
  refetch: vi.fn(),
});

const player = (userId: string, displayName: string) => ({
  displayName,
  image: null,
  isSub: false,
  subForUserId: null,
  userId,
  username: null,
});

const match = (overrides: Record<string, unknown> = {}) => ({
  canDispute: false,
  canSchedule: true,
  canScore: true,
  castingJobId: null,
  dueAt: "2099-01-10T05:59:00.000Z",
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
  status: "scheduled",
  video: null,
  weekNumber: 2,
  winnerSide: null,
  ...overrides,
});

const boardWith = (matchup: ReturnType<typeof match>) =>
  loaded({
    matchups: [matchup],
    weeks: [
      {
        dueAt: matchup.dueAt,
        matchups: [matchup],
        sessionId: "s-2",
        status: "active",
        weekNumber: 2,
      },
    ],
  });

beforeEach(() => {
  for (const mock of Object.values(hooks)) {
    mock.mockReset();
  }
  hooks.publicLeague.mockReturnValue(
    loaded(makeDetail({}, { operationMode: "autonomous" }))
  );
});

afterEach(() => {
  cleanup();
});

describe("My matches", () => {
  it("lists open matches with the opponent and switches tabs", () => {
    hooks.myMatchups.mockImplementation((status: string) =>
      loaded({
        matchups:
          status === "open"
            ? [{ ...match(), leagueId: "lg-1", leagueName: "Park Ladder" }]
            : [],
      })
    );
    render(<MyMatchesPage />);

    expect(screen.getByText("Park Ladder · Week 2")).toBeTruthy();
    expect(screen.getByText("Pat")).toBeTruthy();
    expect(screen.getByText(/^Due in /u)).toBeTruthy();
    expect(screen.queryByText(/left$/u)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Done" }));
    expect(hooks.myMatchups).toHaveBeenLastCalledWith("done");
    expect(screen.getByText("No finished matches yet.")).toBeTruthy();
  });
});

describe("My matches links", () => {
  it("carries the league invite code onto the match link", () => {
    hooks.myMatchups.mockImplementation((status: string) =>
      loaded({
        matchups:
          status === "open"
            ? [
                {
                  ...match(),
                  joinCode: "JOIN42",
                  leagueId: "lg-1",
                  leagueName: "Park Ladder",
                },
              ]
            : [],
      })
    );
    render(<MyMatchesPage />);
    expect(
      screen.getByRole("link", { name: /Park Ladder/u }).getAttribute("href")
    ).toBe("/leagues/$id/matches/$matchupId?code=JOIN42");
  });

  it("leaves public league links without a code", () => {
    hooks.myMatchups.mockImplementation((status: string) =>
      loaded({
        matchups:
          status === "open"
            ? [
                {
                  ...match(),
                  joinCode: null,
                  leagueId: "lg-1",
                  leagueName: "Park Ladder",
                },
              ]
            : [],
      })
    );
    render(<MyMatchesPage />);
    expect(
      screen.getByRole("link", { name: /Park Ladder/u }).getAttribute("href")
    ).toBe("/leagues/$id/matches/$matchupId");
  });
});

describe("Match detail", () => {
  it("shows the forfeit winner when no games were played", () => {
    hooks.board.mockReturnValue(
      boardWith(match({ canScore: false, status: "forfeit", winnerSide: "b" }))
    );
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);
    expect(screen.getByText(/Pat won by forfeit/u)).toBeTruthy();
  });

  it("offers Remove only on the viewer's own video", () => {
    hooks.board.mockReturnValue(
      boardWith(match({ video: { id: "v-1", status: "ready" } }))
    );
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
    cleanup();

    hooks.board.mockReturnValue(
      boardWith(match({ video: { id: "v-other", status: "ready" } }))
    );
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);
    expect(screen.getByText("Watch video")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("shows a Plays on Game Day card for staffed leagues without the board", () => {
    hooks.publicLeague.mockReturnValue(loaded(makeDetail()));
    hooks.board.mockReturnValue({ data: undefined, isPending: true });
    render(<MatchDetailPage code="JOIN42" id="lg-1" matchupId="m-1" />);
    expect(screen.getByText("Plays on Game Day")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the league" })).toBeTruthy();
    expect(hooks.board).toHaveBeenLastCalledWith("lg-1", "JOIN42", false);
  });

  it("falls back to the Game Day card when the board has no weeks", () => {
    hooks.board.mockReturnValue(loaded({ matchups: [] }));
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);
    expect(screen.getByText("Plays on Game Day")).toBeTruthy();
  });

  it("keeps the invite code for private leagues", () => {
    hooks.board.mockReturnValue(boardWith(match()));
    render(<MatchDetailPage code="JOIN42" id="lg-1" matchupId="m-1" />);
    expect(hooks.publicLeague).toHaveBeenLastCalledWith("lg-1", "JOIN42");
    expect(hooks.board).toHaveBeenLastCalledWith("lg-1", "JOIN42", true);
  });

  it("lets a player send a time, a score and a video", () => {
    hooks.board.mockReturnValue(boardWith(match()));
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);

    expect(screen.getByText("Week 2 match")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send score" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add video" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dispute score" })).toBeNull();
  });

  it("sends a dispute with the reason", () => {
    hooks.board.mockReturnValue(
      boardWith(
        match({
          canDispute: true,
          canScore: false,
          games: [{ a: 9, b: 11 }],
          status: "completed",
        })
      )
    );
    render(<MatchDetailPage id="lg-1" matchupId="m-1" />);

    expect(screen.getByText("9-11")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What's wrong with the score?"), {
      target: { value: "We won game 1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Dispute score" }));
    expect(hooks.dispute).toHaveBeenCalledWith(
      { matchupId: "m-1", reason: "We won game 1" },
      expect.any(Object)
    );
  });

  it("shows a way back when the match is gone", () => {
    hooks.board.mockReturnValue(boardWith(match()));
    render(<MatchDetailPage id="lg-1" matchupId="missing" />);

    expect(screen.getByText("Back to the league")).toBeTruthy();
  });
});
