import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import {
  casterProfile,
  castingJob,
  castingJobOffer,
} from "@rallycaststv/db/schema/domain";
import { PLATFORM_FEE_BASIS_POINTS } from "@rallycaststv/env/platform-fees";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { casterPrice } from "../lib/active-mode";
import {
  insertWithOrderCode,
  makeMeetupCode,
  makeOrderCode,
  MAX_TIP_CENTS,
  PRESENCE_CHECKED_STATUSES,
  PRESENCE_GRACE_MS,
  presenceExpired,
  redactForViewer,
} from "../lib/casting-orders";
import { createId } from "../lib/ids";
import { createNotification } from "../lib/notifications";
import type { AppEnv } from "../lib/types";
import { requireAuth } from "../middleware/auth";
import { stripeForm } from "../routes/stripe";

const castingJobSchema = z
  .object({
    challengeId: z.string().min(1).optional(),
    currency: z.string().length(3).default("usd"),
    endsAt: z.coerce.date().optional(),
    notes: z.string().max(1000).optional(),
    /** Hourly by default; "tournament" is the discounted 4-hour block. */
    package: z.enum(["hourly", "tournament"]).default("hourly"),
    /** Anything above the RallyCasts price is a tip for the caster. */
    priceCents: z.number().int().min(0).default(0),
    requestedHours: z.number().positive(),
    startsAt: z.coerce.date(),
    venueId: z.string().min(1).optional(),
  })
  .refine((data) => !data.endsAt || data.endsAt > data.startsAt, {
    message: "Casting job must end after it starts.",
    path: ["endsAt"],
  });

const statusSchema = z.object({
  status: z.enum([
    "draft",
    "requested",
    "offered",
    "accepted",
    "declined",
    "cancelled",
    "arrived",
    "recording",
    "uploading",
    "completed",
    "failed",
  ]),
});

const meetupSchema = z.object({
  code: z.string().regex(/^\d{4}$/u, "Enter the 4-digit code"),
});

const presenceSchema = z.object({
  /** False when the requester's phone left the park geofence. */
  inside: z.boolean(),
});

const offerResponseSchema = z.object({
  status: z.enum(["accepted", "declined"]),
});

type CastingJobStatus = z.infer<typeof statusSchema>["status"];

const ON_SITE_STATUSES = new Set<CastingJobStatus>([
  "accepted",
  "arrived",
  "recording",
  "uploading",
]);

/**
 * What the caster takes home from a job: the real Stripe split once the
 * requester paid, else the price minus the platform fee as an estimate.
 */
export const casterPayoutCents = (job: {
  applicationFeeCents: number;
  chargedCents: number;
  priceCents: number;
  tipCents?: number;
}) =>
  job.chargedCents > 0
    ? Math.max(0, job.chargedCents - job.applicationFeeCents)
    : (job.tipCents ?? 0) +
      Math.round(
        ((job.priceCents - (job.tipCents ?? 0)) *
          (10_000 - PLATFORM_FEE_BASIS_POINTS)) /
          10_000
      );

/**
 * Role-based status transition matrix. The requester drives the booking
 * lifecycle (draft → requested → cancelled); the assigned caster drives the
 * on-site lifecycle (accepted → arrived → recording → uploading → completed).
 * Terminal states (completed, failed, cancelled, declined) have no exits.
 * Either party may cancel a non-terminal job.
 */
const REQUESTER_TRANSITIONS: Record<CastingJobStatus, CastingJobStatus[]> = {
  accepted: ["cancelled"],
  arrived: ["cancelled"],
  cancelled: [],
  completed: [],
  declined: [],
  draft: ["requested", "cancelled"],
  failed: [],
  offered: ["cancelled"],
  recording: ["cancelled"],
  requested: ["draft", "cancelled"],
  uploading: ["cancelled"],
};

