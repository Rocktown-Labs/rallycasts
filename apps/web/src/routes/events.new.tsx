import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Legacy entry point: event creation lives in the organizer console now.
 * Static segments beat `/events/$id`, so this no longer renders an event
 * page for an event called "new".
 */
export const Route = createFileRoute("/events/new")({
  beforeLoad: () => {
    throw redirect({ replace: true, to: "/u/organizer/tournaments/new" });
  },
});
