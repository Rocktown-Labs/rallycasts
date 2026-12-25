import type { createDb } from "@rallycaststv/db";
import {
  league,
  leaguePayment,
  leagueRosterMember,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { createNotification } from "../notifications";
import {
  getStripeNumber as getNumber,
  getStripeRecord as getRecord,
  getStripeString as getString,
  stripeForm,
} from "../stripe-form";
import type { AppEnv } from "../types";
import { advanceAutonomousLeague } from "./autonomous";
import { asBatch } from "./persist-standings";

type Db = ReturnType<typeof createDb>;

export type LeaguePaymentRecord = typeof leaguePayment.$inferSelect;
type LeagueRecord = typeof league.$inferSelect;

/** How long a paid checkout holds a roster spot. */
export const LEAGUE_CHECKOUT_HOLD_MS = 30 * 60 * 1000;

/** True when the league has started play (refunds are no longer offered). */
export const leagueHasStarted = (record: LeagueRecord): boolean =>
  record.startedAt !== null ||
  record.currentWeek > 0 ||
  record.status === "active" ||
  record.status === "playoffs" ||
  record.status === "completed";

/** Best-effort expiry of a Stripe Checkout Session (used when a hold ends). */
export const expireLeagueCheckoutSession = async (
  env: AppEnv["Bindings"],
  sessionId: string
): Promise<void> => {
  const secret = env.STRIPE_SECRET_KEY;
  if (!(secret && sessionId)) {
    return;
  }
  try {
    await stripeForm(
      `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
      secret,
      {}
    );
  } catch (error) {
    console.error("Stripe checkout session expiry failed:", error);
  }
};

/** Expires an unpaid league payment row and its Stripe Checkout Session. */
export const expirePendingLeaguePaymentForMember = async (
  db: Db,
  env: AppEnv["Bindings"],
  rosterMemberId: string
): Promise<void> => {
  const [payment] = await db
    .select()
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId))
    .limit(1);
  if (!payment || payment.status !== "pending") {
    return;
  }
  const now = new Date();
  const [expired] = await db
    .update(leaguePayment)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(eq(leaguePayment.id, payment.id), eq(leaguePayment.status, "pending"))
    )
    .returning({ id: leaguePayment.id });
  if (expired && payment.stripeCheckoutSessionId) {
    await expireLeagueCheckoutSession(env, payment.stripeCheckoutSessionId);
  }
};

/**
 * Issues a Stripe refund for a league payment, reversing the platform
 * application fee and the connected-account transfer, then marks the payment
 * `refunded`. Returns false when the payment has no payment intent or Stripe
 * isn't configured (nothing was refunded).
 */
export const refundLeaguePayment = async (
  db: Db,
  env: AppEnv["Bindings"],
  payment: LeaguePaymentRecord,
  options: { leagueName?: string | null } = {}
): Promise<boolean> => {
  const secret = env.STRIPE_SECRET_KEY;
  const paymentIntentId = payment.stripePaymentIntentId;
  if (!(secret && paymentIntentId)) {
    return false;
  }
  const refund = await stripeForm<Record<string, unknown>>(
    "/v1/refunds",
    secret,
    {
      payment_intent: paymentIntentId,
      refund_application_fee: "true",
      reverse_transfer: "true",
    },
    `league-refund/${payment.id}/${paymentIntentId}`
  );
  const refundId = getString(refund, "id");
  if (!refundId) {
    throw new Error("Stripe returned an invalid refund");
  }
  const now = new Date();
  const [updated] = await db
    .update(leaguePayment)
    .set({
      refundedAt: now,
      status: "refunded",
      stripeRefundId: refundId,
      updatedAt: now,
    })
    .where(
      and(
        eq(leaguePayment.id, payment.id),
        inArray(leaguePayment.status, ["pending", "succeeded"])
      )
    )
    .returning();
  if (!updated) {
    return false;
  }
  const [record] =
    options.leagueName === undefined
      ? await db
          .select({ name: league.name })
          .from(league)
          .where(eq(league.id, payment.leagueId))
          .limit(1)
      : [];
  const leagueName = options.leagueName ?? record?.name ?? "your league";
  await createNotification(
    db,
    {
      body: `Your entry fee for ${leagueName} was refunded.`,
      entityId: payment.leagueId,
      entityType: "league",
      href: `/leagues/${payment.leagueId}`,
      title: "League payment refunded",
      type: "league",
      userId: payment.userId,
    },
    env
  );
  return true;
};

export interface MemberRefundResult {
  /** True when Stripe failed and the payment still needs a manual refund. */
  failed: boolean;
  refunded: boolean;
}

/** Best-effort refund of a single succeeded payment for a member. */
export const refundLeaguePaymentForMember = async (
  db: Db,
  env: AppEnv["Bindings"],
  rosterMemberId: string
): Promise<MemberRefundResult> => {
  const [payment] = await db
    .select()
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId))
    .limit(1);
  if (!payment || payment.status !== "succeeded") {
    return { failed: false, refunded: false };
  }
  try {
    return {
      failed: false,
      refunded: await refundLeaguePayment(db, env, payment),
    };
  } catch (error) {
    console.error("League member refund failed:", error);
    return { failed: true, refunded: false };
  }
};

/** Concurrent Stripe refunds per batch, staying under Worker connection limits. */
const REFUND_BATCH_SIZE = 5;

export interface LeagueRefundBatchResult {
  failed: number;
  refunded: number;
}

/** Best-effort refund of every succeeded payment on a cancelled league. */
export const refundSucceededLeaguePayments = async (
  db: Db,
  env: AppEnv["Bindings"],
  leagueId: string
): Promise<LeagueRefundBatchResult> => {
  const [record] = await db
    .select({ name: league.name })
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  const rows = await db
    .select()
    .from(leaguePayment)
    .where(
      and(
        eq(leaguePayment.leagueId, leagueId),
        eq(leaguePayment.status, "succeeded")
      )
    );
  let refunded = 0;
  let failed = 0;
  for (let index = 0; index < rows.length; index += REFUND_BATCH_SIZE) {
    const batch = rows.slice(index, index + REFUND_BATCH_SIZE);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential batches keep Stripe fan-out under Worker limits.
    const results = await Promise.allSettled(
      batch.map((payment) =>
        refundLeaguePayment(db, env, payment, {
          leagueName: record?.name ?? null,
        })
      )
    );
    for (const result of results) {
      if (result.status === "fulfilled" && result.value) {
        refunded += 1;
      } else if (result.status === "rejected") {
        failed += 1;
        console.error("League cancellation refund failed:", result.reason);
      }
    }
  }
  return { failed, refunded };
};

/**
 * Refunds a paid capture that no longer matches the member's current payment
 * row (a superseded Checkout Session or a second PaymentIntent). Leaves the
 * live row untouched unless it points at this exact PaymentIntent.
 */
const refundOrphanedLeagueCapture = async (
  db: Db,
  env: AppEnv["Bindings"],
  args: {
    leagueId: string;
    payment: LeaguePaymentRecord | null;
    paymentIntentId: string;
    sessionId: string;
    userId: string | null;
  }
): Promise<void> => {
  const { payment } = args;
  const secret = env.STRIPE_SECRET_KEY;
  if (!secret) {
    throw new Error(
      "Stripe is not configured; cannot refund orphaned league checkout capture"
    );
  }
  // Refund and payment-row failures must propagate so the Stripe webhook
  // returns 5xx and Stripe retries the event instead of marking it processed.
  const refund = await stripeForm<Record<string, unknown>>(
    "/v1/refunds",
    secret,
    {
      payment_intent: args.paymentIntentId,
      refund_application_fee: "true",
      reverse_transfer: "true",
    },
    payment
      ? `league-refund/${payment.id}/${args.paymentIntentId}`
      : `league-refund/orphan/${args.sessionId}/${args.paymentIntentId}`
  );
  const refundId = getString(refund, "id");
  if (!refundId) {
    throw new Error("Stripe returned an invalid refund");
  }
  const now = new Date();
  if (payment?.stripePaymentIntentId === args.paymentIntentId) {
    await db
      .update(leaguePayment)
      .set({
        refundedAt: now,
        status: "refunded",
        stripeRefundId: refundId,
        updatedAt: now,
      })
      .where(
        and(
          eq(leaguePayment.id, payment.id),
          eq(leaguePayment.stripePaymentIntentId, args.paymentIntentId),
          inArray(leaguePayment.status, ["pending", "succeeded"])
        )
      );
  }
  if (!args.userId) {
    return;
  }
  // The refund and payment state are already settled; a notification failure
  // must not make Stripe retry (and possibly re-refund) the capture.
  try {
    const [record] = await db
      .select({ name: league.name })
      .from(league)
      .where(eq(league.id, args.leagueId))
      .limit(1);
    await createNotification(
      db,
      {
        body: `Your entry fee for ${record?.name ?? "your league"} was refunded.`,
        entityId: args.leagueId,
        entityType: "league",
        href: `/leagues/${args.leagueId}`,
        title: "League payment refunded",
        type: "league",
        userId: args.userId,
      },
      env
    );
  } catch (error) {
    console.error(
      "Orphaned league checkout refund notification failed:",
      error
    );
  }
};

const markRosterPaid = (
  db: Db,
  rosterMemberId: string,
  now: Date
): Promise<unknown> =>
  db
    .update(leagueRosterMember)
    .set({ paymentStatus: "paid", updatedAt: now })
    .where(eq(leagueRosterMember.id, rosterMemberId));

// oxlint-disable-next-line complexity -- Stripe webhook validation is intentionally explicit.
const completeLeagueCheckout = async (
  db: Db,
  env: AppEnv["Bindings"],
  object: Record<string, unknown>,
  metadata: Record<string, unknown> | null
): Promise<void> => {
  const leagueId = metadata ? getString(metadata, "league_id") : null;
  const rosterMemberId = metadata
    ? getString(metadata, "roster_member_id")
    : null;
  const sessionId = getString(object, "id");
  const paymentIntentId = getString(object, "payment_intent");
  const paymentStatus = getString(object, "payment_status");
  const mode = getString(object, "mode");
  const currency = getString(object, "currency");
  const amountTotal = getNumber(object, "amount_total");
  if (
    !leagueId ||
    !rosterMemberId ||
    !sessionId ||
    !paymentIntentId ||
    paymentStatus !== "paid" ||
    mode !== "payment"
  ) {
    return;
  }
  const [payment] = await db
    .select()
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId))
    .limit(1);
  // A retried webhook for a capture we already refunded needs no further work.
  if (
    payment?.status === "refunded" &&
    payment.stripePaymentIntentId === paymentIntentId
  ) {
    return;
  }
  const matchesCurrentAttempt =
    payment !== undefined &&
    payment.status !== "refunded" &&
    payment.leagueId === leagueId &&
    payment.amountCents === amountTotal &&
    payment.currency === currency &&
    (payment.stripeCheckoutSessionId === null ||
      payment.stripeCheckoutSessionId === sessionId);
  if (!matchesCurrentAttempt) {
    // A paid session that no longer matches the member's live payment row (a
    // superseded attempt, a price change, or a removed member) is reversed so
    // no one is charged for a spot they don't hold.
    let memberUserId: string | null = payment?.userId ?? null;
    if (!memberUserId) {
      const [memberRow] = await db
        .select({ userId: leagueRosterMember.userId })
        .from(leagueRosterMember)
        .where(eq(leagueRosterMember.id, rosterMemberId))
        .limit(1);
      memberUserId = memberRow?.userId ?? null;
    }
    await refundOrphanedLeagueCapture(db, env, {
      leagueId,
      payment: payment ?? null,
      paymentIntentId,
      sessionId,
      userId: memberUserId,
    });
    return;
  }
  let priorStatus = payment.status;
  const now = new Date();
  let updated: LeaguePaymentRecord | undefined =
    priorStatus === "succeeded" ? payment : undefined;
  const claimSucceeded = async (
    snapshot: LeaguePaymentRecord
  ): Promise<LeaguePaymentRecord | undefined> => {
    const [row] = await db
      .update(leaguePayment)
      .set({
        paidAt: now,
        status: "succeeded",
        stripeCheckoutSessionId: sessionId,
        stripePaymentIntentId: paymentIntentId,
        updatedAt: now,
      })
      .where(
        and(
          eq(leaguePayment.id, snapshot.id),
          inArray(leaguePayment.status, ["pending", "failed", "expired"]),
          snapshot.stripeCheckoutSessionId
            ? eq(
                leaguePayment.stripeCheckoutSessionId,
                snapshot.stripeCheckoutSessionId
              )
            : isNull(leaguePayment.stripeCheckoutSessionId)
        )
      )
      .returning();
    return row;
  };
  if (!updated) {
    updated = await claimSucceeded(payment);
  }
  if (!updated) {
    // The row changed between our read and the conditional update. If it now
    // points at this session and is still claimable or already succeeded with
    // this intent, reconcile; otherwise this capture was superseded by a
    // rotation or another payment and must be refunded.
    const [latest] = await db
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.id, payment.id))
      .limit(1);
    if (
      latest?.status === "refunded" &&
      latest.stripePaymentIntentId === paymentIntentId
    ) {
      return;
    }
    const latestMatches =
      latest !== undefined &&
      latest.status !== "refunded" &&
      latest.leagueId === leagueId &&
      latest.amountCents === amountTotal &&
      latest.currency === currency &&
      latest.stripeCheckoutSessionId === sessionId;
    if (
      latestMatches &&
      latest.status === "succeeded" &&
      latest.stripePaymentIntentId === paymentIntentId
    ) {
      priorStatus = "succeeded";
      updated = latest;
    } else if (
      latestMatches &&
      (latest.status === "pending" ||
        latest.status === "failed" ||
        latest.status === "expired")
    ) {
      priorStatus = latest.status;
      updated = await claimSucceeded(latest);
    }
    if (!updated) {
      let memberUserId: string | null =
        latest?.userId ?? payment?.userId ?? null;
      if (!memberUserId) {
        const [memberRow] = await db
          .select({ userId: leagueRosterMember.userId })
          .from(leagueRosterMember)
          .where(eq(leagueRosterMember.id, rosterMemberId))
          .limit(1);
        memberUserId = memberRow?.userId ?? null;
      }
      await refundOrphanedLeagueCapture(db, env, {
        leagueId,
        payment: latest ?? payment ?? null,
        paymentIntentId,
        sessionId,
        userId: memberUserId,
      });
      return;
    }
  }
  if (!updated) {
    return;
  }
  const [[record], [member]] = await Promise.all([
    db.select().from(league).where(eq(league.id, leagueId)).limit(1),
    db
      .select({
        active: leagueRosterMember.active,
        paymentStatus: leagueRosterMember.paymentStatus,
      })
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.id, rosterMemberId))
      .limit(1),
  ]);
  // A succeeded row is only re-processed to reconcile a retried webhook; a
  // late capture after leave/expiry/removal or a stale attempt is refunded.
  const staleCapture = priorStatus !== "pending" && priorStatus !== "succeeded";
  const shouldRefund =
    !record || record.status === "cancelled" || !member?.active || staleCapture;
  if (shouldRefund) {
    await refundLeaguePayment(db, env, updated, {
      leagueName: record?.name ?? null,
    });
    return;
  }
  await markRosterPaid(db, rosterMemberId, now);
  try {
    await advanceAutonomousLeague(db, env, leagueId, now);
  } catch (error) {
    console.error("Autonomous league advance after payment failed:", error);
  }
};

const expireLeagueCheckout = async (
  db: Db,
  object: Record<string, unknown>,
  metadata: Record<string, unknown> | null
): Promise<void> => {
  const rosterMemberId = metadata
    ? getString(metadata, "roster_member_id")
    : null;
  const sessionId = getString(object, "id");
  if (!(rosterMemberId && sessionId)) {
    return;
  }
  const [payment] = await db
    .select()
    .from(leaguePayment)
    .where(eq(leaguePayment.rosterMemberId, rosterMemberId))
    .limit(1);
  if (
    !payment ||
    payment.status !== "pending" ||
    payment.stripeCheckoutSessionId !== sessionId
  ) {
    return;
  }
  const now = new Date();
  const [expired] = await db
    .update(leaguePayment)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(leaguePayment.id, payment.id),
        eq(leaguePayment.status, "pending"),
        eq(leaguePayment.stripeCheckoutSessionId, sessionId)
      )
    )
    .returning({ id: leaguePayment.id });
  if (!expired) {
    return;
  }
  const [member] = await db
    .select()
    .from(leagueRosterMember)
    .where(eq(leagueRosterMember.id, rosterMemberId))
    .limit(1);
  if (member?.active && member.paymentStatus === "pending") {
    const statements: BatchItem<"sqlite">[] = [];
    if (member.teamId) {
      statements.push(
        db
          .update(leagueRosterMember)
          .set({ subForUserId: null, updatedAt: now })
          .where(
            and(
              eq(leagueRosterMember.teamId, member.teamId),
              eq(leagueRosterMember.subForUserId, member.userId)
            )
          )
      );
    }
    statements.push(
      db
        .update(leagueRosterMember)
        .set({
          active: false,
          squadLine: "STARTER",
          subForUserId: null,
          teamId: null,
          updatedAt: now,
        })
        .where(eq(leagueRosterMember.id, rosterMemberId)),
      db
        .update(league)
        .set({
          currentUnits: sql`(select count(*) from ${leagueRosterMember} where ${leagueRosterMember.leagueId} = ${payment.leagueId} and ${leagueRosterMember.active} = 1)`,
          updatedAt: now,
        })
        .where(eq(league.id, payment.leagueId))
    );
    await db.batch(asBatch(statements));
  }
};

/**
 * Stripe webhook branch for league entry checkouts. Returns true when the
 * event belongs to a league payment (handled or deliberately ignored) so the
 * tournament/ad handlers don't see it.
 */
export const processLeagueCheckoutEvent = async (
  db: Db,
  env: AppEnv["Bindings"],
  eventType: string,
  object: Record<string, unknown>
): Promise<boolean> => {
  const metadata = getRecord(object, "metadata");
  const kind = metadata ? getString(metadata, "kind") : null;
  if (kind !== "league") {
    return false;
  }
  if (eventType === "checkout.session.completed") {
    await completeLeagueCheckout(db, env, object, metadata);
  } else if (eventType === "checkout.session.expired") {
    await expireLeagueCheckout(db, object, metadata);
  }
  return true;
};
