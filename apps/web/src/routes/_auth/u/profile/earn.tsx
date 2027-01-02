import { Button } from "@rallycaststv/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  DollarSign,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";

import ProfileTabs from "@/components/profile/profile-tabs";
import { EmptyState, StatCard } from "@/components/rally/cards";
import { formatMoney } from "@/lib/active-mode";
import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/hooks/api";
import { formatDateAndTime } from "@/lib/time-format";

export const Route = createFileRoute("/_auth/u/profile/earn")({
  component: EarnPage,
});

type JobStatus =
  | "accepted"
  | "arrived"
  | "cancelled"
  | "completed"
  | "declined"
  | "draft"
  | "failed"
  | "offered"
  | "recording"
  | "requested"
  | "uploading";

interface HubJob {
  courtLabel?: string | null;
  id: string;
  payoutCents: number;
  priceCents?: number | null;
  requestedHours: number;
  startsAt: string;
  status: JobStatus;
}

interface Hub {
  caster: {
    hourlyRateCents: number;
    payoutsReady: boolean;
    serviceRadiusMiles: number;
    status: "active" | "paused" | "pending" | "suspended";
  } | null;
  earnings?: {
    completedJobs: number;
    paidOutCents: number;
    pendingCents: number;
    upcomingJobs: number;
  };
  jobs?: HubJob[];
  offers?: { distanceMiles?: number | null; job: HubJob; offerId: string }[];
}

type StepStatus = "arrived" | "completed" | "recording" | "uploading";

/** The one step a caster takes next on an assigned job, same as the app. */
const NEXT_STEP: Partial<
  Record<JobStatus, { label: string; status: StepStatus }>
> = {
  accepted: { label: "I'm at the court", status: "arrived" },
  arrived: { label: "Start recording", status: "recording" },
  recording: { label: "Done recording, uploading", status: "uploading" },
  uploading: { label: "Mark job complete", status: "completed" },
};

const STATUS_LABEL: Record<JobStatus, string> = {
  accepted: "Booked",
  arrived: "On site",
  cancelled: "Cancelled",
  completed: "Completed",
  declined: "Declined",
  draft: "Draft",
  failed: "Failed",
  offered: "Offered",
  recording: "Recording",
  requested: "Requested",
  uploading: "Uploading",
};

const statusCopy = (caster: NonNullable<Hub["caster"]>) => {
  if (caster.status === "pending") {
    return "Application under review. We'll let you know when you're approved.";
  }
  if (caster.status !== "active") {
    return "Your caster profile is paused, so no new offers come in.";
  }
  if (!caster.payoutsReady) {
    return "Set up payouts to claim paid jobs.";
  }
  return "You're live for offers nearby.";
};

const HUB_KEY = ["casting-jobs", "caster-hub"];
const onError = (error: Error) => toast.error(error.message);
const castingApi = apiClient.api.v1["casting-jobs"];

