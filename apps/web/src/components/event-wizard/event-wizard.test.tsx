import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EventWizard } from "./event-wizard";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/components/places/place-search-picker", () => ({
  PlaceSearchPicker: ({ label }: { label: string }) => (
    <input aria-label={label} />
  ),
}));

vi.mock("@/lib/api-client", () => ({ apiClient: {} }));

vi.mock("@/lib/hooks", () => ({
  useMyOrganizations: () => ({
    data: {
      organizations: [
        {
          organization: { id: "org-edit", name: "Editor Club" },
          role: "editor",
        },
        { organization: { id: "org-a", name: "Alpha Club" }, role: "owner" },
        { organization: { id: "org-b", name: "Bravo Club" }, role: "admin" },
      ],
    },
    isPending: false,
  }),
  useProfile: () => ({ data: { isPlatformAdmin: false } }),
}));

afterEach(() => {
  cleanup();
});

const renderWizard = (requestedOrgId?: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EventWizard requestedOrgId={requestedOrgId} />
    </QueryClientProvider>
  );

describe("EventWizard", () => {
  it("shows all four live modes on Step 1", () => {
    renderWizard();
    for (const mode of ["Tournament", "League", "Open play", "Clinic"]) {
      expect(
        (screen.getByRole("button", { name: mode }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
    }
    expect(screen.queryByText(/coming soon/iu)).toBeNull();
  });

  it("auto-advances a preset to Step 2 with a way back", () => {
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /Saturday Knockout/u }));

    expect(screen.getByLabelText("Event name")).toBeTruthy();
    expect(screen.getByText(/preset/u).textContent).toContain(
      "Saturday Knockout"
    );
    fireEvent.click(screen.getByRole("button", { name: "Change format" }));
    expect(screen.getByRole("button", { name: "Tournament" })).toBeTruthy();
  });

  it("preselects the ?orgId club and never offers the editor's club", () => {
    renderWizard("org-b");
    fireEvent.click(
      screen.getByRole("button", { name: /8-Player Round Robin/u })
    );

    const bravo = screen.getByRole("button", { name: /Bravo Club/u });
    expect(bravo.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen
        .getByRole("button", { name: /Alpha Club/u })
        .getAttribute("aria-pressed")
    ).toBe("false");
    expect(screen.queryByText("Editor Club")).toBeNull();
    expect(screen.queryByText(/Just me/u)).toBeNull();
  });
});
