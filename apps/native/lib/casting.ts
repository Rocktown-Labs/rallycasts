import {
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  casterPrice,
  formatMoney,
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_MAX_BLOCKS,
  type CasterPackage,
} from "@/lib/active-mode";

/**
 * Wave 1 on-demand casting requests on the phone.
 * Pricing: $25/hr (1–8 hrs) or $80 per 4-hr tournament block (1–3 blocks).
 * Caster receives 90% of base price + 100% of tip.
 */

export type CastingJobStatus =
  | "accepted"
  | "arrived"
  | "cancelled"
  | "completed"
  | "declined"
  | "draft"
  | "en_route"
  | "failed"
  | "offered"
  | "recording"
  | "requested"
  | "uploading";

export type CastingMode = "live" | "record";

export interface CancelPreview {
  cancellable: boolean;
  currency: string;
  feeCents: number;
  paidCents: number;
  refundCents: number;
  tripFeeApplies: boolean;
}

export interface CastingJobCasterInfo {
  bio?: string | null;
  displayName?: string | null;
  id?: string | null;
  image?: string | null;
  name?: string | null;
  rating?: number | null;
  videosRecorded?: number | null;
}

export interface CastingJob {
  applicationFeeCents?: number | null;
  cancellationFeeCents?: number | null;
  cancelledBy?: "caster" | "presence" | "requester" | null;
  cancelPreview?: CancelPreview | null;
  caster?: CastingJobCasterInfo | null;
  casterUserId?: string | null;
  chargedCents?: number | null;
  code?: string | null;
  courtLabel?: string | null;
  dispatchedAt?: string | null;
  endsAt?: string | null;
  enRouteAt?: string | null;
  extensionChargedCents?: number | null;
  extensionPaymentIntentId?: string | null;
  extensionRequestedAt?: string | null;
  extensionRequestedHours?: number | null;
  holdForArrival?: boolean | null;
  id: string;
  meetupCode?: string | null;
  metAt?: string | null;
  mode?: CastingMode | null;
  notes?: string | null;
  package?: CasterPackage | null;
  paymentStatus?: "paid" | "refunded" | "unpaid" | null;
  payoutCents?: number | null;
  presenceDeadlineAt?: string | null;
  priceCents?: number | null;
  rawVideoDurationSeconds?: number | null;
  rawVideoId?: string | null;
  rawVideoPlaybackId?: string | null;
  rawVideoReady?: boolean | null;
  rawVideoToken?: string | null;
  recordingStartedAt?: string | null;
  refundedCents?: number | null;
  reminderSentAt?: string | null;
  requestedHours: number;
  requesterName?: string | null;
  requesterUserId?: string | null;
  startsAt: string;
  status: CastingJobStatus;
  tipCents?: number | null;
  updatedAt?: string | null;
  venueId?: string | null;
  venueName?: string | null;
}

export const getDeliveredVideoId = (
  job: Pick<CastingJob, "rawVideoId" | "status"> | null | undefined
): string | null => {
  if (!job || job.status !== "completed") {
    return null;
  }
  const id = typeof job.rawVideoId === "string" ? job.rawVideoId.trim() : "";
  return id.length > 0 ? id : null;
};

export const computeRecordingElapsedSeconds = (
  job: Pick<CastingJob, "recordingStartedAt" | "status" | "updatedAt"> | null | undefined,
  fallbackStartMs: number | null,
  nowMs: number = Date.now()
): number => {
  if (!job || job.status !== "recording") {
    return 0;
  }
  const rawTimestamp = job.recordingStartedAt ?? job.updatedAt;
  const parsedMs = rawTimestamp ? Date.parse(rawTimestamp) : Number.NaN;
  const startMs = Number.isFinite(parsedMs) ? parsedMs : (fallbackStartMs ?? nowMs);
  return Math.max(0, Math.floor((nowMs - startMs) / 1000));
};

export type CastingTab = "all" | "approved" | "completed" | "pending";

export const CASTING_TABS: { key: CastingTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "completed", label: "Completed" },
];

const TAB_STATUSES: Record<Exclude<CastingTab, "all">, CastingJobStatus[]> = {
  approved: ["accepted", "en_route", "arrived", "recording", "uploading"],
  completed: ["completed"],
  pending: ["draft", "offered", "requested"],
};

export const filterCastingJobs = (jobs: CastingJob[], tab: CastingTab) =>
  tab === "all"
    ? jobs
    : jobs.filter((job) => TAB_STATUSES[tab].includes(job.status));

