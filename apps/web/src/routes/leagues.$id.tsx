import { createFileRoute } from "@tanstack/react-router";

import { PublicLeaguePage } from "@/components/leagues/public/public-league-page";

interface LeagueSearch {
  code?: string;
}

const parseLeagueSearch = (search: Record<string, unknown>): LeagueSearch => {
  const code = typeof search.code === "string" ? search.code.trim() : "";
  return code ? { code } : {};
};

export const Route = createFileRoute("/leagues/$id")({
  component: PublicLeagueRoute,
  validateSearch: parseLeagueSearch,
});

function PublicLeagueRoute() {
  const { id } = Route.useParams();
  const { code } = Route.useSearch();
  return <PublicLeaguePage code={code} id={id} />;
}
