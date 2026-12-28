import {
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  casterPrice,
  formatMoney,
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  type CasterPackage,
} from "@/lib/active-mode";

/**
 * Casting requests on the phone, kept in step with the web inbox at
 * /u/casts and the booking form at /u/casts/new. RallyCasts sets the price
 * ($25 an hour, or the $80 four-hour tournament block); anything the player
 * adds on top is a tip for the caster. The server enforces the same floor.
 */

export type CastingJobStatus =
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

export interface CastingJob {
  casterUserId?: string | null;
  courtLabel?: string | null;
  endsAt?: string | null;
  id: string;
  notes?: string | null;
  paymentStatus?: "paid" | "refunded" | "unpaid" | null;
  priceCents?: number | null;
  requestedHours: number;
  requesterUserId?: string | null;
  startsAt: string;
  status: CastingJobStatus;
  venueId?: string | null;
}

export type CastingTab = "all" | "approved" | "completed" | "pending";

export const CASTING_TABS: { key: CastingTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "completed", label: "Completed" },
];

const TAB_STATUSES: Record<Exclude<CastingTab, "all">, CastingJobStatus[]> = {
  approved: ["accepted", "arrived", "recording", "uploading"],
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
      return "Caster on the way";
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
      return "Completed";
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

/** Pay up front: a request only reaches casters once it is paid. */
export const needsPayment = (job: CastingJob) =>
  (job.priceCents ?? 0) > 0 &&
  (job.status === "requested" || job.status === "offered") &&
  job.paymentStatus !== "paid" &&
  job.paymentStatus !== "refunded";

/** The requester can send a no-show back to the pool (server checks timing). */
/** The server opens the no-show window 30 minutes after the start time. */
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

export const TIP_OPTIONS_CENTS = [0, 500, 1000, 1500] as const;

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
/** A caster needs at least this long to get to the court. */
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
  notes?: string;
  place: string;
  pkg: CasterPackage;
  quote: CastingQuote;
}) =>
  [
    `Place: ${input.place.trim()}`,
    input.court?.trim() ? `Court: ${input.court.trim()}` : null,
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
