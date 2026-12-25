import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as OpsHooks from "@/lib/hooks/use-league-operations";
import { LeagueApiError } from "@/lib/hooks/use-leagues";

import { AddPlayerForm } from "../roster/add-player-form";
import { TeamsPanel } from "../roster/teams-panel";
import { GenerateScheduleForm } from "../schedule/generate-schedule-form";
import { SchedulePanel } from "../schedule/schedule-panel";
import { SessionForm } from "../schedule/session-form";
import {
  idleMutation,
  loaded,
  makeManagedLeague,
  makeMember,
  makeSession,
  makeTeam,
} from "./ops-fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const hooks = vi.hoisted(() => ({
  addMember: vi.fn(),
  addRoster: vi.fn(),
  create: vi.fn(),
  generate: vi.fn(),
  roster: vi.fn(),
  sessions: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/hooks/use-league-operations", async () => {
  const actual = await vi.importActual<typeof OpsHooks>(
    "@/lib/hooks/use-league-operations"
  );
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- vi.mock factories are hoisted and cannot see module scope.
  const noop = () => idleMutation(vi.fn());
  return {
    ...actual,
    useAddRosterMember: () => idleMutation(hooks.addRoster),
    useAddSub: noop,
    useAddTeamMember: () => idleMutation(hooks.addMember),
    useCreateSession: () => idleMutation(hooks.create),
    useCreateTeam: noop,
    useDeleteSession: noop,
    useDeleteTeam: noop,
    useGenerateSessions: () => idleMutation(hooks.generate),
    useLeagueRoster: () => hooks.roster(),
    useLeagueSessions: () => hooks.sessions(),
    useRemoveSub: noop,
    useRemoveTeamMember: noop,
    useStartSession: noop,
    useUpdateSession: () => idleMutation(hooks.update),
    useUpdateTeam: noop,
  };
});

beforeEach(() => {
  for (const fn of Object.values(hooks)) {
    fn.mockReset();
  }
});

afterEach(() => {
  cleanup();
});

const sessionRow = (id: string) => screen.getByTestId(`session-${id}`);

