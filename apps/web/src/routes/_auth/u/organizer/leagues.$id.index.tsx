import { createFileRoute } from "@tanstack/react-router";

import { OrganizerLeagueOverview } from "@/components/leagues/organizer/league-overview";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/")({
  component: OrganizerLeagueOverviewRoute,
});

function OrganizerLeagueOverviewRoute() {
  const { id } = Route.useParams();
  return <OrganizerLeagueOverview id={id} />;
}
