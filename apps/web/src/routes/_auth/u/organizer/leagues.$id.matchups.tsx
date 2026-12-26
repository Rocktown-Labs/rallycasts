import { createFileRoute } from "@tanstack/react-router";

import { MatchupsPanel } from "@/components/leagues/game-day/matchups-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

interface MatchupsSearch {
  sessionId?: string;
}

const parseMatchupsSearch = (
  search: Record<string, unknown>
): MatchupsSearch => {
  const sessionId =
    typeof search.sessionId === "string" ? search.sessionId.trim() : "";
  return sessionId ? { sessionId } : {};
};

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/matchups")(
  { component: OrganizerLeagueMatchups, validateSearch: parseMatchupsSearch }
);

function OrganizerLeagueMatchups() {
  const { id } = Route.useParams();
  const { sessionId } = Route.useSearch();
  const navigate = Route.useNavigate();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? (
    <MatchupsPanel
      league={data.league}
      onSelectSession={(next) =>
        navigate({ replace: true, search: { sessionId: next } })
      }
      sessionId={sessionId}
    />
  ) : null;
}
