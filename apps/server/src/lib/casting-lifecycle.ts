/**
 * Casting order side effects shared by the routes, the Stripe webhook and
 * the CastingOrderCoordinator Durable Object: settling money on a status
 * change, cancelling (with the $10 caster trip fee), dispatching a Later
 * booking once the requester arrives, and the "Head to the park" reminder.
 * Nothing here needs a Hono context, so the Durable Object alarm can run it.
 */
import type { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  casterProfile,
  castingJob,
  castingJobOffer,
  venue,
} from "@rallycaststv/db/schema/domain";
import { and, between, eq, isNull } from "drizzle-orm";

import { boundingBox, distanceMeters, METERS_PER_MILE } from "./active-mode";
import { cancelPreview } from "./casting-orders";
import type { CancelledBy } from "./casting-orders";
import {
  hasEmailTransport,
  isDeliverableEmail,
  sendTransactionalEmail,
} from "./email";
import type { EmailTransportEnv } from "./email";
import { createId } from "./ids";
import { resolveLeagueWebOrigin } from "./league-email";
import { createNotification } from "./notifications";
import type { NotificationDispatchEnv } from "./notifications";
import { stripeForm } from "./stripe-form";

type Db = ReturnType<typeof createDb>;

export type CastingJobRow = typeof castingJob.$inferSelect;
export type CastingJobStatus = CastingJobRow["status"];

export type CastingEnv = EmailTransportEnv &
  NotificationDispatchEnv & {
    CORS_ORIGIN?: string;
    STRIPE_SECRET_KEY?: string;
  };

export interface SettlementError {
  message: string;
  status: 409 | 502 | 503;
}

/** How long a dispatched offer stays claimable. */
export const CASTER_OFFER_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Casters offered one request. */
export const CASTER_OFFER_LIMIT = 10;
/** Widest service area we search; each caster's own radius still applies. */
const MAX_CASTER_REACH_MILES = 100;

const connectAccountFor = async (db: Db, casterUserId: null | string) => {
  if (!casterUserId) {
    return null;
  }
  const [caster] = await db
    .select({ stripeConnectAccountId: casterProfile.stripeConnectAccountId })
    .from(casterProfile)
    .where(eq(casterProfile.userId, casterUserId))
    .limit(1);
  return caster?.stripeConnectAccountId ?? null;
};

const stripeId = (value: Record<string, unknown>) =>
  typeof value.id === "string" ? value.id : null;

const payOutCompletedJob = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow
): Promise<null | SettlementError> => {
  const secret = env.STRIPE_SECRET_KEY;
  if (!secret) {
    return { message: "Stripe is not configured for payouts", status: 503 };
  }
  const account = await connectAccountFor(db, job.casterUserId);
  if (!account) {
    return {
      message:
        "The caster needs a payout account before this job can be completed.",
      status: 409,
    };
  }
  // Approved extra hours were charged separately; their fee is folded into
  // applicationFeeCents when paid.
  const payoutCents =
    job.chargedCents + job.extensionChargedCents - job.applicationFeeCents;
  try {
    const transfer = await stripeForm<Record<string, unknown>>(
      "/v1/transfers",
      secret,
      {
        amount: String(payoutCents),
        currency: job.currency,
        destination: account,
      },
      `cast-payout:${job.id}`
    );
    await db
      .update(castingJob)
      .set({ paidOutAt: new Date(), stripeTransferId: stripeId(transfer) })
      .where(eq(castingJob.id, job.id));
    return null;
  } catch {
    return {
      message: "Caster payout failed; the job was not completed",
      status: 502,
    };
  }
};

/**
 * Refund a cancelled order, keeping the caster trip fee when it applies and
 * transferring that fee to the caster. Every Stripe call carries an
 * idempotency key, so a retry after a partial failure never double-refunds.
 */
