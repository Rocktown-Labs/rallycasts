import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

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
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // Keep the Stripe return flag for this visit only: a reload or shared link
  // must not show "payment received" again.
  // oxlint-disable-next-line react/hook-use-state -- Read once on mount; never set again.
  const [checkout] = useState(search.checkout);
  useEffect(() => {
    if (search.checkout) {
      navigate({
        replace: true,
        search: search.code ? { code: search.code } : {},
      });
    }
  }, [navigate, search.checkout, search.code]);
  return <PublicLeaguePage checkout={checkout} code={search.code} id={id} />;
}