const CASTER_TRANSITIONS: Record<CastingJobStatus, CastingJobStatus[]> = {
  accepted: ["arrived", "cancelled"],
  arrived: ["recording", "failed", "cancelled"],
  cancelled: [],
  completed: [],
  declined: [],
  draft: [],
  failed: [],
  offered: ["accepted", "declined"],
  recording: ["uploading", "failed", "cancelled"],
  requested: [],
  uploading: ["completed", "failed", "cancelled"],
};

/** Grace period after a job's start time before a no-show re-dispatch. */
const NO_SHOW_GRACE_MS = 30 * 60 * 1000;

/**
 * Money side effects of a status change, extracted from the route so the
 * handler stays simple: completing a paid job pays the caster out of
 * escrow, cancelling a paid job refunds the requester. Returns an error
 * response when the money move fails, so the status never flips.
 */
const settleCastingStatusChange = async (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  jobId: string,
  job: {
    applicationFeeCents: number;
    casterUserId: null | string;
    chargedCents: number;
    currency: string;
    paidOutAt: Date | null;
    paymentStatus: string;
    priceCents: number;
    stripePaymentIntentId: null | string;
  },
  status: CastingJobStatus
): Promise<Response | null> => {
  const secret = c.env.STRIPE_SECRET_KEY;
  if (
    status === "completed" &&
    job.paymentStatus === "paid" &&
    !job.paidOutAt
  ) {
    if (!secret) {
      return c.json(
        { message: "Stripe is not configured for payouts" },
        HttpStatusCodes.SERVICE_UNAVAILABLE
      );
    }
    const [caster] = await db
      .select({ stripeConnectAccountId: casterProfile.stripeConnectAccountId })
      .from(casterProfile)
      .where(eq(casterProfile.userId, job.casterUserId ?? ""))
      .limit(1);
    if (!caster?.stripeConnectAccountId) {
      return c.json(
        {
          message:
            "The caster needs a payout account before this job can be completed.",
        },
        HttpStatusCodes.CONFLICT
      );
    }
    const payoutCents = job.chargedCents - job.applicationFeeCents;
    try {
      const transfer = await stripeForm<Record<string, unknown>>(
        "/v1/transfers",
        secret,
        {
          amount: String(payoutCents),
          currency: job.currency,
          destination: caster.stripeConnectAccountId,
        }
      );
      const transferId = typeof transfer.id === "string" ? transfer.id : null;
      await db
        .update(castingJob)
        .set({ paidOutAt: new Date(), stripeTransferId: transferId })
        .where(eq(castingJob.id, jobId));
      return null;
    } catch {
      return c.json(
        { message: "Caster payout failed; the job was not completed" },
        HttpStatusCodes.BAD_GATEWAY
      );
    }
  }

  // A cancelled job with money still in escrow gets refunded before the
  // status flips, so a failed refund can never strand a payment. Jobs
  // that already paid the caster are terminal and can never land here.
  if (
    status === "cancelled" &&
    job.paymentStatus === "paid" &&
    !job.paidOutAt &&
    job.stripePaymentIntentId
  ) {
    if (!secret) {
      return c.json(
        { message: "Stripe is not configured for refunds" },
        HttpStatusCodes.SERVICE_UNAVAILABLE
      );
    }
    try {
      await stripeForm<Record<string, unknown>>("/v1/refunds", secret, {
        payment_intent: job.stripePaymentIntentId,
      });
    } catch {
      return c.json(
        { message: "Refund failed; the job was not cancelled" },
        HttpStatusCodes.BAD_GATEWAY
      );
    }
    await db
      .update(castingJob)
      .set({
        paymentStatus: "refunded" as const,
        refundedAt: new Date(),
      })
      .where(eq(castingJob.id, jobId));
  }
  return null;
};

type CastingJobRow = typeof castingJob.$inferSelect;

/**
 * Cancel an order whose requester left the park and never confirmed they
 * were still there. Refunds like any other cancel; returns the row as
 * stored afterwards (unchanged when the refund failed).
 */
