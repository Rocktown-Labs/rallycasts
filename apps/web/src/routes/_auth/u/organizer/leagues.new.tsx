import { createFileRoute } from "@tanstack/react-router";

import { LeagueWizard } from "@/components/leagues/wizard/league-wizard";

interface NewLeagueSearch {
  orgId?: string;
}

export const Route = createFileRoute("/_auth/u/organizer/leagues/new")({
  component: () => <NewLeaguePage />,
  validateSearch: (search: Record<string, unknown>): NewLeagueSearch =>
    typeof search.orgId === "string" && search.orgId.length > 0
      ? { orgId: search.orgId }
      : {},
});

const NewLeaguePage = () => {
  const { orgId } = Route.useSearch();
  return <LeagueWizard key={orgId ?? "default"} requestedOrgId={orgId} />;
};
