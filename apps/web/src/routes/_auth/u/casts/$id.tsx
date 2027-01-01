import { createFileRoute } from "@tanstack/react-router";

import { OrderTicketPage } from "@/components/casting/order-ticket";

export const Route = createFileRoute("/_auth/u/casts/$id")({
  component: OrderTicketRoute,
});

function OrderTicketRoute() {
  const { id } = Route.useParams();
  return <OrderTicketPage id={id} />;
}
