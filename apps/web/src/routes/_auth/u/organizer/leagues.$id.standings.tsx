import { createFileRoute } from "@tanstack/react-router";

import { StandingsPanel } from "@/components/leagues/standings/standings-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

export const Route = createFileRoute(
  "/_auth/u/organizer/leagues/$id/standings"
)({ component: OrganizerLeagueStandings });

function OrganizerLeagueStandings() {
  const { id } = Route.useParams();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? <StandingsPanel league={data.league} /> : null;
}