const expireAbsentRequester = async (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  job: CastingJobRow
): Promise<CastingJobRow> => {
  if (!presenceExpired(job)) {
    return job;
  }
  const settlementError = await settleCastingStatusChange(
    c,
    db,
    job.id,
    job,
    "cancelled"
  );
  if (settlementError) {
    return job;
  }
  const now = new Date();
  await db
    .update(castingJob)
    .set({ presenceDeadlineAt: null, status: "cancelled", updatedAt: now })
    .where(eq(castingJob.id, job.id));
  if (job.casterUserId) {
    await createNotification(
      db,
      {
        body: "The player left the park, so the order was cancelled.",
        entityId: job.id,
        entityType: "casting_job",
        href: "/u/casts",
        id: `caster-order-cancelled:${job.id}`,
        title: "Order cancelled",
        type: "casting_job",
        userId: job.casterUserId,
      },
      c.env
    ).catch((error: unknown) =>
      console.warn("Presence cancel notification failed:", error)
    );
  }
  const [stored] = await db
    .select()
    .from(castingJob)
    .where(eq(castingJob.id, job.id))
    .limit(1);
  return stored ?? job;
};

export const castingJobsRouter = new Hono<AppEnv>()
  .use(requireAuth)
  .get("/", async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const jobs = await db
      .select()
      .from(castingJob)
      .where(
        or(
          eq(castingJob.requesterUserId, user.id),
          eq(castingJob.casterUserId, user.id)
        )
      )
      .limit(100);

    const current = await Promise.all(
      jobs.map((job) => expireAbsentRequester(c, db, job))
    );
    return c.json(
      { jobs: current.map((job) => redactForViewer(job, user.id)) },
      HttpStatusCodes.OK
    );
  })
  .post("/", zValidator("json", castingJobSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const { package: pkg, ...data } = c.req.valid("json");
    // RallyCasts sets the price: the client can add a tip but never pay
    // less than the hourly rate or the tournament block.
    const booked = casterPrice(pkg, data.requestedHours);
    const priceCents = Math.max(data.priceCents, booked.priceCents);
    if (priceCents - booked.priceCents > MAX_TIP_CENTS) {
      return c.json(
        { message: "That tip is too high. Check the total and try again." },
        HttpStatusCodes.UNPROCESSABLE_ENTITY
      );
    }
    const draft = {
      code: makeOrderCode(),
      id: createId(),
      meetupCode: makeMeetupCode(),
      requesterUserId: user.id,
      ...data,
      endsAt: new Date(data.startsAt.getTime() + booked.hours * 3_600_000),
      priceCents,
      requestedHours: booked.hours,
      tipCents: priceCents - booked.priceCents,
    };

    const job = await insertWithOrderCode(draft, (row) =>
      db.insert(castingJob).values(row)
    );

    return c.json({ job }, HttpStatusCodes.CREATED);
  })
  // The caster side of the marketplace: open offers, assigned jobs and
  // earnings in one read, so web and the app share one caster hub.
  .get("/caster/hub", async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const [profile] = await db
      .select({
        displayName: casterProfile.displayName,
        hourlyRateCents: casterProfile.hourlyRateCents,
        serviceRadiusMiles: casterProfile.serviceRadiusMiles,
        status: casterProfile.status,
        stripeConnectAccountId: casterProfile.stripeConnectAccountId,
      })
      .from(casterProfile)
      .where(eq(casterProfile.userId, user.id))
      .limit(1);
    if (!profile) {
      return c.json({ caster: null }, HttpStatusCodes.OK);
    }

    const offerRows = await db
      .select({ job: castingJob, offer: castingJobOffer })
      .from(castingJobOffer)
      .innerJoin(castingJob, eq(castingJobOffer.jobId, castingJob.id))
      .where(
        and(
          eq(castingJobOffer.casterUserId, user.id),
          eq(castingJobOffer.status, "pending"),
          inArray(castingJob.status, ["requested", "offered"]),
          // Paid jobs are claimable only after the requester paid.
          or(eq(castingJob.priceCents, 0), eq(castingJob.paymentStatus, "paid"))
        )
      )
      .orderBy(castingJob.startsAt)
      .limit(50);
    const now = Date.now();
    const offers = offerRows
      .filter(
        ({ offer }) => !offer.expiresAt || offer.expiresAt.getTime() > now
      )
      .map(({ job, offer }) => ({
        distanceMiles: offer.distanceMiles,
        expiresAt: offer.expiresAt,
        job: {
          ...job,
          meetupCode: null,
          payoutCents: casterPayoutCents(job),
        },
        offerId: offer.id,
      }));

    const assigned = await db
      .select()
      .from(castingJob)
      .where(eq(castingJob.casterUserId, user.id))
      .orderBy(desc(castingJob.startsAt))
      .limit(100);
    const jobs = assigned.map((job) => ({
      ...redactForViewer(job, user.id),
      payoutCents: casterPayoutCents(job),
    }));
    const completed = jobs.filter((job) => job.status === "completed");
    const active = jobs.filter((job) => ON_SITE_STATUSES.has(job.status));

    return c.json(
      {
        caster: {
          displayName: profile.displayName,
          hourlyRateCents: profile.hourlyRateCents,
          payoutsReady: Boolean(profile.stripeConnectAccountId),
          serviceRadiusMiles: profile.serviceRadiusMiles,
          status: profile.status,
        },
        earnings: {
          completedJobs: completed.length,
          paidOutCents: completed
            .filter((job) => job.paidOutAt)
            .reduce((sum, job) => sum + job.payoutCents, 0),
          pendingCents: [
            ...active,
            ...completed.filter((job) => !job.paidOutAt),
          ].reduce((sum, job) => sum + job.payoutCents, 0),
          upcomingJobs: active.length,
        },
        jobs,
        offers,
      },
      HttpStatusCodes.OK
    );
  })
  .get("/:id", async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const [job] = await db
      .select()
      .from(castingJob)
      .where(
        and(
          eq(castingJob.id, id),
          or(
            eq(castingJob.requesterUserId, user.id),
            eq(castingJob.casterUserId, user.id)
          )
        )
      )
      .limit(1);

    if (!job) {
      return c.json(
        { message: "Casting job not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }

    const current = await expireAbsentRequester(c, db, job);
    return c.json(
      { job: redactForViewer(current, user.id) },
      HttpStatusCodes.OK
    );
  })
  // The requester's phone reports leaving or re-entering the park. Leaving
  // before recording starts opens a 5-minute "still there?" window; no
  // answer cancels the order with a refund.
  .post("/:id/presence", zValidator("json", presenceSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { inside } = c.req.valid("json");
    const [found] = await db
      .select()
      .from(castingJob)
      .where(
        and(eq(castingJob.id, id), eq(castingJob.requesterUserId, user.id))
      )
      .limit(1);
    if (!found) {
      return c.json(
        { message: "Casting job not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    const job = await expireAbsentRequester(c, db, found);
    if (!PRESENCE_CHECKED_STATUSES.has(job.status)) {
      return c.json(
        { presenceDeadlineAt: null, status: job.status },
        HttpStatusCodes.OK
      );
    }
    const presenceDeadlineAt = inside
      ? null
      : (job.presenceDeadlineAt ?? new Date(Date.now() + PRESENCE_GRACE_MS));
    await db
      .update(castingJob)
      .set({ presenceDeadlineAt, updatedAt: new Date() })
      .where(eq(castingJob.id, id));
    return c.json(
      { presenceDeadlineAt, status: job.status },
      HttpStatusCodes.OK
    );
  })
  // The caster at the court enters the code shown on the requester's
  // ticket. That proves they met, and unlocks recording.
  .post("/:id/meetup", zValidator("json", meetupSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { code } = c.req.valid("json");
    const [job] = await db
      .select({
        meetupCode: castingJob.meetupCode,
        metAt: castingJob.metAt,
        status: castingJob.status,
      })
      .from(castingJob)
      .where(and(eq(castingJob.id, id), eq(castingJob.casterUserId, user.id)))
      .limit(1);
    if (!job) {
      return c.json(
        { message: "Casting job not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    if (job.status !== "accepted" && job.status !== "arrived") {
      return c.json(
        { message: "You can confirm the meet-up once you're at the court." },
        HttpStatusCodes.CONFLICT
      );
    }
    if (job.meetupCode && job.meetupCode !== code) {
      return c.json(
        {
          message:
            "That code doesn't match. Ask the player to check their ticket.",
        },
        HttpStatusCodes.UNPROCESSABLE_ENTITY
      );
    }
    const metAt = job.metAt ?? new Date();
    await db
      .update(castingJob)
      .set({ metAt, status: "arrived", updatedAt: new Date() })
      .where(eq(castingJob.id, id));
    return c.json({ metAt, status: "arrived" }, HttpStatusCodes.OK);
  })
  .patch("/:id/status", zValidator("json", statusSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { status } = c.req.valid("json");

    const [job] = await db
      .select({
        applicationFeeCents: castingJob.applicationFeeCents,
        casterUserId: castingJob.casterUserId,
        chargedCents: castingJob.chargedCents,
        currency: castingJob.currency,
        meetupCode: castingJob.meetupCode,
        metAt: castingJob.metAt,
        paidOutAt: castingJob.paidOutAt,
        paymentStatus: castingJob.paymentStatus,
        priceCents: castingJob.priceCents,
        requesterUserId: castingJob.requesterUserId,
        status: castingJob.status,
        stripePaymentIntentId: castingJob.stripePaymentIntentId,
      })
      .from(castingJob)
      .where(
        and(
          eq(castingJob.id, id),
          or(
            eq(castingJob.requesterUserId, user.id),
            eq(castingJob.casterUserId, user.id)
          )
        )
      )
      .limit(1);

    if (!job) {
      return c.json(
        { message: "Casting job not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }

    const isRequester = job.requesterUserId === user.id;
    const isCaster = job.casterUserId === user.id;
    if (job.status === status) {
      return c.json({ id, status }, HttpStatusCodes.OK);
    }
    const allowed = [
      ...(isRequester ? (REQUESTER_TRANSITIONS[job.status] ?? []) : []),
      ...(isCaster ? (CASTER_TRANSITIONS[job.status] ?? []) : []),
    ];
    if (!allowed.includes(status)) {
      return c.json(
        { message: "This status change is not allowed" },
        HttpStatusCodes.FORBIDDEN
      );
    }

    // Orders with a meet-up code record only after the caster confirmed
    // the code at the court (older orders have no code).
    if (status === "recording" && job.meetupCode && !job.metAt) {
      return c.json(
        {
          message:
            "Enter the player's 4-digit code first to confirm you met them.",
        },
        HttpStatusCodes.CONFLICT
      );
    }

    const settlementError = await settleCastingStatusChange(
      c,
      db,
      id,
      job,
      status
    );
    if (settlementError) {
      return settlementError;
    }

    await db
      .update(castingJob)
      .set({
        ...(PRESENCE_CHECKED_STATUSES.has(status)
          ? {}
          : { presenceDeadlineAt: null }),
        status,
        updatedAt: new Date(),
      })
      .where(eq(castingJob.id, id));

    return c.json({ id, status }, HttpStatusCodes.OK);
  })
  .post(
    "/:id/offers/:offerId/respond",
    zValidator("json", offerResponseSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user } = c.var.authSession;
      const id = c.req.param("id");
      const offerId = c.req.param("offerId");
      const { status } = c.req.valid("json");
      const now = new Date();

      // Record the answer only once a claim can succeed: an offer rejected
      // for a missing payment or payout setup must stay pending.
      const recordResponse = () =>
        db
          .update(castingJobOffer)
          .set({
            respondedAt: now,
            status,
            updatedAt: now,
          })
          .where(
            and(
              eq(castingJobOffer.id, offerId),
              eq(castingJobOffer.jobId, id),
              eq(castingJobOffer.casterUserId, user.id)
            )
          );

      if (status !== "accepted") {
        await recordResponse();
      }

      if (status === "accepted") {
        // Paid jobs are dispatched only to payout-ready casters, and only
        // after the requester paid: the escrowed money must be transferable
        // when the job completes.
        const [job] = await db
          .select({
            notes: castingJob.notes,
            paymentStatus: castingJob.paymentStatus,
            priceCents: castingJob.priceCents,
            requesterUserId: castingJob.requesterUserId,
          })
          .from(castingJob)
          .where(eq(castingJob.id, id))
          .limit(1);
        if ((job?.priceCents ?? 0) > 0) {
          if (job?.paymentStatus !== "paid") {
            return c.json(
              {
                message:
                  "This job is waiting on the requester's payment. It can be claimed once paid.",
              },
              HttpStatusCodes.CONFLICT
            );
          }
          const [caster] = await db
            .select({
              stripeConnectAccountId: casterProfile.stripeConnectAccountId,
            })
            .from(casterProfile)
            .where(eq(casterProfile.userId, user.id))
            .limit(1);
          if (!caster?.stripeConnectAccountId) {
            return c.json(
              {
                message: "Set up payouts before claiming paid casting jobs.",
              },
              HttpStatusCodes.CONFLICT
            );
          }
        }
        await recordResponse();
        await db
          .update(castingJob)
          .set({
            casterUserId: user.id,
            status: "accepted",
            updatedAt: now,
          })
          .where(eq(castingJob.id, id));
        if (job) {
          await createNotification(
            db,
            {
              actorUserId: user.id,
              body: `${user.name} accepted${job.notes ? `: ${job.notes}` : " your request"}.`,
              entityId: id,
              entityType: "casting_job",
              href: "/u/casts",
              id: `caster-accepted:${id}`,
              title: "Caster on the way",
              type: "casting_job",
              userId: job.requesterUserId,
            },
            c.env
          ).catch((error: unknown) =>
            console.warn("Caster accepted notification failed:", error)
          );
        }
      }

      return c.json({ id: offerId, status }, HttpStatusCodes.OK);
    }
  )
  .post("/:id/redispatch", async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");

    const [job] = await db
      .select({
        requesterUserId: castingJob.requesterUserId,
        startsAt: castingJob.startsAt,
        status: castingJob.status,
      })
      .from(castingJob)
      .where(eq(castingJob.id, id))
      .limit(1);
    if (!job || job.requesterUserId !== user.id) {
      return c.json(
        { message: "Casting job not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    if (job.status !== "accepted") {
      return c.json(
        {
          message:
            "Only an accepted job can be re-dispatched. Give your caster time to arrive first.",
        },
        HttpStatusCodes.CONFLICT
      );
    }
    // No-show window: the caster has 30 minutes past the start time to
    // mark themselves arrived before the job can go back into the pool.
    if (Date.now() < job.startsAt.getTime() + NO_SHOW_GRACE_MS) {
      return c.json(
        {
          message:
            "The no-show window opens 30 minutes after the start time. Give your caster a chance to arrive.",
        },
        HttpStatusCodes.CONFLICT
      );
    }

    await db
      .update(castingJob)
      .set({
        casterUserId: null,
        status: "requested",
        updatedAt: new Date(),
      })
      .where(eq(castingJob.id, id));

    return c.json({ id, status: "requested" }, HttpStatusCodes.OK);
  });
