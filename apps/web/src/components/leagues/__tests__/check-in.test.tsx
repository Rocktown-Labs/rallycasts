import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as OpsHooks from "@/lib/hooks/use-league-operations";
import { LeagueApiError } from "@/lib/hooks/use-leagues";

import { CheckInList, SortToggle } from "../check-in/check-in-list";
import {
  INVALID_LINK_COPY,
  NOT_ON_ROSTER_COPY,
  PlayerCheckInPage,
} from "../check-in/player-check-in-page";
import { QrCodeCard } from "../check-in/qr-code-card";
import {
  idleMutation,
  loaded,
  makeParticipant,
  makePlayerCheckIn,
  makeSession,
} from "./ops-fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    search,
    to,
  }: {
    children: ReactNode;
    search?: { redirect?: string };
    to: string;
  }) => (
    <a href={search?.redirect ? `${to}?redirect=${search.redirect}` : to}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const hooks = vi.hoisted(() => ({
  detail: vi.fn(),
  issue: vi.fn(),
  submit: vi.fn(),
  submitState: { error: null as unknown, isPending: false },
  tap: vi.fn(),
  token: vi.fn(),
  update: vi.fn(),
  withdraw: vi.fn(),
}));

vi.mock("@/lib/hooks/use-league-operations", async () => {
  const actual = await vi.importActual<typeof OpsHooks>(
    "@/lib/hooks/use-league-operations"
  );
  return {
    ...actual,
    useCheckInTokenForSession: () => hooks.token(),
    useIssueCheckInToken: () => idleMutation(hooks.issue),
    usePlayerCheckIn: () => hooks.detail(),
    useRevokeCheckInToken: () => idleMutation(vi.fn()),
    useSubmitPlayerCheckIn: () => ({
      ...hooks.submitState,
      mutate: hooks.submit,
    }),
    useTapCheckIn: () => idleMutation(hooks.tap),
    useUpdateCheckIn: () => idleMutation(hooks.update),
    useWithdrawCheckIn: () => idleMutation(hooks.withdraw),
  };
});

beforeEach(() => {
  for (const fn of [
    hooks.detail,
    hooks.issue,
    hooks.submit,
    hooks.tap,
    hooks.token,
    hooks.update,
    hooks.withdraw,
  ]) {
    fn.mockReset();
  }
  hooks.submitState = { error: null, isPending: false };
});

afterEach(() => {
  cleanup();
});

describe("check-in desk", () => {
  it("sort toggle offers Standing, Rating, Name", () => {
    const onChange = vi.fn();
    render(<SortToggle onChange={onChange} value="standing" />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Standing",
      "Rating",
      "Name",
    ]);
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Rating" }));
    expect(onChange).toHaveBeenCalledWith("rating");
  });

  it("taps a player in and lets the organizer play a late arrival now", () => {
    render(
      <CheckInList
        currentRound={2}
        leagueId="lg-1"
        participants={[
          makeParticipant(),
          makeParticipant({
            availableFromRound: 3,
            checkedIn: true,
            displayName: "Sam Lee",
            late: true,
            method: "qr",
            status: "checked_in",
            userId: "u-2",
          }),
        ]}
        sessionId="s-1"
        sort="name"
      />
    );

    const absent = screen.getByTestId("participant-u-1");
    fireEvent.click(absent.querySelector("button") as HTMLButtonElement);
    expect(hooks.tap).toHaveBeenCalledWith(
      { sessionId: "s-1", userId: "u-1" },
      expect.anything()
    );

    const late = screen.getByTestId("participant-u-2");
    expect(late.textContent).toMatch(/Late · joins Round 3/u);
    fireEvent.click(screen.getByRole("button", { name: "Play now" }));
    expect(hooks.update).toHaveBeenCalledWith(
      { json: { playNow: true }, sessionId: "s-1", userId: "u-2" },
      expect.anything()
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Undo check-in for Sam Lee" })
    );
    expect(hooks.withdraw).toHaveBeenCalledWith(
      { sessionId: "s-1", userId: "u-2" },
      expect.anything()
    );
  });

  it("shows a closed session's list without desk actions", () => {
    render(
      <CheckInList
        currentRound={4}
        leagueId="lg-1"
        participants={[makeParticipant()]}
        readOnly
        sessionId="s-1"
        sort="name"
      />
    );
    expect(screen.getByTestId("participant-u-1").textContent).toMatch(
      /Not here yet/u
    );
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("draws the QR code on the device inside a white plate", () => {
    hooks.token.mockReturnValue(
      loaded({
        expiresAt: "2027-01-13T05:00:00.000Z",
        path: "/leagues/check-in/tok123",
        token: "tok123",
      })
    );
    render(
      <QrCodeCard
        leagueId="lg-1"
        session={makeSession({ checkInTokenActive: true, status: "check_in" })}
        timeZone="America/Chicago"
      />
    );
    const plate = screen.getByTestId("qr-plate");
    expect(plate.className).toMatch(/\bbg-white\b/u);
    const img = plate.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml/u);
    expect(screen.getByText(/\/leagues\/check-in\/tok123$/u)).toBeTruthy();
  });

  it("hides the QR code for closed sessions", () => {
    hooks.token.mockReturnValue(loaded(null));
    const { container } = render(
      <QrCodeCard
        leagueId="lg-1"
        session={makeSession({ status: "completed" })}
        timeZone="UTC"
      />
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("player check-in page", () => {
  it("asks signed-out players to sign in and come back", () => {
    hooks.detail.mockReturnValue(
      loaded(makePlayerCheckIn({}, { authenticated: false }))
    );
    render(<PlayerCheckInPage token="tok123" />);
    const link = screen.getByRole("link", { name: "Sign in to check in" });
    expect(link.getAttribute("href")).toBe(
      "/login?redirect=/leagues/check-in/tok123"
    );
    expect(hooks.submit).not.toHaveBeenCalled();
  });

  it("shows plain copy for an expired link", () => {
    hooks.detail.mockReturnValue({
      ...loaded(null),
      error: new LeagueApiError("expired", 410, "CHECK_IN_TOKEN_EXPIRED"),
    });
    render(<PlayerCheckInPage token="old" />);
    expect(screen.getByText(INVALID_LINK_COPY)).toBeTruthy();
  });

  it("explains when the player isn't on the roster", () => {
    hooks.detail.mockReturnValue(
      loaded(makePlayerCheckIn({}, { rosterStatus: "none" }))
    );
    render(<PlayerCheckInPage token="tok123" />);
    expect(screen.getByText(NOT_ON_ROSTER_COPY)).toBeTruthy();
    expect(hooks.submit).not.toHaveBeenCalled();
  });

  it("checks an eligible player in once, automatically", () => {
    hooks.detail.mockReturnValue(loaded(makePlayerCheckIn()));
    const { rerender } = render(<PlayerCheckInPage token="tok123" />);
    rerender(<PlayerCheckInPage token="tok123" />);
    expect(hooks.submit).toHaveBeenCalledTimes(1);
    expect(hooks.submit).toHaveBeenCalledWith("qr");
  });

  it("tells a late arrival which round they join", () => {
    hooks.detail.mockReturnValue(
      loaded(
        makePlayerCheckIn(
          {},
          {
            checkIn: {
              availableFromRound: 3,
              late: true,
              status: "checked_in",
            } as never,
          }
        )
      )
    );
    render(<PlayerCheckInPage token="tok123" />);
    expect(screen.getByText("You're checked in")).toBeTruthy();
    expect(screen.getByText(/you'll join Round 3/u)).toBeTruthy();
    expect(hooks.submit).not.toHaveBeenCalled();
  });
});
