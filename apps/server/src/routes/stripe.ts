import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import {
  casterProfile,
  castingJob,
  castingJobOffer,
  event,
  eventPayment,
  eventRegistration,
  organization,
  organizationMember,
  userSubscription,
  webhookEvent,
} from "@rallycaststv/db/schema/domain";
import { PLATFORM_FEE_BASIS_POINTS } from "@rallycaststv/env/platform-fees";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { processAdBudgetCompleted } from "../lib/ads";
import { createId } from "../lib/ids";
import { readJsonPayload } from "../lib/json";
import { processLeagueCheckoutEvent } from "../lib/league/payments";
import { createNotification } from "../lib/notifications";
import {
  getStripeNumber as getNumber,
  getStripeRecord as getRecord,
  getStripeString as getString,
  STRIPE_API_VERSION,
  STRIPE_REQUEST_TIMEOUT_MS,
  stripeForm,
} from "../lib/stripe-form";
import {
  PRO_TRIAL_DAYS,
  ensureProPriceId,
  fetchStripeSubscription,
  proEntitled,
  stripeGetJson,
  syncSubscriptionFromStripe,
  userProEntitled,
} from "../lib/subscriptions";
import type { AppEnv } from "../lib/types";
import { requireAuth } from "../middleware/auth";
import { requireVerifiedAuth } from "../middleware/security";

/**
 * Unified platform take rate on money flows: 10% on event entry fees and
 * casting payouts. RallyCasts Pro members pay half the casting fee.
 * Stripe's own processing (~2.9% + 30c) comes out of the recipient's
 * side; this fee is the RallyCasts cut.
 */
const APPLICATION_FEE_BASIS_POINTS = PLATFORM_FEE_BASIS_POINTS;
/** RallyCasts Pro members pay this much less on casting requests. */
const PRO_CASTING_DISCOUNT_BASIS_POINTS = 500;

