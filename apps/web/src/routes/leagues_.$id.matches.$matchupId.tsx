import { createFileRoute } from "@tanstack/react-router";

import { MatchDetailPage } from "@/components/leagues/park/match-detail-page";

interface MatchSearch {
  code?: string;
}

const parseMatchSearch = (search: Record<string, unknown>): MatchSearch => {
  const code = typeof search.code === "string" ? search.code.trim() : "";
  return code ? { code } : {};
};

export const Route = createFileRoute("/leagues_/$id/matches/$matchupId")({
  component: LeagueMatchRoute,
  validateSearch: parseMatchSearch,
});

function LeagueMatchRoute() {
  const { id, matchupId } = Route.useParams();
  const { code } = Route.useSearch();
  return <MatchDetailPage code={code} id={id} matchupId={matchupId} />;
}
