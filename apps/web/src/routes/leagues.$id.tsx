import { createFileRoute } from "@tanstack/react-router";

import type { CheckoutReturn } from "@/components/leagues/public/join-league-panel";
import { PublicLeaguePage } from "@/components/leagues/public/public-league-page";

interface LeagueSearch {
  checkout?: CheckoutReturn;
  code?: string;
}

const parseLeagueSearch = (search: Record<string, unknown>): LeagueSearch => {
  const code = typeof search.code === "string" ? search.code.trim() : "";
  const result: LeagueSearch = code ? { code } : {};
  if (search.checkout === "success" || search.checkout === "cancel") {
    result.checkout = search.checkout;
  }
  return result;
};

export const Route = createFileRoute("/leagues/$id")({
  component: PublicLeagueRoute,
  validateSearch: parseLeagueSearch,
});

function PublicLeagueRoute() {
  const { id } = Route.useParams();
  const { checkout, code } = Route.useSearch();
  return <PublicLeaguePage checkout={checkout} code={code} id={id} />;
}