const stripeJson = async <T>(
  path: string,
  secret: string,
  body: Record<string, unknown>
): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    STRIPE_REQUEST_TIMEOUT_MS
  );
  try {
    const response = await fetch(`https://api.stripe.com${path}`, {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        "Stripe-Version": STRIPE_API_VERSION,
      },
      method: "POST",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Stripe request failed (${response.status})`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
};

// Re-exported for existing callers (ads, casting jobs); the implementation
// lives in lib/stripe-form so league payment modules can share it.
export { stripeForm } from "../lib/stripe-form";

const hexToBytes = (value: string): Uint8Array | null => {
  if (value.length % 2 !== 0 || !/^[a-f\d]+$/iu.test(value)) {
    return null;
  }
  return new Uint8Array(
    Array.from({ length: value.length / 2 }, (_, index) =>
      Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
    )
  );
};

const verifyStripeSignature = async (
  payload: string,
  header: string | undefined,
  secret: string
): Promise<boolean> => {
  if (!header) {
    return false;
  }
  const parts = new Map(
    header.split(",").map((part) => {
      const [key, value] = part.split("=", 2);
      return [key, value] as const;
    })
  );
  const timestamp = parts.get("t");
  const signature = parts.get("v1");
  const timestampSeconds = Number(timestamp);
  const signatureBytes = signature ? hexToBytes(signature) : null;
  if (
    !timestamp ||
    !signatureBytes ||
    !Number.isFinite(timestampSeconds) ||
    Math.abs(Date.now() / 1000 - timestampSeconds) > 300
  ) {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes as BufferSource,
    new TextEncoder().encode(`${timestamp}.${payload}`)
  );
};

const CASTER_OFFER_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * A paid request is only now worth a caster's time: reopen its pending
 * offers for two hours and ping each caster. Ids are stable, so a webhook
 * retry does not ping twice.
 */
const notifyOfferedCasters = async (
  db: ReturnType<typeof createDb>,
  env: AppEnv["Bindings"],
  jobId: string
) => {
  const [job] = await db
    .select({
      notes: castingJob.notes,
      requestedHours: castingJob.requestedHours,
      requesterUserId: castingJob.requesterUserId,
    })
    .from(castingJob)
    .where(eq(castingJob.id, jobId))
    .limit(1);
  if (!job) {
    return;
  }
  const offers = await db
    .update(castingJobOffer)
    .set({ expiresAt: new Date(Date.now() + CASTER_OFFER_WINDOW_MS) })
    .where(
      and(
        eq(castingJobOffer.jobId, jobId),
        eq(castingJobOffer.status, "pending")
      )
    )
    .returning({ casterUserId: castingJobOffer.casterUserId });
  const hours = `${job.requestedHours} hr${job.requestedHours === 1 ? "" : "s"}`;
  await Promise.all(
    offers.map((offer) =>
      createNotification(
        db,
        {
          actorUserId: job.requesterUserId,
          body: `${job.notes ?? "Casting request"} · ${hours} · paid. Tap to accept.`,
          entityId: jobId,
          entityType: "casting_job",
          href: "/u/casts",
          id: `caster-request:${jobId}:${offer.casterUserId}`,
          title: "Caster needed nearby",
          type: "casting_job",
          userId: offer.casterUserId,
        },
        env
        // Already sent on an earlier delivery of this webhook.
      ).catch(() => null)
    )
  );
};

/**
 * Approved extra hours on a paid casting order were paid: extend the
 * order, and fold the platform fee into the stored split so the caster's
 * payout on completion includes 90% of the extension. Replays are no-ops.
 */
const applyPaidCastingExtension = async (
  db: ReturnType<typeof createDb>,
  jobId: string,
  hours: number,
  paymentIntentId: string,
  amountCents: number,
  stripeSecret?: string
) => {
  const [job] = await db
    .select({
      applicationFeeCents: castingJob.applicationFeeCents,
      endsAt: castingJob.endsAt,
      extensionPaymentIntentId: castingJob.extensionPaymentIntentId,
      requestedHours: castingJob.requestedHours,
      startsAt: castingJob.startsAt,
    })
    .from(castingJob)
    .where(eq(castingJob.id, jobId))
    .limit(1);
  if (!job || job.extensionPaymentIntentId === paymentIntentId) {
    return;
  }
  // One paid extension per order: a second paid checkout is refunded in
  // full instead of stacking hours and overwriting the first charge.
  if (job.extensionPaymentIntentId) {
    if (stripeSecret) {
      await stripeForm(
        "/v1/refunds",
        stripeSecret,
        { payment_intent: paymentIntentId },
        `cast-ext-dup-refund:${paymentIntentId}`
      );
    }
    return;
  }
  const feeCents = Math.round(
    (amountCents * APPLICATION_FEE_BASIS_POINTS) / 10_000
  );
  await db
    .update(castingJob)
    .set({
      applicationFeeCents: job.applicationFeeCents + feeCents,
      endsAt: new Date(
        (job.endsAt ?? job.startsAt).getTime() + hours * 3_600_000
      ),
      extensionChargedCents: amountCents,
      extensionPaymentIntentId: paymentIntentId,
      extensionRequestedAt: null,
      extensionRequestedHours: null,
      requestedHours: job.requestedHours + hours,
    })
    .where(eq(castingJob.id, jobId));
};

// oxlint-disable-next-line complexity -- Payment validation and registration reconciliation are intentionally explicit.
const processCheckoutCompleted = async (
  db: ReturnType<typeof createDb>,
  env: AppEnv["Bindings"],
  session: Record<string, unknown>,
  stripeSecret?: string
) => {
  // Casting payouts: mark the job paid when a request covers it.
  const metadata = getRecord(session, "metadata");
  const castingJobId = metadata ? getString(metadata, "casting_job_id") : null;
  if (castingJobId) {
    const paymentIntentId = getString(session, "payment_intent");
    const extensionHours = Number(
      metadata ? getString(metadata, "casting_extension_hours") : null
    );
    if (paymentIntentId && extensionHours > 0) {
      await applyPaidCastingExtension(
        db,
        castingJobId,
        extensionHours,
        paymentIntentId,
        getNumber(session, "amount_total") ?? 0,
        stripeSecret
      );
      return;
    }
    if (paymentIntentId) {
      await db
        .update(castingJob)
        .set({
          paidAt: new Date(),
          paymentStatus: "paid",
          stripePaymentIntentId: paymentIntentId,
        })
        .where(eq(castingJob.id, castingJobId));
      await notifyOfferedCasters(db, env, castingJobId);
    }
    return;
  }
  const registrationId = metadata
    ? getString(metadata, "registration_id")
    : null;
  if (!registrationId) {
    return;
  }
  const sessionId = getString(session, "id");
  const paymentIntentId = getString(session, "payment_intent");
  const clientReferenceId = getString(session, "client_reference_id");
  const paymentStatus = getString(session, "payment_status");
  const mode = getString(session, "mode");
  const currency = getString(session, "currency");
  const paidAmountCents = getNumber(session, "amount_total");
  const [pendingRegistration] = await db
    .select()
    .from(eventRegistration)
    .where(eq(eventRegistration.id, registrationId))
    .limit(1);
  if (!pendingRegistration) {
    return;
  }
  const [eventRecord] = await db
    .select()
    .from(event)
    .where(eq(event.id, pendingRegistration.eventId))
    .limit(1);
  const metadataEventId = metadata ? getString(metadata, "event_id") : null;
  if (
    !eventRecord ||
    !sessionId ||
    !paymentIntentId ||
    clientReferenceId !== registrationId ||
    metadataEventId !== eventRecord.id ||
    paymentStatus !== "paid" ||
    mode !== "payment" ||
    currency !== eventRecord.currency ||
    paidAmountCents !== eventRecord.entryFeeCents ||
    (pendingRegistration.stripeCheckoutSessionId !== null &&
      pendingRegistration.stripeCheckoutSessionId !== sessionId)
  ) {
    return;
  }
  if (pendingRegistration.paymentStatus === "paid") {
    return;
  }
  const [pendingPayment] = await db
    .select()
    .from(eventPayment)
    .where(eq(eventPayment.registrationId, registrationId))
    .limit(1);
  if (!pendingPayment) {
    throw new Error("Payment record is missing for checkout session");
  }
  if (
    pendingPayment.amountCents !== eventRecord.entryFeeCents ||
    !["pending", "succeeded"].includes(pendingPayment.status) ||
    (pendingPayment.stripeCheckoutSessionId !== null &&
      pendingPayment.stripeCheckoutSessionId !== sessionId) ||
    (pendingPayment.stripePaymentIntentId !== null &&
      pendingPayment.stripePaymentIntentId !== paymentIntentId)
  ) {
    return;
  }
  if (eventRecord.status === "cancelled") {
    if (!stripeSecret) {
      throw new Error("Stripe is required to refund a cancelled event");
    }
    const refund = await stripeForm<Record<string, unknown>>(
      "/v1/refunds",
      stripeSecret,
      { payment_intent: paymentIntentId },
      `refund/${pendingPayment.id}`
    );
    const refundId = getString(refund, "id");
    if (!refundId) {
      throw new Error("Stripe returned an invalid refund");
    }
    const [refundedPayment] = await db
      .update(eventPayment)
      .set({
        status: "refunded",
        stripePaymentIntentId: paymentIntentId,
        stripeRefundId: refundId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(eventPayment.id, pendingPayment.id),
          inArray(eventPayment.status, ["pending", "succeeded"])
        )
      )
      .returning({ id: eventPayment.id });
    if (!refundedPayment) {
      return;
    }
    await db
      .update(eventRegistration)
      .set({
        paymentStatus: "refunded",
        status: "cancelled",
        updatedAt: new Date(),
      })
      .where(eq(eventRegistration.id, registrationId));
    await createNotification(
      db,
      {
        body: `Your ${eventRecord.name} registration was refunded because the event was cancelled.`,
        entityId: eventRecord.id,
        entityType: "event",
        href: `/events/${eventRecord.id}`,
        title: "Cancelled event payment refunded",
        type: "event",
        userId: pendingRegistration.userId,
      },
      env
    );
    return;
  }
  const registrationStatusExpression =
    eventRecord.capacity === null
      ? "registered"
      : sql`CASE WHEN (
          SELECT COUNT(*)
          FROM event_registration AS active_registration
          WHERE active_registration.event_id = ${pendingRegistration.eventId}
            AND active_registration.id != ${registrationId}
            AND active_registration.status NOT IN ('cancelled', 'pending_payment')
        ) < ${eventRecord.capacity} THEN 'registered' ELSE 'waitlisted' END`;
  const [succeededPayment] = await db
    .update(eventPayment)
    .set({
      status: "succeeded",
      stripePaymentIntentId: paymentIntentId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(eventPayment.registrationId, registrationId),
        inArray(eventPayment.status, ["pending", "succeeded"])
      )
    )
    .returning({ id: eventPayment.id });
  if (!succeededPayment) {
    return;
  }
  const [registration] = await db
    .update(eventRegistration)
    .set({
      paidAmountCents,
      paymentStatus: "paid",
      status:
        registrationStatusExpression as typeof eventRegistration.$inferInsert.status,
      stripeCheckoutSessionId: sessionId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(eventRegistration.id, registrationId),
        eq(eventRegistration.paymentStatus, "pending")
      )
    )
    .returning();
  const registrationStatus =
    registration?.status === "waitlisted" ? "waitlisted" : "registered";
  if (!registration) {
    return;
  }
  await createNotification(
    db,
    {
      body:
        registrationStatus === "waitlisted"
          ? "Your payment is confirmed. The field is full, so you are on the paid waitlist."
          : "Your payment is confirmed and your tournament spot is secured.",
      entityId: registration.eventId,
      entityType: "event",
      href: `/events/${registration.eventId}`,
      title:
        registrationStatus === "waitlisted"
          ? "Tournament waitlist confirmed"
          : "Tournament registration confirmed",
      type: "event",
      userId: registration.userId,
    },
    env
  );
};

/**
 * RallyCasts Pro webhook handling: subscription-mode checkouts and the
 * subscription lifecycle. Returns true when the event belongs to Pro so
 * the caller can skip the tournament and ad payment paths.
 */
const processProSubscriptionEvent = async (
  db: ReturnType<typeof createDb>,
  secret: string | undefined,
  eventType: string | null,
  object: Record<string, unknown> | null
): Promise<boolean> => {
  if (!secret || !eventType) {
    return false;
  }
  const isCheckout = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
  ].includes(eventType);
  const isSubscriptionEvent = [
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
  ].includes(eventType);

  if (isSubscriptionEvent && object) {
    // Portal cancellations, upgrades, and payment retries all land here;
    // each sync rewrites the entitlement flag.
    await syncSubscriptionFromStripe(db, secret, object);
    return true;
  }
  if (!isCheckout || !object) {
    return false;
  }
  if (getString(object, "mode") !== "subscription") {
    return false;
  }
  const subscriptionId = getString(object, "subscription");
  if (!subscriptionId) {
    return true;
  }
  const subscription = await fetchStripeSubscription(secret, subscriptionId);
  if (subscription) {
    await syncSubscriptionFromStripe(db, secret, subscription);
  }
  return true;
};

export const stripeRouter = new Hono<AppEnv>()
  .get("/status", (c) =>
    c.json(
      {
        accountsApi: "v2",
        checkout: "hosted",
        configured: Boolean(c.env.STRIPE_SECRET_KEY),
        payments: "destination_charges",
      },
      HttpStatusCodes.OK
    )
  )
  .post(
    "/connect/:organizationId/onboarding",
    requireAuth,
    requireVerifiedAuth,
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const organizationId = c.req.param("organizationId");
      const [membership] = await db
        .select({ organization, role: organizationMember.role })
        .from(organizationMember)
        .innerJoin(
          organization,
          eq(organizationMember.organizationId, organization.id)
        )
        .where(
          and(
            eq(organizationMember.organizationId, organizationId),
            eq(organizationMember.userId, authUser.id)
          )
        )
        .limit(1);
      if (!membership || membership.role !== "owner") {
        return c.json(
          { message: "Only organization owners can manage payouts" },
          HttpStatusCodes.FORBIDDEN
        );
      }

      let accountId = membership.organization.stripeAccountId;
      if (!accountId) {
        const account = await stripeJson<Record<string, unknown>>(
          "/v2/core/accounts",
          secret,
          {
            configuration: {
              recipient: {
                capabilities: {
                  stripe_balance: { stripe_transfers: { requested: true } },
                },
              },
            },
            contact_email: authUser.email,
            dashboard: "express",
            defaults: {
              responsibilities: {
                fees_collector: "application",
                losses_collector: "application",
              },
            },
            display_name: membership.organization.name,
          }
        );
        const createdAccountId = getString(account, "id");
        if (!createdAccountId) {
          return c.json(
            { message: "Stripe returned an invalid account" },
            HttpStatusCodes.BAD_GATEWAY
          );
        }
        accountId = createdAccountId;
        await db
          .update(organization)
          .set({
            stripeAccountId: accountId,
            stripeOnboardingStatus: "pending",
          })
          .where(eq(organization.id, organizationId));
      }

      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      const link = await stripeJson<Record<string, unknown>>(
        "/v2/core/account_links",
        secret,
        {
          account: accountId,
          use_case: {
            account_onboarding: {
              collection_options: { fields: "eventually_due" },
              configurations: ["recipient"],
              refresh_url: `${appUrl}/events/organizers/${membership.organization.slug}/manage?stripe=refresh`,
              return_url: `${appUrl}/events/organizers/${membership.organization.slug}/manage?stripe=return`,
            },
            type: "account_onboarding",
          },
        }
      );
      const linkUrl = getString(link, "url");
      if (!linkUrl) {
        return c.json(
          { message: "Stripe returned an invalid onboarding link" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      return c.json({ url: linkUrl }, HttpStatusCodes.OK);
    }
  )
  // oxlint-disable-next-line complexity -- Checkout validates identity, capacity, and payment configuration before creating a session.
  .post(
    "/events/:eventId/checkout",
    requireAuth,
    requireVerifiedAuth,
    // eslint-disable-next-line complexity -- Checkout validates identity, capacity, and payment configuration before creating a session.
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const eventId = c.req.param("eventId");
      const [record] = await db
        .select({ event, organization })
        .from(event)
        .leftJoin(organization, eq(event.organizationId, organization.id))
        .where(eq(event.id, eventId))
        .limit(1);
      if (!record || record.event.status !== "published") {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (record.event.entryFeeCents <= 0) {
        return c.json(
          { message: "This event does not require payment" },
          HttpStatusCodes.BAD_REQUEST
        );
      }
      if (
        record.event.registrationDeadline &&
        record.event.registrationDeadline.getTime() < Date.now()
      ) {
        return c.json(
          { message: "Registration is closed" },
          HttpStatusCodes.CONFLICT
        );
      }

      const [existing] = await db
        .select()
        .from(eventRegistration)
        .where(
          and(
            eq(eventRegistration.eventId, eventId),
            eq(eventRegistration.userId, authUser.id)
          )
        )
        .limit(1);
      if (existing?.paymentStatus === "paid") {
        return c.json(
          { message: "You are already registered" },
          HttpStatusCodes.CONFLICT
        );
      }
      const registrationId = existing?.id ?? createId();
      const registrationWrite = existing
        ? db
            .update(eventRegistration)
            .set({
              paymentStatus: "pending",
              status: "pending_payment",
              updatedAt: new Date(),
            })
            .where(eq(eventRegistration.id, registrationId))
        : db.insert(eventRegistration).values({
            eventId,
            id: registrationId,
            paymentStatus: "pending",
            status: "pending_payment",
            userId: authUser.id,
          });
      await registrationWrite;

      const applicationFeeCents = Math.round(
        (record.event.entryFeeCents * APPLICATION_FEE_BASIS_POINTS) / 10_000
      );
      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      const values: Record<string, string> = {
        cancel_url: `${appUrl}/events/${eventId}?checkout=cancelled`,
        client_reference_id: registrationId,
        customer_email: authUser.email,
        integration_identifier: `rallycasts-checkout-${registrationId
          .replaceAll(/[^a-z]/giu, "")
          .toLowerCase()
          .padEnd(8, "a")
          .slice(0, 8)}`,
        "line_items[0][price_data][currency]": record.event.currency,
        "line_items[0][price_data][product_data][name]": record.event.name,
        "line_items[0][price_data][unit_amount]": String(
          record.event.entryFeeCents
        ),
        "line_items[0][quantity]": "1",
        "metadata[event_id]": eventId,
        "metadata[registration_id]": registrationId,
        mode: "payment",
        submit_type: "book",
        success_url: `${appUrl}/events/${eventId}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      };
      if (record.organization?.stripeAccountId) {
        values["payment_intent_data[application_fee_amount]"] =
          String(applicationFeeCents);
        values["payment_intent_data[transfer_data][destination]"] =
          record.organization.stripeAccountId;
      }
      const session = await stripeForm<Record<string, unknown>>(
        "/v1/checkout/sessions",
        secret,
        values,
        `checkout/${registrationId}`
      );
      const sessionId = getString(session, "id");
      const checkoutUrl = getString(session, "url");
      if (!(sessionId && checkoutUrl)) {
        return c.json(
          { message: "Stripe returned an invalid checkout session" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      await db
        .update(eventRegistration)
        .set({ stripeCheckoutSessionId: sessionId, updatedAt: new Date() })
        .where(eq(eventRegistration.id, registrationId));
      await db
        .insert(eventPayment)
        .values({
          amountCents: record.event.entryFeeCents,
          applicationFeeCents: record.organization?.stripeAccountId
            ? applicationFeeCents
            : 0,
          eventId,
          id: createId(),
          registrationId,
          stripeCheckoutSessionId: sessionId,
          userId: authUser.id,
        })
        .onConflictDoUpdate({
          set: {
            amountCents: record.event.entryFeeCents,
            applicationFeeCents: record.organization?.stripeAccountId
              ? applicationFeeCents
              : 0,
            eventId,
            stripeCheckoutSessionId: sessionId,
            updatedAt: new Date(),
          },
          target: eventPayment.registrationId,
        });
      return c.json({ checkoutUrl }, HttpStatusCodes.CREATED);
    }
  )
  .post(
    "/events/:eventId/refund",
    requireAuth,
    requireVerifiedAuth,
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const eventId = c.req.param("eventId");
      const [record] = await db
        .select({
          event,
          payment: eventPayment,
          registration: eventRegistration,
        })
        .from(eventRegistration)
        .innerJoin(event, eq(eventRegistration.eventId, event.id))
        .innerJoin(
          eventPayment,
          eq(eventPayment.registrationId, eventRegistration.id)
        )
        .where(
          and(
            eq(eventRegistration.eventId, eventId),
            eq(eventRegistration.userId, authUser.id),
            eq(eventRegistration.paymentStatus, "paid"),
            eq(eventPayment.status, "succeeded")
          )
        )
        .limit(1);
      if (!record?.payment.stripePaymentIntentId) {
        return c.json(
          { message: "Refundable payment not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      const refundAllowed =
        record.event.status === "cancelled" ||
        (record.event.registrationDeadline
          ? Date.now() < record.event.registrationDeadline.getTime()
          : Date.now() < record.event.startsAt.getTime());
      if (!refundAllowed) {
        return c.json(
          { message: "The self-service refund deadline has passed" },
          HttpStatusCodes.CONFLICT
        );
      }
      const refund = await stripeForm<Record<string, unknown>>(
        "/v1/refunds",
        secret,
        { payment_intent: record.payment.stripePaymentIntentId },
        `refund/${record.payment.id}`
      );
      const refundId = getString(refund, "id");
      if (!refundId) {
        return c.json(
          { message: "Stripe returned an invalid refund" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      const [refundedPayment] = await db
        .update(eventPayment)
        .set({
          status: "refunded",
          stripeRefundId: refundId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(eventPayment.id, record.payment.id),
            eq(eventPayment.status, "succeeded")
          )
        )
        .returning({ id: eventPayment.id });
      if (!refundedPayment) {
        return c.json({ refunded: true }, HttpStatusCodes.OK);
      }
      await db
        .update(eventRegistration)
        .set({
          paymentStatus: "refunded",
          status: "cancelled",
          updatedAt: new Date(),
        })
        .where(eq(eventRegistration.id, record.registration.id));
      await createNotification(
        db,
        {
          body: `Your ${record.event.name} registration was refunded in full.`,
          entityId: eventId,
          entityType: "event",
          href: `/events/${eventId}`,
          title: "Tournament refund submitted",
          type: "event",
          userId: authUser.id,
        },
        c.env
      );
      return c.json({ refunded: true }, HttpStatusCodes.OK);
    }
  )
  .post(
    "/pro/checkout",
    requireAuth,
    requireVerifiedAuth,
    zValidator("json", z.object({ interval: z.enum(["month", "year"]) })),
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const { interval } = c.req.valid("json");
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }

      // An active Pro subscription manages itself through the billing
      // portal rather than a second checkout.
      const [existing] = await db
        .select({ status: userSubscription.status })
        .from(userSubscription)
        .where(eq(userSubscription.userId, authUser.id))
        .limit(1);
      if (existing && proEntitled(existing.status)) {
        return c.json(
          { alreadySubscribed: true, message: "Pro is already active" },
          HttpStatusCodes.CONFLICT
        );
      }

      const priceId = await ensureProPriceId(secret, interval);
      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      const session = await stripeForm<Record<string, unknown>>(
        "/v1/checkout/sessions",
        secret,
        {
          cancel_url: `${appUrl}/u?checkout=pro_cancel`,
          client_reference_id: authUser.id,
          customer_email: authUser.email,
          "line_items[0][price]": priceId,
          "line_items[0][quantity]": "1",
          "metadata[interval]": interval,
          "metadata[plan]": "rallycasts_pro",
          "metadata[userId]": authUser.id,
          mode: "subscription",
          "subscription_data[metadata][plan]": "rallycasts_pro",
          "subscription_data[metadata][userId]": authUser.id,
          "subscription_data[trial_period_days]": String(PRO_TRIAL_DAYS),
          success_url: `${appUrl}/u?checkout=pro_success`,
        }
      );
      const checkoutUrl = getString(session, "url");
      if (!checkoutUrl) {
        return c.json(
          { message: "Stripe returned an invalid checkout session" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      return c.json({ url: checkoutUrl }, HttpStatusCodes.OK);
    }
  )
  .get("/pro/subscription", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    const [existing] = await db
      .select({
        cancelAtPeriodEnd: userSubscription.cancelAtPeriodEnd,
        currentPeriodEnd: userSubscription.currentPeriodEnd,
        interval: userSubscription.interval,
        status: userSubscription.status,
        trialEndsAt: userSubscription.trialEndsAt,
      })
      .from(userSubscription)
      .where(eq(userSubscription.userId, authUser.id))
      .limit(1);
    return c.json(
      {
        subscription: existing
          ? {
              ...existing,
              entitled: proEntitled(existing.status),
            }
          : null,
      },
      HttpStatusCodes.OK
    );
  })
  .post("/pro/portal", requireAuth, requireVerifiedAuth, async (c) => {
    const secret = c.env.STRIPE_SECRET_KEY;
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    if (!secret) {
      return c.json(
        { message: "Stripe is not configured" },
        HttpStatusCodes.SERVICE_UNAVAILABLE
      );
    }
    const [existing] = await db
      .select({ stripeCustomerId: userSubscription.stripeCustomerId })
      .from(userSubscription)
      .where(eq(userSubscription.userId, authUser.id))
      .limit(1);
    if (!existing) {
      return c.json(
        { message: "No Pro subscription found" },
        HttpStatusCodes.NOT_FOUND
      );
    }

    // The portal needs a configuration; create the default one on first
    // use so launch does not depend on dashboard setup.
    const configurations = await stripeGetJson<Record<string, unknown>>(
      "/v1/billing_portal/configurations",
      secret,
      { limit: "1" }
    ).catch(() => null);
    const hasConfiguration =
      Array.isArray(configurations?.data) &&
      (configurations.data as unknown[]).length > 0;
    if (!hasConfiguration) {
      await stripeForm("/v1/billing_portal/configurations", secret, {
        "business_profile[name]": "RallyCasts",
        default: "true",
      }).catch(() => null);
    }

    const appUrl = c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
    const portal = await stripeForm<Record<string, unknown>>(
      "/v1/billing_portal/sessions",
      secret,
      {
        customer: existing.stripeCustomerId,
        return_url: `${appUrl}/u`,
      }
    );
    const portalUrl = getString(portal, "url");
    if (!portalUrl) {
      return c.json(
        { message: "Stripe returned an invalid portal session" },
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    return c.json({ url: portalUrl }, HttpStatusCodes.OK);
  })
  .post(
    "/casting-jobs/:jobId/pay",
    requireAuth,
    requireVerifiedAuth,
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const jobId = c.req.param("jobId");
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }

      const [job] = await db
        .select()
        .from(castingJob)
        .where(eq(castingJob.id, jobId))
        .limit(1);
      if (!job || job.requesterUserId !== authUser.id) {
        return c.json(
          { message: "Casting job not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      // Pay up front, Uber style: the money is charged to the platform and
      // held in escrow. The caster is paid out only when the job completes,
      // and the dispatch pool only sees paid jobs.
      if (job.status !== "requested") {
        return c.json(
          {
            message:
              "Pay when you submit the request; the job is then dispatched to casters.",
          },
          HttpStatusCodes.CONFLICT
        );
      }
      if (job.priceCents <= 0) {
        return c.json(
          { message: "This job has nothing to pay" },
          HttpStatusCodes.CONFLICT
        );
      }
      if (job.paymentStatus !== "unpaid") {
        return c.json({ alreadyPaid: true }, HttpStatusCodes.CONFLICT);
      }

      // The platform fee is computed at payment time and stored on the job:
      // the caster's payout is always 90% of the quoted price. RallyCasts
      // Pro members pay 5% less up front, so the platform's cut halves.
      // Tips are never fee'd or discounted: the caster keeps all of it.
      const proRequester = await userProEntitled(db, authUser.id);
      const feeBaseCents = job.priceCents - job.tipCents;
      const casterPayoutCents =
        job.priceCents -
        Math.round((feeBaseCents * APPLICATION_FEE_BASIS_POINTS) / 10_000);
      const proDiscountCents = proRequester
        ? Math.round(
            (feeBaseCents * PRO_CASTING_DISCOUNT_BASIS_POINTS) / 10_000
          )
        : 0;
      const chargedCents = job.priceCents - proDiscountCents;
      await db
        .update(castingJob)
        .set({
          applicationFeeCents: chargedCents - casterPayoutCents,
          chargedCents,
        })
        .where(eq(castingJob.id, job.id));

      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      const session = await stripeForm<Record<string, unknown>>(
        "/v1/checkout/sessions",
        secret,
        {
          cancel_url: `${appUrl}/u/casts?checkout=cast_cancel`,
          client_reference_id: job.id,
          customer_email: authUser.email,
          "line_items[0][price_data][currency]": job.currency,
          "line_items[0][price_data][product_data][name]":
            "RallyCasts casting request",
          "line_items[0][price_data][unit_amount]": String(chargedCents),
          "line_items[0][quantity]": "1",
          "metadata[casting_job_id]": job.id,
          mode: "payment",
          submit_type: "book",
          success_url: `${appUrl}/u/casts?checkout=cast_success`,
        }
      );
      const checkoutUrl = getString(session, "url");
      if (!checkoutUrl) {
        return c.json(
          { message: "Stripe returned an invalid checkout session" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      return c.json({ url: checkoutUrl }, HttpStatusCodes.OK);
    }
  )
  .post(
    "/caster/payouts/setup",
    requireAuth,
    requireVerifiedAuth,
    async (c) => {
      const secret = c.env.STRIPE_SECRET_KEY;
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }

      const [caster] = await db
        .select({
          displayName: casterProfile.displayName,
          stripeConnectAccountId: casterProfile.stripeConnectAccountId,
        })
        .from(casterProfile)
        .where(eq(casterProfile.userId, authUser.id))
        .limit(1);
      if (!caster) {
        return c.json(
          { message: "Only casters can set up payouts" },
          HttpStatusCodes.FORBIDDEN
        );
      }

      let accountId = caster.stripeConnectAccountId;
      if (!accountId) {
        const account = await stripeJson<Record<string, unknown>>(
          "/v2/core/accounts",
          secret,
          {
            configuration: {
              recipient: {
                capabilities: {
                  stripe_balance: { stripe_transfers: { requested: true } },
                },
              },
            },
            contact_email: authUser.email,
            dashboard: "express",
            defaults: {
              responsibilities: {
                fees_collector: "application",
                losses_collector: "application",
              },
            },
            display_name: caster.displayName ?? authUser.name,
          }
        );
        const createdAccountId = getString(account, "id");
        if (!createdAccountId) {
          return c.json(
            { message: "Stripe returned an invalid account" },
            HttpStatusCodes.BAD_GATEWAY
          );
        }
        accountId = createdAccountId;
        await db
          .update(casterProfile)
          .set({ stripeConnectAccountId: accountId })
          .where(eq(casterProfile.userId, authUser.id));
      }

      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      const link = await stripeJson<Record<string, unknown>>(
        "/v2/core/account_links",
        secret,
        {
          account: accountId,
          use_case: {
            account_onboarding: {
              collection_options: { fields: "eventually_due" },
              configurations: ["recipient"],
              refresh_url: `${appUrl}/u/casts?stripe=refresh`,
              return_url: `${appUrl}/u/casts?stripe=return`,
            },
            type: "account_onboarding",
          },
        }
      );
      const linkUrl = getString(link, "url");
      if (!linkUrl) {
        return c.json(
          { message: "Stripe returned an invalid onboarding link" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      return c.json({ url: linkUrl }, HttpStatusCodes.OK);
    }
  )
  .post("/webhook", async (c) => {
    const secret = c.env.STRIPE_WEBHOOK_SECRET;
    const payload = await readJsonPayload(c.req.raw);
    if (
      !secret ||
      !(await verifyStripeSignature(
        payload.raw,
        c.req.header("Stripe-Signature"),
        secret
      ))
    ) {
      return c.json(
        { message: "Stripe webhook signature is missing or invalid" },
        HttpStatusCodes.UNAUTHORIZED
      );
    }
    if (!payload.ok) {
      return c.json(
        { message: "Invalid webhook payload" },
        HttpStatusCodes.BAD_REQUEST
      );
    }

    const providerEventId = getString(payload.value, "id");
    const eventType = getString(payload.value, "type");
    if (!(providerEventId && eventType)) {
      return c.json(
        { message: "Invalid Stripe webhook payload" },
        HttpStatusCodes.BAD_REQUEST
      );
    }

    const db = createDb(c.env.DB);
    const [inserted] = await db
      .insert(webhookEvent)
      .values({
        eventType,
        id: createId(),
        payloadJson: payload.raw,
        provider: "stripe",
        providerEventId,
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvent.id });
    if (!inserted) {
      const [existing] = await db
        .select({ id: webhookEvent.id, status: webhookEvent.status })
        .from(webhookEvent)
        .where(
          and(
            eq(webhookEvent.provider, "stripe"),
            eq(webhookEvent.providerEventId, providerEventId)
          )
        )
        .limit(1);
      if (existing?.status === "processed") {
        return c.json({ received: true }, HttpStatusCodes.OK);
      }
      if (!existing) {
        return c.json(
          { message: "Webhook could not be recorded" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
    }

    try {
      const data = getRecord(payload.value, "data");
      const object = data ? getRecord(data, "object") : null;
      // RallyCasts Pro lifecycle first; it reports whether it handled the
      // event so tournament and ad payments keep their existing paths.
      const handledByPro = await processProSubscriptionEvent(
        db,
        c.env.STRIPE_SECRET_KEY,
        eventType,
        object
      );
      if (!handledByPro) {
        const handledByLeague = object
          ? await processLeagueCheckoutEvent(db, c.env, eventType, object)
          : false;
        const handledByAds =
          !handledByLeague && object
            ? await processAdBudgetCompleted(db, object)
            : false;
        if (!handledByLeague && !handledByAds && object) {
          await processCheckoutCompleted(
            db,
            c.env,
            object,
            c.env.STRIPE_SECRET_KEY
          );
        }
      }
      await db
        .update(webhookEvent)
        .set({ processedAt: new Date(), status: "processed" })
        .where(
          and(
            eq(webhookEvent.provider, "stripe"),
            eq(webhookEvent.providerEventId, providerEventId)
          )
        );
    } catch (error) {
      await db
        .update(webhookEvent)
        .set({ status: "failed" })
        .where(
          and(
            eq(webhookEvent.provider, "stripe"),
            eq(webhookEvent.providerEventId, providerEventId)
          )
        );
      console.error(
        JSON.stringify({
          event: "stripe_webhook_processing_failed",
          message: error instanceof Error ? error.message : "unknown error",
          providerEventId,
        })
      );
      return c.json(
        { message: "Stripe webhook processing failed" },
        HttpStatusCodes.SERVICE_UNAVAILABLE
      );
    }

    return c.json({ eventType, received: true }, HttpStatusCodes.ACCEPTED);
  });