const refundCancelledJob = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow,
  cancelledBy: CancelledBy
): Promise<null | SettlementError> => {
  const secret = env.STRIPE_SECRET_KEY;
  if (!secret) {
    return { message: "Stripe is not configured for refunds", status: 503 };
  }
  const account = await connectAccountFor(db, job.casterUserId);
  const preview = cancelPreview(job, cancelledBy);
  // A caster without a payout account can't receive the fee: refund it all.
  const feeCents = account ? preview.feeCents : 0;
  const mainRefundCents = job.chargedCents - feeCents;
  let transferId: null | string = null;
  try {
    if (mainRefundCents > 0 && job.stripePaymentIntentId) {
      await stripeForm<Record<string, unknown>>(
        "/v1/refunds",
        secret,
        {
          amount: String(mainRefundCents),
          payment_intent: job.stripePaymentIntentId,
        },
        `cast-refund:${job.id}`
      );
    }
    if (job.extensionChargedCents > 0 && job.extensionPaymentIntentId) {
      await stripeForm<Record<string, unknown>>(
        "/v1/refunds",
        secret,
        { payment_intent: job.extensionPaymentIntentId },
        `cast-ext-refund:${job.id}`
      );
    }
    if (feeCents > 0 && account) {
      const transfer = await stripeForm<Record<string, unknown>>(
        "/v1/transfers",
        secret,
        {
          amount: String(feeCents),
          currency: job.currency,
          destination: account,
          "metadata[casting_job_id]": job.id,
          "metadata[kind]": "trip_fee",
        },
        `cast-trip:${job.id}`
      );
      transferId = stripeId(transfer);
    }
  } catch {
    return {
      message: "Refund failed; the job was not cancelled",
      status: 502,
    };
  }
  const now = new Date();
  await db
    .update(castingJob)
    .set({
      cancellationFeeCents: feeCents,
      paymentStatus: "refunded" as const,
      refundedAt: now,
      refundedCents: mainRefundCents + job.extensionChargedCents,
      ...(feeCents > 0 ? { paidOutAt: now, stripeTransferId: transferId } : {}),
    })
    .where(eq(castingJob.id, job.id));
  return null;
};

/**
 * Money side effects of a status change: completing a paid job pays the
 * caster out of escrow, cancelling a paid job refunds the requester (less
 * any trip fee). Returns an error when the money move fails, so the status
 * never flips.
 */
export const settleCastingStatusChange = (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow,
  status: CastingJobStatus,
  cancelledBy: CancelledBy = "requester"
): Promise<null | SettlementError> => {
  if (
    status === "completed" &&
    job.paymentStatus === "paid" &&
    !job.paidOutAt
  ) {
    return payOutCompletedJob(env, db, job);
  }
  // Jobs that already paid the caster are terminal and never land here.
  if (
    status === "cancelled" &&
    job.paymentStatus === "paid" &&
    !job.paidOutAt &&
    job.stripePaymentIntentId
  ) {
    return refundCancelledJob(env, db, job, cancelledBy);
  }
  return Promise.resolve(null);
};

export const loadCastingJob = async (db: Db, jobId: string) => {
  const [row] = await db
    .select()
    .from(castingJob)
    .where(eq(castingJob.id, jobId))
    .limit(1);
  return row ?? null;
};

/**
 * Cancel an order: settle the money first, then flip the status. Returns
 * the stored row, or the settlement error (status unchanged).
 */
export const cancelCastingJob = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow,
  cancelledBy: CancelledBy
): Promise<{ error: SettlementError } | { job: CastingJobRow }> => {
  const error = await settleCastingStatusChange(
    env,
    db,
    job,
    "cancelled",
    cancelledBy
  );
  if (error) {
    return { error };
  }
  await db
    .update(castingJob)
    .set({
      cancelledBy,
      extensionRequestedAt: null,
      extensionRequestedHours: null,
      presenceDeadlineAt: null,
      status: "cancelled",
      updatedAt: new Date(),
    })
    .where(eq(castingJob.id, job.id));
  return { job: (await loadCastingJob(db, job.id)) ?? job };
};

const HTML_ESCAPES: Record<string, string> = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