export const castingStatusLabel = (status: CastingJobStatus): string => {
  switch (status) {
    case "draft": {
      return "Draft";
    }
    case "requested": {
      return "Requested";
    }
    case "offered": {
      return "Finding a caster";
    }
    case "accepted": {
      return "Caster assigned";
    }
    case "en_route": {
      return "On the way";
    }
    case "arrived": {
      return "Caster is here";
    }
    case "recording": {
      return "Recording";
    }
    case "uploading": {
      return "Uploading";
    }
    case "completed": {
      return "Delivered";
    }
    case "cancelled": {
      return "Cancelled";
    }
    case "declined": {
      return "Declined";
    }
    case "failed": {
      return "Failed";
    }
  }
};

export const ORDER_TIMELINE_STEPS: {
  key: string;
  label: string;
  statuses: CastingJobStatus[];
}[] = [
  { key: "paid", label: "Paid", statuses: ["requested", "offered", "accepted", "en_route", "arrived", "recording", "uploading", "completed"] },
  { key: "finding", label: "Finding caster", statuses: ["offered", "accepted", "en_route", "arrived", "recording", "uploading", "completed"] },
  { key: "assigned", label: "Caster assigned", statuses: ["accepted", "en_route", "arrived", "recording", "uploading", "completed"] },
  { key: "en_route", label: "On the way", statuses: ["en_route", "arrived", "recording", "uploading", "completed"] },
  { key: "arrived", label: "Arrived", statuses: ["arrived", "recording", "uploading", "completed"] },
  { key: "recording", label: "Recording", statuses: ["recording", "uploading", "completed"] },
  { key: "uploading", label: "Uploading", statuses: ["uploading", "completed"] },
  { key: "delivered", label: "Delivered", statuses: ["completed"] },
];

export const formatOrderCode = (job: Pick<CastingJob, "code" | "id">) =>
  job.code?.trim() || `RC-${job.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase()}`;

export const jobPlaceLabel = (job: Pick<CastingJob, "courtLabel" | "notes" | "venueName">) => {
  if (job.venueName?.trim()) {
    return job.venueName.trim();
  }
  const fromNotes = job.notes
    ?.split("\n")
    .find((line) => line.startsWith("Place: "))
    ?.slice(7)
    .trim();
  return fromNotes || job.courtLabel || "Court to be confirmed";
};

/** Pay up front: a request only reaches casters once it is paid. */
export const needsPayment = (job: CastingJob) =>
  (job.priceCents ?? 0) > 0 &&
  (job.status === "requested" || job.status === "offered") &&
  job.paymentStatus !== "paid" &&
  job.paymentStatus !== "refunded";

export const NO_SHOW_GRACE_MS = 30 * 60 * 1000;

export const canRedispatch = (
  job: CastingJob,
  userId?: string | null,
  now: number = Date.now()
) =>
  job.status === "accepted" &&
  Boolean(userId) &&
  job.requesterUserId === userId &&
  now >= Date.parse(job.startsAt) + NO_SHOW_GRACE_MS;

/** Wave 1 suggested tip percentages: 15%, 20% (default), 25%, plus custom. */
export const TIP_PERCENTAGES = [15, 20, 25] as const;
export const DEFAULT_TIP_PERCENT = 20;
export const TIP_OPTIONS_CENTS = [0, 500, 1000, 1500] as const;

export const suggestedTipCents = (baseCents: number, percent: number) =>
  Math.round((Math.max(0, baseCents) * percent) / 100);

/** Caster receives 90% of base price + 100% of tip. */
export const casterPayoutCents = (baseCents: number, tipCents = 0) =>
  Math.round(Math.max(0, baseCents) * 0.9) + Math.max(0, tipCents);

/**
 * Derive caster payout for a job, matching server PR #258 and Web PR #259:
 * 1) explicit payoutCents, 2) chargedCents + extension - applicationFeeCents,
 * 3) 90% of base (priceCents - tipCents) + 100% of tipCents.
 */
export const jobCasterPayoutCents = (
  job: Pick<
    CastingJob,
    | "applicationFeeCents"
    | "chargedCents"
    | "extensionChargedCents"
    | "payoutCents"
    | "priceCents"
    | "tipCents"
  >
): number => {
  if (typeof job.payoutCents === "number" && job.payoutCents > 0) {
    return job.payoutCents;
  }
  if (
    job.chargedCents &&
    job.chargedCents > 0 &&
    typeof job.applicationFeeCents === "number"
  ) {
    return Math.max(
      0,
      job.chargedCents + (job.extensionChargedCents ?? 0) - job.applicationFeeCents
    );
  }
  const baseCents = Math.max(0, (job.priceCents ?? 0) - (job.tipCents ?? 0));
  return casterPayoutCents(baseCents, job.tipCents ?? 0);
};

const REQUESTER_CANCELLABLE_STATUSES: readonly CastingJobStatus[] = [
  "draft",
  "requested",
  "offered",
  "accepted",
  "en_route",
  "arrived",
];

