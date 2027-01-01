import { cn } from "@rallycaststv/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight, MapPin, Plus, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { formatMoney } from "@/lib/active-mode";
import {
  ACTIVE_STATUSES,
  formatCourt,
  formatOrderLength,
  formatOrderWhen,
  ORDER_STATUS_LABEL,
  orderCode,
  orderModeShort,
  orderStatusTone,
} from "@/lib/casting-orders";
import type { CastingOrder } from "@/lib/casting-orders";
import { castingKeys, useCastingJobs } from "@/lib/hooks/use-casting-jobs";

export type CastingListFilter = "active" | "all" | "cancelled" | "completed";

type LegacyStatus = CastingListFilter | "approved" | "new" | "pending";

const FILTER_TABS: { filter: CastingListFilter; label: string }[] = [
  { filter: "all", label: "All" },
  { filter: "active", label: "Active" },
  { filter: "completed", label: "Completed" },
  { filter: "cancelled", label: "Cancelled" },
];

const isClosed = (status: CastingOrder["status"]) =>
  status === "cancelled" || status === "declined" || status === "failed";

const matchesFilter = (order: CastingOrder, filter: CastingListFilter) => {
  switch (filter) {
    case "active": {
      return ACTIVE_STATUSES.has(order.status);
    }
    case "completed": {
      return order.status === "completed";
    }
    case "cancelled": {
      return isClosed(order.status);
    }
    default: {
      return true;
    }
  }
};

const initialFilter = (status: LegacyStatus): CastingListFilter => {
  if (status === "completed") {
    return "completed";
  }
  if (status === "pending" || status === "approved") {
    return "active";
  }
  if (status === "new") {
    return "all";
  }
  return status;
};

const statusPillClass = (order: CastingOrder) => {
  const tone = orderStatusTone(order.status);
  if (tone === "done") {
    return "bg-primary/15 text-primary";
  }
  if (tone === "muted") {
    return "bg-muted text-muted-foreground";
  }
  return "bg-primary text-primary-foreground";
};

export function CastingOrdersPage({
  status = "all",
}: {
  status?: LegacyStatus;
}) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<CastingListFilter>(() =>
    initialFilter(status)
  );
  const jobs = useCastingJobs();
  const orders = jobs.data ?? [];

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (!checkout) {
      return;
    }
    if (checkout === "cast_success") {
      toast.success("Payment received. We're finding your caster.");
      void queryClient.invalidateQueries({ queryKey: castingKeys.all });
    } else if (checkout === "cast_cancel") {
      toast.message("Payment cancelled. Your order is waiting for you.");
    }
    params.delete("checkout");
    const rest = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${rest ? `?${rest}` : ""}`
    );
  }, [queryClient]);

  const visible = orders.filter((order) => matchesFilter(order, filter));
  const countFor = (tab: CastingListFilter) =>
    orders.filter((order) => matchesFilter(order, tab)).length;

  return (
    <main className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-primary text-xs font-semibold tracking-wide uppercase">
            Get recorded
          </p>
          <h1 className="mt-1 text-2xl font-bold md:text-3xl">
            Casting orders
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Track your caster, meet up at the court, then clip your footage.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            className="border-border bg-card hover:bg-muted inline-flex h-10 items-center rounded-lg border px-3 text-sm font-semibold"
            to="/u/profile/earn"
          >
            Caster hub
          </Link>
          <Link
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold"
            to="/u/casts/new"
          >
            <Plus className="size-4" />
            New request
          </Link>
        </div>
      </header>

      <div
        aria-label="Filter orders"
        className="border-border bg-card grid grid-cols-4 gap-1 rounded-xl border p-1"
        role="tablist"
      >
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.filter;
          const count = countFor(tab.filter);
          return (
            <button
              aria-selected={active}
              className={cn(
                "flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors sm:text-sm",
                active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted"
              )}
              key={tab.filter}
              onClick={() => setFilter(tab.filter)}
              role="tab"
              type="button"
            >
              {tab.label}
              {count > 0 ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                    active ? "bg-primary-foreground/15" : "bg-muted"
                  )}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {jobs.isLoading ? (
        <div className="space-y-2" data-testid="orders-loading">
          {[0, 1, 2].map((row) => (
            <div
              className="border-border bg-card h-28 animate-pulse rounded-xl border"
              key={row}
            />
          ))}
        </div>
      ) : null}

      {jobs.isError ? (
        <div className="border-border bg-card rounded-xl border p-5">
          <p className="font-semibold">Couldn&apos;t load your orders</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {jobs.error instanceof Error
              ? jobs.error.message
              : "Try again in a moment."}
          </p>
          <button
            className="bg-primary text-primary-foreground mt-3 h-9 rounded-lg px-3 text-sm font-semibold"
            onClick={() => void jobs.refetch()}
            type="button"
          >
            Try again
          </button>
        </div>
      ) : null}

      {!jobs.isLoading && !jobs.isError && visible.length === 0 ? (
        <div
          className="border-border bg-card rounded-xl border p-8 text-center"
          data-testid="orders-empty"
        >
          <span className="bg-primary/15 text-primary mx-auto flex size-11 items-center justify-center rounded-lg">
            <Video className="size-5" />
          </span>
          <p className="mt-3 font-semibold">
            {orders.length === 0
              ? "No casting orders yet"
              : "Nothing in this tab"}
          </p>
          <p className="text-muted-foreground mx-auto mt-1 max-w-sm text-sm">
            Book a caster at your park to record your match or live stream it.
            You&apos;ll get a ticket with a meet-up code.
          </p>
          <Link
            className="bg-primary text-primary-foreground hover:bg-primary/90 mt-4 inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold"
            to="/u/casts/new"
          >
            <Plus className="size-4" />
            Get recorded
          </Link>
        </div>
      ) : null}

      {visible.length > 0 ? (
        <ul className="space-y-2.5" data-testid="orders-list">
          {visible.map((order) => (
            <li key={order.id}>
              <Link
                className="border-border bg-card hover:border-primary/50 block rounded-xl border p-4 transition-colors"
                params={{ id: order.id }}
                to="/u/casts/$id"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm font-semibold tracking-wide">
                    {orderCode(order)}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[11px] font-semibold",
                      statusPillClass(order)
                    )}
                  >
                    {ORDER_STATUS_LABEL[order.status] ?? order.status}
                  </span>
                </div>
                <div className="mt-3 flex items-start gap-3">
                  <div className="min-w-0 flex-1 space-y-1 text-sm">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <MapPin className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="truncate">
                        {formatCourt(order)} · {orderModeShort(order)}
                      </span>
                    </p>
                    <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                      <CalendarClock className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {formatOrderWhen(order)} · {formatOrderLength(order)}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-base font-bold tabular-nums">
                      {formatMoney(order.priceCents ?? 0)}
                    </span>
                    <ChevronRight className="text-muted-foreground size-4" />
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}

/** Older route files still pass `status`; keep the alias for them. */
export const CastingRequestsPage = CastingOrdersPage;
