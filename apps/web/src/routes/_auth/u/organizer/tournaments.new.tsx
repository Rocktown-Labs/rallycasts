import { createFileRoute } from "@tanstack/react-router";

import { EventWizard } from "@/components/event-wizard/event-wizard";

interface NewEventSearch {
  orgId?: string;
}

export const Route = createFileRoute("/_auth/u/organizer/tournaments/new")({
  component: () => <NewEventPage />,
  validateSearch: (search: Record<string, unknown>): NewEventSearch =>
    typeof search.orgId === "string" && search.orgId.length > 0
      ? { orgId: search.orgId }
      : {},
});

const NewEventPage = () => {
  const { orgId } = Route.useSearch();
  return <EventWizard key={orgId ?? "default"} requestedOrgId={orgId} />;
};
