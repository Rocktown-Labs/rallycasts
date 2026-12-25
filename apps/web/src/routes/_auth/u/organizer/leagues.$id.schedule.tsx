import { createFileRoute } from "@tanstack/react-router";

import { SchedulePanel } from "@/components/leagues/schedule/schedule-panel";
import { useLeague } from "@/lib/hooks/use-leagues";

export const Route = createFileRoute("/_auth/u/organizer/leagues/$id/schedule")(
  { component: OrganizerLeagueSchedule }
);

function OrganizerLeagueSchedule() {
  const { id } = Route.useParams();
  // The league shell already loaded and error-handled this query.
  const { data } = useLeague(id);
  return data ? <SchedulePanel league={data.league} /> : null;
}
