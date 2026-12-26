import { createFileRoute } from "@tanstack/react-router";

import { MatchDetailPage } from "@/components/leagues/park/match-detail-page";

export const Route = createFileRoute("/leagues_/$id/matches/$matchupId")({
  component: LeagueMatchRoute,
});

function LeagueMatchRoute() {
  const { id, matchupId } = Route.useParams();
  return <MatchDetailPage id={id} matchupId={matchupId} />;
}
