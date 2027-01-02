import { createFileRoute } from "@tanstack/react-router";

import { RequestWizard } from "@/components/casting/request-wizard";

export const Route = createFileRoute("/_auth/u/casts/new")({
  component: RequestWizard,
});
