import { createDb } from "@rallycaststv/db";
import { organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leaguePayment,
  leagueRosterMember,
} from "@rallycaststv/db/schema/leagues";
import { platformFeeCents } from "@rallycaststv/env/platform-fees";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import {
  expireLeagueCheckoutSession,
  LEAGUE_CHECKOUT_HOLD_MS,
  leagueHasStarted,
  refundLeaguePayment,
} from "../../lib/league/payments";
import { stripeForm } from "../../lib/stripe-form";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import { requireVerifiedAuth } from "../../middleware/security";
import { queueLeagueSync } from "./response";
import { errorBody, findRosterMember, readJsonBody } from "./route-helpers";
import { recomputeCurrentUnits, validationFailureBody } from "./shared";

const CHECKOUT_IDEMPOTENCY_BUCKET_MS = 5 * 60 * 1000;
/** Stripe requires expires_at at least 30 minutes ahead; keep a cushion. */
const CHECKOUT_EXPIRY_CUSHION_MS = 61 * 1000;
const LEAGUE_CHECKOUT_CURRENCY = "usd";

const sha256Hex = async (values: Record<string, string>): Promise<string> => {
  const canonical = Object.keys(values)
    .toSorted()
    .map((key) => `${key}=${values[key]}`)
    .join("\n");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical)
  );
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const checkoutBodySchema = z.object({
  returnTo: z
    .string()
    .trim()
    .max(500)
    .regex(/^(?:https?|rallycaststv):\/\//iu)
    .optional(),
});

const allowedReturnTo = (returnTo: string, corsOrigin: string | undefined) => {
  let url: URL;
  try {
    url = new URL(returnTo);
  } catch {
    return false;
  }
  if (url.protocol === "rallycaststv:") {
    return true;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return false;
  }
  const origins = (corsOrigin ?? "http://localhost:3001")
    .split(",")
    .map((value) => {
      try {
        return new URL(value.trim()).origin;
      } catch {
        return null;
      }
    })
    .filter((value): value is string => value !== null);
  return origins.includes(url.origin);
};

const NOT_AUTONOMOUS = () =>
  errorBody(
    "LEAGUE_NOT_AUTONOMOUS",
    "This league does not use autonomous park play"
  );

const orgCanCharge = (record: {
  stripeAccountId: string | null;
  stripeOnboardingStatus: string;
}) =>
  Boolean(record.stripeAccountId) &&
  record.stripeOnboardingStatus === "complete";

const checkoutUrlFor = (args: {
  appUrl: string;
  leagueId: string;
  returnTo?: string;
}) => {
  const base = args.returnTo ?? `${args.appUrl}/leagues/${args.leagueId}`;
  const build = (status: "cancel" | "success") => {
    const url = new URL(base);
    url.searchParams.set("checkout", status);
    return url.toString();
  };
  return { cancel: build("cancel"), success: build("success") };
};

export const checkoutRouter = new Hono<AppEnv>()
  // oxlint-disable-next-line complexity -- Checkout validates league, org, and roster preconditions explicitly.
  .post("/:id/checkout", requireAuth, requireVerifiedAuth, async (c) => {
    const parsed = checkoutBodySchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    if (
      parsed.data.returnTo &&
      !allowedReturnTo(parsed.data.returnTo, c.env.CORS_ORIGIN)
    ) {
      return c.json(
        errorBody("VALIDATION_ERROR", "returnTo must match the app origin", {
          field: "returnTo",
        }),
        HttpStatusCodes.BAD_REQUEST
      );
    }
    const db = createDb(c.env.DB);
    const authUser = c.var.authSession.user;
    const [record] = await db
      .select({
        league,
        organizationId: organization.id,
        stripeAccountId: organization.stripeAccountId,
        stripeOnboardingStatus: organization.stripeOnboardingStatus,
      })
      .from(league)
      .leftJoin(organization, eq(league.organizationId, organization.id))
      .where(eq(league.id, c.req.param("id")))
      .limit(1);
    if (!record?.league || !record.league.organizationId) {
      return c.json(
        errorBody("LEAGUE_NOT_FOUND", "League not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const leagueRecord = record.league;
    if (leagueRecord.operationMode !== "autonomous") {
      return c.json(NOT_AUTONOMOUS(), HttpStatusCodes.CONFLICT);
    }
    if (!["recruiting", "drafting", "active"].includes(leagueRecord.status)) {
      return c.json(
        errorBody("LEAGUE_LOCKED", "This league is not accepting paid entries"),
        HttpStatusCodes.CONFLICT
      );
    }
    if (leagueRecord.entryFeeCents <= 0) {
      return c.json(
        errorBody("PAYMENT_NOT_REQUIRED", "This league is free to join"),
        HttpStatusCodes.CONFLICT
      );
    }
    const secret = c.env.STRIPE_SECRET_KEY;
    if (!secret) {
      return c.json(
        errorBody("STRIPE_NOT_CONFIGURED", "Stripe is not configured"),
        HttpStatusCodes.SERVICE_UNAVAILABLE
      );
    }
    const org = record.organizationId
      ? {
          id: record.organizationId,
          stripeAccountId: record.stripeAccountId,
          stripeOnboardingStatus:
            record.stripeOnboardingStatus ?? "not_started",
        }
      : null;
    if (!org || !orgCanCharge(org)) {
      return c.json(
        errorBody(
          "PAYMENTS_NOT_READY",
          "This organization can't accept payments yet"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const member = await findRosterMember(db, leagueRecord.id, authUser.id);
    if (!member?.active) {
      return c.json(
        errorBody("NOT_ON_ROSTER", "Join the league before checking out"),
        HttpStatusCodes.CONFLICT
      );
    }
    if (member.paymentStatus === "paid") {
      return c.json(
        errorBody("ALREADY_PAID", "This entry is already paid"),
        HttpStatusCodes.CONFLICT
      );
    }
    const [existing] = await db
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.rosterMemberId, member.id))
      .limit(1);
    if (existing?.status === "succeeded") {
      return c.json(
        errorBody("ALREADY_PAID", "This entry is already paid"),
        HttpStatusCodes.CONFLICT
      );
    }
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const bucketStart =
      Math.floor(nowMs / CHECKOUT_IDEMPOTENCY_BUCKET_MS) *
      CHECKOUT_IDEMPOTENCY_BUCKET_MS;
    // Deriving the expiry from the bucket instead of the request clock keeps
    // every Stripe parameter identical for retries inside the same bucket, so
    // Stripe can replay the same Checkout Session for the same idempotency key.
    const expiresAt = new Date(
      bucketStart +
        CHECKOUT_IDEMPOTENCY_BUCKET_MS +
        LEAGUE_CHECKOUT_HOLD_MS +
        CHECKOUT_EXPIRY_CUSHION_MS
    );
    const feeCents = platformFeeCents(leagueRecord.entryFeeCents);
    const appUrl = c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
    const urls = checkoutUrlFor({
      appUrl,
      leagueId: leagueRecord.id,
      ...(parsed.data.returnTo ? { returnTo: parsed.data.returnTo } : {}),
    });
    const values: Record<string, string> = {
      cancel_url: urls.cancel,
      client_reference_id: member.id,
      customer_email: authUser.email,
      expires_at: String(Math.floor(expiresAt.getTime() / 1000)),
      integration_identifier: `rallycasts-league-${member.id
        .replaceAll(/[^a-z]/giu, "")
        .toLowerCase()
        .padEnd(8, "a")
        .slice(0, 8)}`,
      "line_items[0][price_data][currency]": LEAGUE_CHECKOUT_CURRENCY,
      "line_items[0][price_data][product_data][name]": leagueRecord.name,
      "line_items[0][price_data][unit_amount]": String(
        leagueRecord.entryFeeCents
      ),
      "line_items[0][quantity]": "1",
      "metadata[kind]": "league",
      "metadata[league_id]": leagueRecord.id,
      "metadata[roster_member_id]": member.id,
      mode: "payment",
      "payment_intent_data[application_fee_amount]": String(feeCents),
      "payment_intent_data[transfer_data][destination]":
        org.stripeAccountId as string,
      "payment_method_types[0]": "card",
      success_url: urls.success,
    };
    const valuesHash = await sha256Hex(values);
    let session: Record<string, unknown>;
    try {
      session = await stripeForm<Record<string, unknown>>(
        "/v1/checkout/sessions",
        secret,
        values,
        `league-checkout/${member.id}/${bucketStart}/${valuesHash}`
      );
    } catch (error) {
      console.error("League checkout session creation failed:", error);
      return c.json(
        errorBody(
          "CHECKOUT_FAILED",
          "Stripe could not start the checkout session"
        ),
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    const sessionId = typeof session.id === "string" ? session.id : null;
    const checkoutUrl = typeof session.url === "string" ? session.url : null;
    if (!(sessionId && checkoutUrl)) {
      return c.json(
        errorBody(
          "CHECKOUT_FAILED",
          "Stripe returned an invalid checkout session"
        ),
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    // Re-read after the Stripe round trip: a webhook may have marked the member
    // paid, or another request may have rotated the session, while we waited.
    const [fresh] = await db
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.rosterMemberId, member.id))
      .limit(1);
    if (fresh?.status === "succeeded") {
      await expireLeagueCheckoutSession(c.env, sessionId);
      return c.json(
        errorBody("ALREADY_PAID", "This entry is already paid"),
        HttpStatusCodes.CONFLICT
      );
    }
    let previousSessionId =
      fresh?.status === "pending" &&
      fresh.stripeCheckoutSessionId &&
      fresh.stripeCheckoutSessionId !== sessionId
        ? fresh.stripeCheckoutSessionId
        : null;
    const pendingValues = {
      amountCents: leagueRecord.entryFeeCents,
      applicationFeeCents: feeCents,
      createdAt: now,
      currency: LEAGUE_CHECKOUT_CURRENCY,
      expiresAt,
      leagueId: leagueRecord.id,
      organizationId: org.id,
      paidAt: null,
      refundedAt: null,
      rosterMemberId: member.id,
      status: "pending" as const,
      stripeCheckoutSessionId: sessionId,
      stripePaymentIntentId: null,
      stripeRefundId: null,
      updatedAt: now,
      userId: authUser.id,
    };
    const claimRow = async (
      paymentId: string,
      expectedSessionId: string | null
    ): Promise<boolean> => {
      const [updated] = await db
        .update(leaguePayment)
        .set(pendingValues)
        .where(
          and(
            eq(leaguePayment.id, paymentId),
            ne(leaguePayment.status, "succeeded"),
            expectedSessionId
              ? eq(leaguePayment.stripeCheckoutSessionId, expectedSessionId)
              : isNull(leaguePayment.stripeCheckoutSessionId)
          )
        )
        .returning({ id: leaguePayment.id });
      return Boolean(updated);
    };
    let written = false;
    try {
      if (fresh) {
        written = await claimRow(
          fresh.id,
          fresh.stripeCheckoutSessionId ?? null
        );
      } else {
        const inserted = await db
          .insert(leaguePayment)
          .values({ ...pendingValues, id: createId() })
          .onConflictDoNothing()
          .returning({ id: leaguePayment.id });
        written = inserted.length > 0;
        if (!written) {
          // A concurrent checkout inserted the row first; claim it unless it
          // was just paid or rotated again.
          const [retry] = await db
            .select()
            .from(leaguePayment)
            .where(eq(leaguePayment.rosterMemberId, member.id))
            .limit(1);
          if (retry?.status === "succeeded") {
            await expireLeagueCheckoutSession(c.env, sessionId);
            return c.json(
              errorBody("ALREADY_PAID", "This entry is already paid"),
              HttpStatusCodes.CONFLICT
            );
          }
          if (retry) {
            if (
              retry.status === "pending" &&
              retry.stripeCheckoutSessionId &&
              retry.stripeCheckoutSessionId !== sessionId
            ) {
              previousSessionId = retry.stripeCheckoutSessionId;
            }
            written = await claimRow(retry.id, retry.stripeCheckoutSessionId);
          }
        }
      }
    } catch (error) {
      console.error("League checkout payment write failed:", error);
      await expireLeagueCheckoutSession(c.env, sessionId);
      return c.json(
        errorBody(
          "CHECKOUT_FAILED",
          "Stripe could not start the checkout session"
        ),
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    if (!written) {
      // The conditional write lost to a webhook marking this member paid.
      await expireLeagueCheckoutSession(c.env, sessionId);
      const [latest] = await db
        .select({ status: leaguePayment.status })
        .from(leaguePayment)
        .where(eq(leaguePayment.rosterMemberId, member.id))
        .limit(1);
      if (latest?.status === "succeeded") {
        return c.json(
          errorBody("ALREADY_PAID", "This entry is already paid"),
          HttpStatusCodes.CONFLICT
        );
      }
      return c.json(
        errorBody(
          "CHECKOUT_FAILED",
          "Stripe could not start the checkout session"
        ),
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    // Point the payment row at the new session first; only then expire the
    // previous session so its webhook can no longer deactivate this member.
    if (previousSessionId) {
      await expireLeagueCheckoutSession(c.env, previousSessionId);
    }
    return c.json({ checkoutUrl }, HttpStatusCodes.CREATED);
  })
  .post("/:id/leave", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const authUser = c.var.authSession.user;
    const [record] = await db
      .select()
      .from(league)
      .where(eq(league.id, c.req.param("id")))
      .limit(1);
    if (!record) {
      return c.json(
        errorBody("LEAGUE_NOT_FOUND", "League not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    if (record.operationMode !== "autonomous") {
      return c.json(NOT_AUTONOMOUS(), HttpStatusCodes.CONFLICT);
    }
    if (leagueHasStarted(record) || record.status === "cancelled") {
      return c.json(
        errorBody(
          "LEAGUE_ALREADY_STARTED",
          "Players can only leave before the league starts"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const member = await findRosterMember(db, record.id, authUser.id);
    if (!member?.active) {
      return c.json(
        errorBody("NOT_ON_ROSTER", "You are not on this league's roster"),
        HttpStatusCodes.CONFLICT
      );
    }
    const [payment] = await db
      .select()
      .from(leaguePayment)
      .where(eq(leaguePayment.rosterMemberId, member.id))
      .limit(1);
    const now = new Date();
    let refunded = false;
    if (payment?.status === "succeeded") {
      try {
        refunded = await refundLeaguePayment(db, c.env, payment, {
          leagueName: record.name,
        });
      } catch (error) {
        console.error("League leave refund failed:", error);
        return c.json(
          errorBody(
            "REFUND_FAILED",
            "We couldn't refund your entry fee. Try again shortly."
          ),
          HttpStatusCodes.BAD_GATEWAY
        );
      }
    }
    if (payment?.status === "pending" && payment.stripeCheckoutSessionId) {
      await expireLeagueCheckoutSession(c.env, payment.stripeCheckoutSessionId);
    }
    const clearSubs = member.teamId
      ? db
          .update(leagueRosterMember)
          .set({ subForUserId: null, updatedAt: now })
          .where(
            and(
              eq(leagueRosterMember.teamId, member.teamId),
              eq(leagueRosterMember.subForUserId, member.userId)
            )
          )
      : null;
    const statements: BatchItem<"sqlite">[] = [];
    if (clearSubs) {
      statements.push(clearSubs);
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
        .where(eq(leagueRosterMember.id, member.id))
    );
    if (payment && payment.status !== "succeeded") {
      statements.push(
        db
          .update(leaguePayment)
          .set({ status: "expired", updatedAt: now })
          .where(
            and(
              eq(leaguePayment.id, payment.id),
              eq(leaguePayment.status, "pending")
            )
          )
      );
    }
    await db.batch(
      statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]
    );
    await recomputeCurrentUnits(db, record.id);
    queueLeagueSync(c, record.id);
    return c.json(
      { left: true, memberId: member.id, refunded },
      HttpStatusCodes.OK
    );
  });
