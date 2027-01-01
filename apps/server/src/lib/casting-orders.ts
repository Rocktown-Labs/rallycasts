/**
 * Casting orders (wave 1): the short order id on the ticket, the meet-up
 * code the requester shows the caster, suggested tips, and the
 * "still at the park?" window.
 */

/** No 0/O or 1/I, so codes read cleanly off a phone. */
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

const randomIndexes = (length: number, size: number) =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => n % size);

/** A short order id like RC-4F7K. */
export const makeOrderCode = () =>
  `RC-${randomIndexes(4, CODE_ALPHABET.length)
    .map((i) => CODE_ALPHABET[i])
    .join("")}`;

/** A 4-digit meet-up code, 1000 to 9999. */
export const makeMeetupCode = () =>
  String(1000 + (randomIndexes(1, 9000)[0] ?? 0));

/** Suggested tip shares of the order total, the middle one preselected. */
export const TIP_SHARES = [15, 20, 25] as const;
export const DEFAULT_TIP_SHARE = 20;

/** Tips rounded to the nearest 50 cents. */
export const suggestedTipsCents = (totalCents: number) =>
  TIP_SHARES.map((share) => ({
    cents: Math.round((totalCents * share) / 100 / 50) * 50,
    share,
  }));

/** Largest tip accepted with a request, a guard against typos. */
export const MAX_TIP_CENTS = 50_000;

/** How long a requester who left the park has to say they're still there. */
export const PRESENCE_GRACE_MS = 5 * 60 * 1000;

/** Statuses where leaving the park can still cancel the order. */
export const PRESENCE_CHECKED_STATUSES = new Set([
  "requested",
  "offered",
  "accepted",
  "en_route",
  "arrived",
]);

/** True when the presence window ran out and the order should cancel. */
export const presenceExpired = (
  job: { presenceDeadlineAt: Date | null; status: string },
  now = new Date()
) =>
  Boolean(
    job.presenceDeadlineAt &&
    PRESENCE_CHECKED_STATUSES.has(job.status) &&
    job.presenceDeadlineAt.getTime() <= now.getTime()
  );

/** What the caster keeps when the requester cancels after they accepted. */
export const CASTER_TRIP_FEE_CENTS = 1000;

/** A caster accepted and may be on the way, but recording hasn't started. */
export const TRIP_FEE_STATUSES = new Set(["accepted", "en_route", "arrived"]);

/** Orders that can no longer be cancelled. */
export const CLOSED_CASTING_STATUSES = new Set([
  "cancelled",
  "completed",
  "declined",
  "failed",
]);

export type CancelledBy = "caster" | "presence" | "requester";

export interface CancelPreview {
  /** False once the order is closed (cancelled, completed, declined, failed). */
  cancellable: boolean;
  currency: string;
  /** Kept and paid to the caster as a trip fee. */
  feeCents: number;
  /** Everything the requester paid for this order, extensions included. */
  paidCents: number;
  /** Back to the requester's card. */
  refundCents: number;
  tripFeeApplies: boolean;
}

export interface CancellableJob {
  casterUserId: null | string;
  chargedCents: number;
  currency: string;
  extensionChargedCents?: number;
  paidOutAt?: Date | null;
  paymentStatus: string;
  status: string;
}

/**
 * The money split if this order were cancelled now. Before a caster
 * accepts it's a full refund. Once they accepted (on the way, or at the
 * court before recording) a requester or presence cancel pays the caster a
 * $10 trip fee, capped at what was charged. A caster cancelling never
 * costs the requester anything.
 */
export const cancelPreview = (
  job: CancellableJob,
  cancelledBy: CancelledBy = "requester"
): CancelPreview => {
  const paid = job.paymentStatus === "paid" && !job.paidOutAt;
  const paidCents = paid
    ? job.chargedCents + (job.extensionChargedCents ?? 0)
    : 0;
  const tripFeeApplies =
    paidCents > 0 &&
    cancelledBy !== "caster" &&
    Boolean(job.casterUserId) &&
    TRIP_FEE_STATUSES.has(job.status);
  const feeCents = tripFeeApplies
    ? Math.min(CASTER_TRIP_FEE_CENTS, job.chargedCents)
    : 0;
  return {
    cancellable: !CLOSED_CASTING_STATUSES.has(job.status),
    currency: job.currency,
    feeCents,
    paidCents,
    refundCents: paidCents - feeCents,
    tripFeeApplies: feeCents > 0,
  };
};

/** "Head to the park" goes out this long before a Later booking starts. */
export const REMINDER_LEAD_MS = 15 * 60 * 1000;

/** Bookings starting further out than this wait for the requester to arrive. */
export const LATER_BOOKING_THRESHOLD_MS = 15 * 60 * 1000;

/** "I'm here" counts within this distance of the park. */
export const ARRIVAL_RADIUS_METERS = 200;

/** Statuses a Later booking waits in before casters are dispatched. */
export const AWAITING_DISPATCH_STATUSES = new Set(["requested", "offered"]);

export interface CoordinatedJob {
  dispatchedAt: Date | null;
  holdForArrival: boolean;
  presenceDeadlineAt: Date | null;
  reminderSentAt: Date | null;
  startsAt: Date;
  status: string;
}

/** True when the "Head to the park" reminder should go out now. */
export const reminderDue = (job: CoordinatedJob, nowMs = Date.now()) =>
  job.holdForArrival &&
  !job.dispatchedAt &&
  !job.reminderSentAt &&
  AWAITING_DISPATCH_STATUSES.has(job.status) &&
  job.startsAt.getTime() - REMINDER_LEAD_MS <= nowMs;

/**
 * The next time the order's coordinator must wake up: the presence
 * deadline, or the reminder 15 minutes before a Later booking. Null when
 * nothing is pending.
 */
export const nextCoordinatorAlarmAt = (
  job: CoordinatedJob,
  nowMs = Date.now()
): null | number => {
  const times: number[] = [];
  if (job.presenceDeadlineAt && PRESENCE_CHECKED_STATUSES.has(job.status)) {
    times.push(job.presenceDeadlineAt.getTime());
  }
  if (
    job.holdForArrival &&
    !job.dispatchedAt &&
    !job.reminderSentAt &&
    AWAITING_DISPATCH_STATUSES.has(job.status)
  ) {
    times.push(job.startsAt.getTime() - REMINDER_LEAD_MS);
  }
  if (times.length === 0) {
    return null;
  }
  return Math.max(nowMs, Math.min(...times));
};

/** The meet-up code is for the requester's eyes only. */
export const redactForViewer = <
  T extends { meetupCode?: null | string; requesterUserId: string },
>(
  job: T,
  viewerId: string
): T => (job.requesterUserId === viewerId ? job : { ...job, meetupCode: null });

/**
 * Insert a new order, drawing a fresh code if one is already taken
 * (the code column is unique; 4 characters gives about a million codes).
 */
export const insertWithOrderCode = async <T extends { code: string }>(
  order: T,
  insert: (order: T) => Promise<unknown>,
  attempts = 4
): Promise<T> => {
  // Retries run one after another on purpose: each needs the previous failure.
  try {
    await insert(order);
    return order;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (attempts <= 1 || !message.includes("casting_job.code")) {
      throw error;
    }
    return insertWithOrderCode(
      { ...order, code: makeOrderCode() },
      insert,
      attempts - 1
    );
  }
};