const escapeHtml = (value: string) =>
  value.replaceAll(/[&<>"']/gu, (char) => HTML_ESCAPES[char] ?? char);

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const notifyQuietly = async (
  env: CastingEnv,
  db: Db,
  input: Parameters<typeof createNotification>[1]
) => {
  try {
    await createNotification(db, input, env);
  } catch (error) {
    console.warn("Casting notification failed:", error);
  }
};

/**
 * The requester left the park and never said they were still there.
 * Cancels like any other requester cancel (trip fee once a caster
 * accepted) and tells both sides. Returns the row as stored afterwards.
 */
export const cancelForAbsentRequester = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow
): Promise<CastingJobRow> => {
  const result = await cancelCastingJob(env, db, job, "presence");
  if ("error" in result) {
    console.warn("Presence cancel settlement failed:", result.error.message);
    return job;
  }
  const stored = result.job;
  const fee = stored.cancellationFeeCents;
  await Promise.all([
    notifyQuietly(env, db, {
      body:
        fee > 0
          ? `You left the park, so order ${stored.code ?? ""} was cancelled. ${money(stored.refundedCents)} is on its way back; ${money(fee)} went to your caster for the trip.`
          : `You left the park, so order ${stored.code ?? ""} was cancelled and fully refunded.`,
      entityId: stored.id,
      entityType: "casting_job",
      href: "/u/casts",
      id: `requester-order-cancelled:${stored.id}`,
      title: "Order cancelled",
      type: "casting_job",
      userId: stored.requesterUserId,
    }),
    stored.casterUserId
      ? notifyQuietly(env, db, {
          body:
            fee > 0
              ? `The player left the park, so the order was cancelled. You get a ${money(fee)} trip fee.`
              : "The player left the park, so the order was cancelled.",
          entityId: stored.id,
          entityType: "casting_job",
          href: "/u/casts",
          id: `caster-order-cancelled:${stored.id}`,
          title: "Order cancelled",
          type: "casting_job",
          userId: stored.casterUserId,
        })
      : null,
  ]);
  return stored;
};

/** Active casters whose service radius covers the point, nearest first. */
export const castersNear = async (
  db: Db,
  point: { latitude: number; longitude: number }
) => {
  const box = boundingBox(point, MAX_CASTER_REACH_MILES * METERS_PER_MILE);
  const rows = await db
    .select({
      baseLatitude: casterProfile.baseLatitude,
      baseLongitude: casterProfile.baseLongitude,
      serviceRadiusMiles: casterProfile.serviceRadiusMiles,
      userId: casterProfile.userId,
    })
    .from(casterProfile)
    .where(
      and(
        eq(casterProfile.status, "active"),
        between(casterProfile.baseLatitude, box.minLat, box.maxLat),
        between(casterProfile.baseLongitude, box.minLng, box.maxLng)
      )
    )
    .limit(200);
  return rows
    .flatMap((row) => {
      if (row.baseLatitude === null || row.baseLongitude === null) {
        return [];
      }
      const miles =
        distanceMeters(point, {
          latitude: row.baseLatitude,
          longitude: row.baseLongitude,
        }) / METERS_PER_MILE;
      return miles <= row.serviceRadiusMiles ? [{ ...row, miles }] : [];
    })
    .toSorted((a, b) => a.miles - b.miles);
};

/**
 * Send a booking to nearby casters: ASAP bookings at once, held Later
 * bookings once the requester is at the park. Idempotent: only the first
 * call (dispatchedAt unset) inserts offers. Priced orders reach casters
 * once paid, like ASAP requests. When no caster could be offered the claim
 * is released, so the next presence or "I'm here" check tries again.
 */
export const dispatchCastingJob = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow
): Promise<{ dispatchedAt: Date | null; offered: number }> => {
  if (job.dispatchedAt) {
    return { dispatchedAt: job.dispatchedAt, offered: 0 };
  }
  const now = new Date();
  const claimed = await db
    .update(castingJob)
    .set({ dispatchedAt: now, updatedAt: now })
    .where(and(eq(castingJob.id, job.id), isNull(castingJob.dispatchedAt)))
    .returning({ id: castingJob.id });
  // Another request dispatched it first; nothing more to do.
  if (claimed.length === 0) {
    return { dispatchedAt: now, offered: 0 };
  }
  const [place] = job.venueId
    ? await db
        .select({
          latitude: venue.latitude,
          longitude: venue.longitude,
          name: venue.name,
        })
        .from(venue)
        .where(eq(venue.id, job.venueId))
        .limit(1)
    : [];
  const reachable = place ? await castersNear(db, place) : [];
  const nearby = reachable
    .filter((row) => row.userId !== job.requesterUserId)
    .slice(0, CASTER_OFFER_LIMIT);
  if (!place || nearby.length === 0) {
    await db
      .update(castingJob)
      .set({ dispatchedAt: null, updatedAt: new Date() })
      .where(eq(castingJob.id, job.id));
    return { dispatchedAt: null, offered: 0 };
  }
  await db
    .insert(castingJobOffer)
    .values(
      nearby.map((row) => ({
        casterUserId: row.userId,
        distanceMiles: Math.round(row.miles * 10) / 10,
        expiresAt: new Date(now.getTime() + CASTER_OFFER_WINDOW_MS),
        id: createId(),
        jobId: job.id,
      }))
    )
    .onConflictDoNothing();
  const claimable = job.priceCents === 0 || job.paymentStatus === "paid";
  if (claimable) {
    const hours = `${job.requestedHours} hr${job.requestedHours === 1 ? "" : "s"}`;
    const here = job.holdForArrival ? " The player is here." : "";
    await Promise.all(
      nearby.map((row) =>
        notifyQuietly(env, db, {
          actorUserId: job.requesterUserId,
          body: `${place.name} · ${job.notes ?? "Casting request"} · ${hours}.${here} Tap to accept.`,
          entityId: job.id,
          entityType: "casting_job",
          href: "/u/casts",
          id: `caster-request:${job.id}:${row.userId}`,
          title: "Caster needed nearby",
          type: "casting_job",
          userId: row.userId,
        })
      )
    );
  }
  return { dispatchedAt: now, offered: nearby.length };
};