describe("add player form", () => {
  it("shows plain copy when the username isn't found", () => {
    hooks.addRoster.mockImplementation(
      (_body: unknown, options: { onError: (error: Error) => void }) =>
        options.onError(new LeagueApiError("nope", 404, "USER_NOT_FOUND"))
    );
    render(<AddPlayerForm allowPairs divisions={[]} leagueId="lg-1" />);
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "@ghost" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add player" }));

    expect(hooks.addRoster).toHaveBeenCalledWith(
      { divisionId: null, rating: null, username: "ghost" },
      expect.anything()
    );
    expect(screen.getByRole("alert").textContent).toMatch(
      /couldn't find a RallyCasts account/u
    );
  });

  it("adds a pair in team formats", () => {
    render(<AddPlayerForm allowPairs divisions={[]} leagueId="lg-1" />);
    fireEvent.click(screen.getByRole("button", { name: "A pair" }));
    fireEvent.change(screen.getByLabelText("Player 1 username"), {
      target: { value: "jane" },
    });
    fireEvent.change(screen.getByLabelText("Player 2 username"), {
      target: { value: "sam" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add pair" }));
    expect(hooks.addRoster).toHaveBeenCalledWith(
      expect.objectContaining({ partnerUsername: "sam", username: "jane" }),
      expect.anything()
    );
  });

  it("hides pair mode for singles leagues", () => {
    render(<AddPlayerForm allowPairs={false} divisions={[]} leagueId="lg-1" />);
    expect(screen.queryByRole("button", { name: "A pair" })).toBeNull();
    expect(screen.queryByLabelText("Plays as")).toBeNull();
  });
});

describe("teams panel", () => {
  it("disables adding a third starter to a full team", () => {
    const full = makeTeam({
      id: "t-full",
      starters: [
        ...makeTeam().starters,
        {
          displayName: "Sam Lee",
          image: null,
          rating: 3,
          userId: "u-2",
          username: "sam",
        },
      ],
    });
    const open = makeTeam({ id: "t-open", name: "Solo" });
    hooks.roster.mockReturnValue(
      loaded({
        counts: { activeMembers: 3, activeTeams: 2, subs: 0 },
        members: [makeMember()],
        teams: [full, open],
      })
    );
    render(<TeamsPanel league={makeManagedLeague()} />);

    const [fullAdd, openAdd] = screen.getAllByLabelText("Add player");
    expect((fullAdd as HTMLInputElement).disabled).toBe(true);
    expect((fullAdd as HTMLInputElement).placeholder).toBe("Team is full");
    expect((openAdd as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText("Full")).toBeTruthy();

    fireEvent.change(openAdd as HTMLElement, { target: { value: "@kim" } });
    const buttons = screen.getAllByRole("button", { name: "Add player" });
    fireEvent.click(buttons[1] as HTMLElement);
    expect(hooks.addMember).toHaveBeenCalledWith(
      { json: { username: "kim" }, teamId: "t-open" },
      expect.anything()
    );
  });
});

describe("schedule", () => {
  it("generate form sends count and skip dates", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T12:00:00.000Z"));
    render(
      <GenerateScheduleForm
        league={makeManagedLeague({ dayOfWeek: 2, startTime: "18:30" })}
        onDone={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText("How many sessions"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Starting from"), {
      target: { value: "2027-01-12" },
    });
    fireEvent.change(screen.getByLabelText("Skip dates (optional)"), {
      target: { value: "2027-02-16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate schedule" }));

    expect(hooks.generate).toHaveBeenCalledWith(
      {
        count: 10,
        dayOfWeek: 2,
        skipDates: ["2027-02-16"],
        startAt: "2027-01-12T18:00:00.000Z",
        startTime: "18:30",
      },
      expect.anything()
    );
    vi.useRealTimers();
  });

  it("keeps the first date on the chosen weekday", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Friday, Dec 25 2026.
    vi.setSystemTime(new Date("2026-12-25T18:00:00.000Z"));
    render(
      <GenerateScheduleForm
        league={makeManagedLeague({ dayOfWeek: 2 })}
        onDone={vi.fn()}
      />
    );
    const first = screen.getByLabelText("Starting from") as HTMLInputElement;
    expect(first.value).toBe("2026-12-29");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "1" } });
    expect(first.value).toBe("2026-12-28");
    vi.useRealTimers();
  });

  it("single session form posts scheduledAt in the league zone", () => {
    render(
      <SessionForm
        defaultTime="18:30"
        leagueId="lg-1"
        onDone={vi.fn()}
        timeZone="America/Chicago"
      />
    );
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2027-01-19" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add session" }));
    expect(hooks.create).toHaveBeenCalledWith(
      { scheduledAt: "2027-01-20T00:30:00.000Z", title: null },
      expect.anything()
    );
  });

  it("shows row actions that match each session status", () => {
    hooks.sessions.mockReturnValue(
      loaded({
        nextSession: null,
        sessions: [
          makeSession({ id: "s-sched", status: "scheduled" }),
          makeSession({
            id: "s-open",
            scheduledAt: "2027-01-20T00:30:00.000Z",
            status: "check_in",
            weekNumber: 2,
          }),
          makeSession({
            id: "s-done",
            scheduledAt: "2027-01-06T00:30:00.000Z",
            status: "completed",
            weekNumber: 0,
          }),
        ],
      })
    );
    render(<SchedulePanel league={makeManagedLeague()} />);

    const labels = (id: string) =>
      [...sessionRow(id).querySelectorAll("button, a")].map(
        (el) => el.textContent
      );

    expect(labels("s-sched")).toEqual([
      "Open check-in",
      "Start",
      "Edit",
      "Delete",
    ]);
    expect(labels("s-open")).toEqual([
      "Check-in desk",
      "Start",
      "Edit",
      "Cancel",
    ]);
    expect(labels("s-done")).toEqual([]);
    expect(sessionRow("s-done").textContent).toMatch(/Completed/u);

    fireEvent.click(
      screen.getAllByRole("button", { name: "Open check-in" })[0] as HTMLElement
    );
    expect(hooks.update).toHaveBeenCalledWith(
      { json: { status: "check_in" }, sessionId: "s-sched" },
      expect.anything()
    );
  });
});
