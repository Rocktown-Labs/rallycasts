import { createFileRoute } from "@tanstack/react-router";

import { PlayerCheckInPage } from "@/components/leagues/check-in/player-check-in-page";

interface PlayerCheckInSearch {
  src?: "link" | "qr";
}

const parsePlayerCheckInSearch = (
  search: Record<string, unknown>
): PlayerCheckInSearch => (search.src === "link" ? { src: "link" } : {});

export const Route = createFileRoute("/leagues/check-in/$token")({
  component: PlayerCheckInRoute,
  head: () => ({ meta: [{ title: "Check in | RallyCasts" }] }),
  validateSearch: parsePlayerCheckInSearch,
});

function PlayerCheckInRoute() {
  const { token } = Route.useParams();
  const { src } = Route.useSearch();
  return <PlayerCheckInPage source={src ?? "qr"} token={token} />;
}
