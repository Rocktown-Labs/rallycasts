import { casterPayoutCents, type CastingJob, type CastingJobStatus } from "@/lib/casting";

/**
 * The caster side of RallyCasts, shared by the app's Caster hub (/u/caster)
 * and the web page at /u/profile/earn. One read from
 * GET /casting-jobs/caster/hub returns offers, assigned jobs and earnings.
 */

export type CasterStatus = "active" | "paused" | "pending" | "suspended";

export interface CasterJob extends CastingJob {
  paidOutAt?: string | null;
  payoutCents: number;
}

export interface CasterOffer {
  distanceMiles?: number | null;
  expiresAt?: string | null;
  job: CasterJob;
  offerId: string;
}

export interface CasterHub {
  caster: {
    displayName?: string | null;
    hourlyRateCents: number;
    online?: boolean;
    payoutsReady: boolean;
    serviceRadiusMiles: number;
    status: CasterStatus;
  } | null;
  earnings?: {
    completedJobs: number;
    paidOutCents: number;
    pendingCents: number;
    upcomingJobs: number;
  };
  jobs?: CasterJob[];
  offers?: CasterOffer[];
}

/** The one button a caster sees on an assigned job, in on-site order. */
const NEXT_STEP: Partial<Record<CastingJobStatus, { label: string; status: CastingJobStatus }>> = {
  accepted: { label: "On my way", status: "en_route" },
  en_route: { label: "I'm at the court", status: "arrived" },
  arrived: { label: "Start recording", status: "recording" },
  recording: { label: "Finish and upload", status: "uploading" },
  uploading: { label: "Mark job complete", status: "completed" },
};

export const nextCasterStep = (status: CastingJobStatus) => NEXT_STEP[status] ?? null;

export const isActiveCasterJob = (job: CasterJob) => nextCasterStep(job.status) !== null;

/** Plain status copy for the top of the hub. */
export const casterStatusCopy = (caster: NonNullable<CasterHub["caster"]>) => {
  if (caster.status === "pending") {
    return "Application under review. We'll let you know when you're approved.";
  }
  if (caster.status === "paused" || caster.status === "suspended") {
    return "Your caster profile is paused, so no new offers come in.";
  }
  if (!caster.payoutsReady) {
    return "Set up payouts to claim paid jobs.";
  }
  return "You're live for offers nearby.";
};

/** Offers the caster can accept right now (paid jobs need payouts set up). */
export const canAcceptOffer = (hub: CasterHub, offer: CasterOffer) =>
  hub.caster?.status === "active" &&
  (hub.caster.payoutsReady || !offer.job.priceCents);

/** Status chip on the caster's own jobs, worded for the caster, not the player. */
const CASTER_JOB_LABEL: Partial<Record<CastingJobStatus, string>> = {
  accepted: "Booked",
  en_route: "On the way",
  arrived: "On site",
  cancelled: "Cancelled",
  completed: "Delivered",
  failed: "Didn't finish",
  recording: "Recording",
  uploading: "Uploading",
};

export const casterJobLabel = (status: CastingJobStatus) => CASTER_JOB_LABEL[status] ?? "Offered";

export const casterOfferPayoutCents = (job: Pick<CasterJob, "payoutCents" | "priceCents" | "tipCents">) => {
  if (job.payoutCents > 0) {
    return job.payoutCents;
  }
  return casterPayoutCents(job.priceCents ?? 0, job.tipCents ?? 0);
};
