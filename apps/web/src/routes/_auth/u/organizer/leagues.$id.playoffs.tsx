import { createFileRoute } from "@tanstack/react-router";

import { PlayoffsPanel } from "@/components/leagues/playoffs/playoffs-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/playoffs")(
  { component: OrganizerLeaguePlayoffs }
);

function OrganizerLeaguePlayoffs() {
  const { id } = Route.useParams();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? <PlayoffsPanel league={data.league} /> : null;
}