const TRIP_FEE_STATUSES: readonly CastingJobStatus[] = [
  "accepted",
  "en_route",
  "arrived",
];

export const isRequesterCancellable = (status: CastingJobStatus): boolean =>
  REQUESTER_CANCELLABLE_STATUSES.includes(status);

export const isTripFeeStatus = (status: CastingJobStatus): boolean =>
  TRIP_FEE_STATUSES.includes(status);

export const clampTournamentBlocks = (blocks: number) =>
  Math.min(TOURNAMENT_MAX_BLOCKS, Math.max(1, Math.round(blocks)));

export interface CastingQuote {
  baseCents: number;
  hours: number;
  tipCents: number;
  totalCents: number;
}

export const castingQuote = (
  pkg: CasterPackage,
  hours: number,
  tipCents: number
): CastingQuote => {
  const booked = casterPrice(pkg, hours);
  const tip = Math.max(0, Math.round(tipCents));
  return {
    baseCents: booked.priceCents,
    hours: booked.hours,
    tipCents: tip,
    totalCents: booked.priceCents + tip,
  };
};

export const packageLabel = (pkg: CasterPackage) =>
  pkg === "tournament"
    ? `Tournament block · ${TOURNAMENT_BLOCK_HOURS} hrs for ${formatMoney(TOURNAMENT_BLOCK_CENTS)}`
    : `By the hour · ${formatMoney(CASTER_HOURLY_CENTS)}/hr`;

export const clampHours = (hours: number) =>
  Math.min(CASTER_MAX_HOURS, Math.max(1, Math.round(hours)));

/** Start-of-day dates for today and the next days, for the day chips. */
export const castingDayOptions = (now: Date, count = 7): Date[] =>
  Array.from({ length: count }, (_, index) => {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + index);
    return day;
  });

const SLOT_MINUTES = 30;
const FIRST_SLOT = 6 * 60;
const LAST_SLOT = 22 * 60;
const LEAD_MINUTES = 30;

/** Minutes after midnight that a match can start on this day. */
export const castingTimeSlots = (day: Date, now: Date): number[] => {
  const slots: number[] = [];
  for (let minute = FIRST_SLOT; minute <= LAST_SLOT; minute += SLOT_MINUTES) {
    const start = atMinute(day, minute);
    if (start.getTime() >= now.getTime() + LEAD_MINUTES * 60_000) {
      slots.push(minute);
    }
  }
  return slots;
};

export const atMinute = (day: Date, minute: number) => {
  const start = new Date(day);
  start.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
  return start;
};

export const validateLaterStart = (date: Date, now: Date = new Date()): string | null => {
  if (Number.isNaN(date.getTime())) {
    return "Pick a valid date and time.";
  }
  if (date.getTime() < now.getTime() + 15 * 60_000) {
    return "Pick a time at least 15 minutes from now.";
  }
  return null;
};

export const formatDayChip = (day: Date, now: Date) => {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) {
    return "Today";
  }
  if (diff === 1) {
    return "Tomorrow";
  }
  return day.toLocaleDateString(undefined, {
    day: "numeric",
    weekday: "short",
  });
};

export const formatSlot = (day: Date, minute: number) =>
  atMinute(day, minute).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

export const formatJobWhen = (job: Pick<CastingJob, "startsAt">) =>
  new Date(job.startsAt).toLocaleString(undefined, {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    weekday: "short",
  });

/** The request summary the caster reads, in the same shape as the web form. */
export const castingNotes = (input: {
  casterName?: string | null;
  court?: string;
  mode?: CastingMode;
  notes?: string;
  place: string;
  pkg: CasterPackage;
  quote: CastingQuote;
}) =>
  [
    `Place: ${input.place.trim()}`,
    input.court?.trim() ? `Court: ${input.court.trim()}` : null,
    input.mode ? `Mode: ${input.mode === "live" ? "Live stream" : "Record it"}` : null,
    input.casterName ? `Requested caster: ${input.casterName}` : null,
    input.pkg === "tournament"
      ? `Package: Tournament block (${input.quote.hours} hrs, ${formatMoney(input.quote.baseCents)})`
      : `Duration: ${input.quote.hours} hour${input.quote.hours === 1 ? "" : "s"} (${formatMoney(input.quote.baseCents)} @ ${formatMoney(CASTER_HOURLY_CENTS)}/hr)`,
    input.quote.tipCents > 0
      ? `Caster Tip: ${formatMoney(input.quote.tipCents)}`
      : null,
    `Total Paid at Checkout: ${formatMoney(input.quote.totalCents)}`,
    input.notes?.trim() ? `Notes: ${input.notes.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n");
