import { createFileRoute } from "@tanstack/react-router";

import { OrganizerLeagueSettings } from "@/components/leagues/organizer/league-settings";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/settings")(
  {
    component: OrganizerLeagueSettingsRoute,
  }
);

function OrganizerLeagueSettingsRoute() {
  const { id } = Route.useParams();
  return <OrganizerLeagueSettings id={id} />;
}
