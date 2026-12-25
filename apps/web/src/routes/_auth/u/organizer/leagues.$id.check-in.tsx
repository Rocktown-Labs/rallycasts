import { createFileRoute } from "@tanstack/react-router";

import { CheckInPanel } from "@/components/leagues/check-in/check-in-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

interface CheckInSearch {
  sessionId?: string;
}

const parseCheckInSearch = (search: Record<string, unknown>): CheckInSearch => {
  const sessionId =
    typeof search.sessionId === "string" ? search.sessionId.trim() : "";
  return sessionId ? { sessionId } : {};
};

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/check-in")(
  { component: OrganizerLeagueCheckIn, validateSearch: parseCheckInSearch }
);

function OrganizerLeagueCheckIn() {
  const { id } = Route.useParams();
  const { sessionId } = Route.useSearch();
  const navigate = Route.useNavigate();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? (
    <CheckInPanel
      league={data.league}
      onSelectSession={(next) =>
        navigate({ replace: true, search: { sessionId: next } })
      }
      sessionId={sessionId}
    />
  ) : null;
}