/**
 * "Head to the park" for a Later booking, 15 minutes before it starts:
 * push + in-app, and email when a transport is set up. Marked sent first,
 * so a retried alarm never sends twice.
 */
export const sendHeadToParkReminder = async (
  env: CastingEnv,
  db: Db,
  job: CastingJobRow
) => {
  const now = new Date();
  await db
    .update(castingJob)
    .set({ reminderSentAt: now, updatedAt: now })
    .where(eq(castingJob.id, job.id));
  const [place] = job.venueId
    ? await db
        .select({ name: venue.name })
        .from(venue)
        .where(eq(venue.id, job.venueId))
        .limit(1)
    : [];
  const where = place?.name ?? "the park";
  const body = `Your caster booking${job.code ? ` ${job.code}` : ""} starts in 15 minutes. Head to ${where}; we'll send a caster once you're there.`;
  await notifyQuietly(env, db, {
    body,
    entityId: job.id,
    entityType: "casting_job",
    href: "/u/casts",
    id: `casting-reminder:${job.id}`,
    title: "Head to the park",
    type: "casting_job",
    userId: job.requesterUserId,
  });
  if (!hasEmailTransport(env)) {
    return;
  }
  const [requester] = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, job.requesterUserId))
    .limit(1);
  if (!(requester?.email && isDeliverableEmail(requester.email))) {
    return;
  }
  const orderUrl = `${resolveLeagueWebOrigin(env)}/u/casts`;
  await sendTransactionalEmail(env, {
    html: `<p>Hi ${escapeHtml(requester.name)},</p><p>${escapeHtml(body)}</p><p><a href="${orderUrl}">Open your order</a></p>`,
    idempotencyKey: `casting-reminder:${job.id}`,
    subject: `Head to ${where}: your caster booking starts soon`,
    text: `Hi ${requester.name},\n\n${body}\n\nOpen your order: ${orderUrl}`,
    to: [requester.email],
  }).catch((error: unknown) =>
    console.warn("Casting reminder email failed:", error)
  );
};
