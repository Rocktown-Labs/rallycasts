import { createFileRoute } from "@tanstack/react-router";

import { OrganizerLeagueList } from "@/components/leagues/organizer/organizer-league-list";

export const Route = createFileRoute("/_auth/u/organizer/leagues/")({
  component: OrganizerLeagueList,
});
