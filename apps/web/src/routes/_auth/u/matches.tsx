import { createFileRoute } from "@tanstack/react-router";

import { MyMatchesPage } from "@/components/leagues/park/my-matches-page";

export const Route = createFileRoute("/_auth/u/matches")({
  component: MyMatchesPage,
});
