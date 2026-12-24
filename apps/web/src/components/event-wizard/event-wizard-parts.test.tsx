import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CapacityPicker } from "./capacity-picker";
import { CourtChips } from "./court-chips";
import { HostPicker } from "./host-picker";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

afterEach(() => {
  cleanup();
});

const CapacityHarness = ({
  allowUnlimited = false,
  initial = "16",
}: {
  allowUnlimited?: boolean;
  initial?: string;
}) => {
  const [value, setValue] = useState(initial);
  const [unlimited, setUnlimited] = useState(false);
  return (
    <CapacityPicker
      allowUnlimited={allowUnlimited}
      bracketType={allowUnlimited ? null : "single_elimination"}
      onChange={setValue}
      onUnlimitedChange={setUnlimited}
      unlimited={unlimited}
      value={value}
    />
  );
};

describe("CapacityPicker", () => {
  it("shows bye math for 24 players and accepts 256", () => {
    render(<CapacityHarness />);
    const input = screen.getByLabelText("Player capacity");

    fireEvent.change(input, { target: { value: "24" } });
    expect(screen.getByTestId("wizard-bracket-math").textContent).toContain(
      "8 first-round byes"
    );

    fireEvent.change(input, { target: { value: "256" } });
    expect((input as HTMLInputElement).value).toBe("256");
    expect(screen.getByTestId("wizard-bracket-math").textContent).toContain(
      "255 matches"
    );
  });

  it("steps from presets and never drops below 2", () => {
    render(<CapacityHarness initial="2" />);
    expect(
      (screen.getByLabelText("Fewer players") as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^128/u }));
    fireEvent.click(screen.getByLabelText("More players"));
    expect(
      (screen.getByLabelText("Player capacity") as HTMLInputElement).value
    ).toBe("129");
  });

  it("offers No limit for open play and clinics", () => {
    render(<CapacityHarness allowUnlimited />);
    fireEvent.click(screen.getByLabelText("No limit"));
    expect(screen.getByText("Unlimited: anyone can register.")).toBeTruthy();
    expect(
      (screen.getByLabelText("Player capacity") as HTMLInputElement).disabled
    ).toBe(true);
  });
});

const CourtHarness = ({
  onLabels,
}: {
  onLabels: (labels: string[]) => void;
}) => {
  const [labels, setLabels] = useState(["Court 1", "Court 2"]);
  return (
    <CourtChips
      labels={labels}
      onChange={(next) => {
        setLabels(next);
        onLabels(next);
      }}
    />
  );
};

describe("CourtChips", () => {
  it("renames with Enter and cancels with Escape", () => {
    const onLabels = vi.fn();
    render(<CourtHarness onLabels={onLabels} />);

    fireEvent.click(screen.getByRole("button", { name: "Court 1" }));
    const rename = screen.getByLabelText("Rename Court 1");
    fireEvent.change(rename, { target: { value: "Center Court" } });
    fireEvent.keyDown(rename, { key: "Enter" });
    expect(onLabels).toHaveBeenLastCalledWith(["Center Court", "Court 2"]);

    fireEvent.click(screen.getByRole("button", { name: "Court 2" }));
    const second = screen.getByLabelText("Rename Court 2");
    fireEvent.change(second, { target: { value: "Ignored" } });
    fireEvent.keyDown(second, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Court 2" })).toBeTruthy();
    expect(onLabels).toHaveBeenCalledTimes(1);
  });

  it("keeps a duplicate rename open and reverts it on blur", () => {
    const onLabels = vi.fn();
    render(<CourtHarness onLabels={onLabels} />);

    fireEvent.click(screen.getByRole("button", { name: "Court 2" }));
    const rename = screen.getByLabelText("Rename Court 2");
    fireEvent.change(rename, { target: { value: "court 1" } });
    fireEvent.keyDown(rename, { key: "Enter" });
    expect(rename.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("That court name is already used.")).toBeTruthy();
    fireEvent.blur(rename);
    expect(onLabels).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Court 2" })).toBeTruthy();
  });

  it("adds and removes courts", () => {
    const onLabels = vi.fn();
    render(<CourtHarness onLabels={onLabels} />);

    fireEvent.click(screen.getByLabelText("Add a court"));
    expect(onLabels).toHaveBeenLastCalledWith([
      "Court 1",
      "Court 2",
      "Court 3",
    ]);
    fireEvent.click(screen.getByLabelText("Remove Court 1"));
    expect(onLabels).toHaveBeenLastCalledWith(["Court 2", "Court 3"]);
  });
});

describe("HostPicker", () => {
  const memberships = [
    {
      organization: {
        city: "Austin",
        id: "org-1",
        name: "Austin Picklers",
        state: "TX",
        stripeOnboardingStatus: "complete",
      },
      role: "owner",
    },
    {
      organization: { id: "org-2", name: "Dink Club" },
      role: "admin",
    },
  ];

  it("gates users without a club and offers no personal option", () => {
    render(
      <HostPicker
        isPlatformAdmin={false}
        loading={false}
        memberships={[]}
        onChange={vi.fn()}
        value=""
      />
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "You need an organization to host events"
    );
    expect(
      screen.getByRole("link", { name: "Create an organization" })
    ).toHaveProperty(
      "href",
      expect.stringContaining("/u/organizer/organizations")
    );
    expect(screen.queryByText(/Just me/u)).toBeNull();
  });

  it("renders club cards with payout status and selects one", () => {
    const onChange = vi.fn();
    render(
      <HostPicker
        isPlatformAdmin={false}
        loading={false}
        memberships={memberships}
        onChange={onChange}
        value="org-1"
      />
    );
    const austin = screen.getByRole("button", { name: /Austin Picklers/u });
    expect(austin.getAttribute("aria-pressed")).toBe("true");
    expect(austin.textContent).toContain("Owner · Austin, TX");
    expect(austin.textContent).toContain("Payouts ready");
    expect(screen.queryByText("RallyCasts (official)")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Dink Club/u }));
    expect(onChange).toHaveBeenCalledWith("org-2");
  });

  it("adds the official RallyCasts host for platform admins", () => {
    render(
      <HostPicker
        isPlatformAdmin
        loading={false}
        memberships={[]}
        onChange={vi.fn()}
        value=""
      />
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("RallyCasts (official)")).toBeTruthy();
  });
});
