import { createFileRoute } from "@tanstack/react-router";

import { RosterPanel } from "@/components/leagues/roster/roster-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/roster")({
  component: OrganizerLeagueRoster,
});

function OrganizerLeagueRoster() {
  const { id } = Route.useParams();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? <RosterPanel league={data.league} /> : null;
}
