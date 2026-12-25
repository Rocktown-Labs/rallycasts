import { createFileRoute, Outlet } from "@tanstack/react-router";

import { OrganizerLeagueShell } from "@/components/leagues/organizer/league-shell";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id")({
  component: OrganizerLeagueLayout,
});

function OrganizerLeagueLayout() {
  const { id } = Route.useParams();
  return (
    <OrganizerLeagueShell id={id}>
      <Outlet />
    </OrganizerLeagueShell>
  );
}