function EarnPage() {
  const queryClient = useQueryClient();
  const hub = useQuery({
    queryFn: () => readApiJson<Hub>(castingApi.caster.hub.$get()),
    queryKey: HUB_KEY,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });

  const respond = useMutation({
    mutationFn: (input: {
      id: string;
      offerId: string;
      status: "accepted" | "declined";
    }) =>
      readApiJson(
        castingApi[":id"].offers[":offerId"].respond.$post({
          json: { status: input.status },
          param: { id: input.id, offerId: input.offerId },
        })
      ),
    onError,
    onSuccess: (_data, input) => {
      toast.success(
        input.status === "accepted" ? "Job claimed" : "Offer passed"
      );
      refresh();
    },
  });
  const advance = useMutation({
    mutationFn: (input: { id: string; status: StepStatus }) =>
      readApiJson(
        castingApi[":id"].status.$patch({
          json: { status: input.status },
          param: { id: input.id },
        })
      ),
    onError,
    onSuccess: refresh,
  });
  const payouts = useMutation({
    mutationFn: () =>
      readApiJson<{ url: string }>(
        apiClient.api.v1.stripe.caster.payouts.setup.$post()
      ),
    onError,
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">Caster hub</h1>
      <ProfileTabs />
    </div>
  );

  if (hub.isPending) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        {header}
        <p className="text-muted-foreground">Loading your caster jobs...</p>
      </div>
    );
  }

  if (hub.isError) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        {header}
        <EmptyState
          title="Couldn't load your caster jobs"
          message={hub.error.message}
          action={
            <Button className="rounded-lg" onClick={() => hub.refetch()}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }

  const { caster, earnings, jobs = [], offers = [] } = hub.data;

  if (!caster) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        {header}
        <div className="border-border bg-card rounded-2xl border p-6">
          <h2 className="text-2xl font-bold">
            Turn your phone into a court-side studio.
          </h2>
          <p className="text-muted-foreground mt-3 max-w-2xl">
            Casters film matches for players nearby and get paid up front
            through RallyCasts. Apply once, then offers show up here and in the
            app.
          </p>
          <a
            href="https://rallycasts.com/casters"
            className="mt-6 inline-flex rounded-lg bg-[#005c23] px-4 py-2 text-sm font-semibold text-white"
            rel="noopener noreferrer"
            target="_blank"
          >
            Become a caster
          </a>
        </div>
      </div>
    );
  }

  const active = jobs.filter((job) => NEXT_STEP[job.status]);
  const history = jobs.filter((job) => !NEXT_STEP[job.status]);
  const canAccept = (job: HubJob) =>
    caster.status === "active" && (caster.payoutsReady || !job.priceCents);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {header}

      <div className="border-border bg-card flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5">
        <div>
          <p className="font-semibold">{statusCopy(caster)}</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {formatMoney(caster.hourlyRateCents)}/hr · within{" "}
            {caster.serviceRadiusMiles} miles
          </p>
        </div>
        {caster.payoutsReady ? (
          <span className="rounded-full bg-[#005c23] px-3 py-1 text-xs font-semibold text-white">
            Payouts ready
          </span>
        ) : (
          <Button
            className="rounded-lg"
            disabled={payouts.isPending}
            onClick={() => payouts.mutate()}
          >
            {payouts.isPending ? "Opening Stripe..." : "Set up payouts"}
          </Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<DollarSign className="size-5" />}
          label="Paid out"
          value={formatMoney(earnings?.paidOutCents ?? 0)}
        />
        <StatCard
          icon={<Clock className="size-5" />}
          label="On the way"
          value={formatMoney(earnings?.pendingCents ?? 0)}
        />
        <StatCard
          icon={<CheckCircle2 className="size-5" />}
          label="Jobs done"
          value={String(earnings?.completedJobs ?? 0)}
        />
        <StatCard
          icon={<Calendar className="size-5" />}
          label="Upcoming"
          value={String(earnings?.upcomingJobs ?? 0)}
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">New offers</h2>
        {offers.length === 0 ? (
          <EmptyState
            icon={<Camera className="size-5" />}
            title="No offers right now"
            message="When a player nearby books a caster, the offer shows up here."
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {offers.map(({ distanceMiles, job, offerId }) => (
              <div
                key={offerId}
                className="border-border bg-card rounded-xl border p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {job.courtLabel ?? "Court to be confirmed"}
                    </p>
                    <p className="text-muted-foreground mt-1 text-sm">
                      {formatDateAndTime(job.startsAt, { weekday: true })} ·{" "}
                      {job.requestedHours} hr
                    </p>
                    {distanceMiles === null ||
                    distanceMiles === undefined ? null : (
                      <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
                        <MapPin className="size-3" />
                        {distanceMiles.toFixed(1)} miles away
                      </p>
                    )}
                  </div>
                  <p className="text-lg font-bold">
                    {formatMoney(job.payoutCents)}
                  </p>
                </div>
                <div className="mt-4 flex gap-2">
                  <Button
                    className="rounded-lg"
                    disabled={!canAccept(job) || respond.isPending}
                    onClick={() =>
                      respond.mutate({
                        id: job.id,
                        offerId,
                        status: "accepted",
                      })
                    }
                  >
                    Accept
                  </Button>
                  <Button
                    className="rounded-lg"
                    variant="outline"
                    disabled={respond.isPending}
                    onClick={() =>
                      respond.mutate({
                        id: job.id,
                        offerId,
                        status: "declined",
                      })
                    }
                  >
                    Pass
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {active.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Your jobs</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {active.map((job) => {
              const step = NEXT_STEP[job.status];
              return (
                <div
                  key={job.id}
                  className="border-border bg-card rounded-xl border p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">
                        {job.courtLabel ?? "Court to be confirmed"}
                      </p>
                      <p className="text-muted-foreground mt-1 text-sm">
                        {formatDateAndTime(job.startsAt, { weekday: true })}
                      </p>
                    </div>
                    <span className="border-border rounded-full border px-3 py-1 text-xs font-semibold">
                      {STATUS_LABEL[job.status]}
                    </span>
                  </div>
                  {step ? (
                    <Button
                      className="mt-4 rounded-lg"
                      disabled={advance.isPending}
                      onClick={() =>
                        advance.mutate({ id: job.id, status: step.status })
                      }
                    >
                      {step.label}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {history.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">History</h2>
          <div className="border-border divide-border bg-card divide-y rounded-xl border">
            {history.map((job) => (
              <div
                key={job.id}
                className="flex items-center justify-between gap-3 p-4"
              >
                <div>
                  <p className="font-medium">
                    {job.courtLabel ?? "Casting job"}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {formatDateAndTime(job.startsAt)} ·{" "}
                    {STATUS_LABEL[job.status]}
                  </p>
                </div>
                <p className="font-semibold">{formatMoney(job.payoutCents)}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
