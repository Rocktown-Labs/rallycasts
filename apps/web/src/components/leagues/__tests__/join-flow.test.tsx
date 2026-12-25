import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as LeagueHooks from "@/lib/hooks/use-leagues";

import { PublicLeaguePage } from "../public/public-league-page";
import { makeDetail } from "./fixtures";

type LeagueHooksModule = typeof LeagueHooks;

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const hooks = vi.hoisted(() => ({
  joinCode: undefined as string | null | undefined,
  mutate: vi.fn(),
  publicLeague: vi.fn(),
}));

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
