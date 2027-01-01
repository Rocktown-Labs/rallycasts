import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import {
  casterProfile,
  castingJob,
  castingJobOffer,
  venue,
  video,
} from "@rallycaststv/db/schema/domain";
import { PLATFORM_FEE_BASIS_POINTS } from "@rallycaststv/env/platform-fees";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import {
  CASTER_HOURLY_CENTS,
  casterPrice,
  distanceMeters,
  pickVenueInside,
} from "../lib/active-mode";
import { syncCastingCoordinator } from "../lib/casting-coordinator-client";
import {
  cancelCastingJob,
  cancelForAbsentRequester,
  dispatchCastingJob,
  loadCastingJob,
  settleCastingStatusChange,
} from "../lib/casting-lifecycle";
import type { CastingJobRow, SettlementError } from "../lib/casting-lifecycle";
import {
  ARRIVAL_RADIUS_METERS,
  AWAITING_DISPATCH_STATUSES,
  cancelPreview,
  insertWithOrderCode,
  LATER_BOOKING_THRESHOLD_MS,
  makeMeetupCode,
  makeOrderCode,
  MAX_TIP_CENTS,
  PRESENCE_CHECKED_STATUSES,
  PRESENCE_GRACE_MS,
  presenceExpired,
  redactForViewer,
} from "../lib/casting-orders";
import type { CancelledBy } from "../lib/casting-orders";
import { runInBackground } from "../lib/event-lifecycle";
import { createId } from "../lib/ids";
import { replaceMuxAssetPlaybackPolicy } from "../lib/mux-client";
import { createNotification } from "../lib/notifications";
import { removeSearchDocument } from "../lib/search-index";
import { queueClipSuggestions } from "../lib/suggested-clips";
import type { AppEnv } from "../lib/types";
import { requireAuth } from "../middleware/auth";
import { stripeForm } from "../routes/stripe";

const castingJobSchema = z
  .object({
    challengeId: z.string().min(1).optional(),
    courtLabel: z.string().trim().min(1).max(20).optional(),
    currency: z.string().length(3).default("usd"),
    endsAt: z.coerce.date().optional(),
    mode: z.enum(["record", "live"]).default("record"),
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
    "en_route",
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

const arriveSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const extensionSchema = z.object({
  hours: z.number().int().min(1).max(2).default(1),
});

const extensionResponseSchema = z.object({ approve: z.boolean() });

const deliverSchema = z.object({ videoId: z.string().min(1) });

const offerResponseSchema = z.object({
  status: z.enum(["accepted", "declined"]),
});

type CastingJobStatus = z.infer<typeof statusSchema>["status"];

const ON_SITE_STATUSES = new Set<CastingJobStatus>([
  "accepted",
  "en_route",
  "arrived",
  "recording",
  "uploading",
]);

/**
 * What the caster takes home from a job: the real Stripe split once the
 * requester paid (including a paid +1 hour extension), else the price minus
 * the platform fee as an estimate.
 */
export const casterPayoutCents = (job: {
  applicationFeeCents: number;
  chargedCents: number;
  extensionChargedCents?: number;
  priceCents: number;
  tipCents?: number;
}) =>
  job.chargedCents > 0
    ? Math.max(
        0,
        job.chargedCents +
          (job.extensionChargedCents ?? 0) -
          job.applicationFeeCents
      )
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
  en_route: ["cancelled"],
  failed: [],
  offered: ["cancelled"],
  recording: ["cancelled"],
  requested: ["draft", "cancelled"],
  uploading: ["cancelled"],
};

const CASTER_TRANSITIONS: Record<CastingJobStatus, CastingJobStatus[]> = {
  accepted: ["en_route", "arrived", "cancelled"],
  arrived: ["recording", "failed", "cancelled"],
  cancelled: [],
  completed: [],
  declined: [],
  draft: [],
  en_route: ["arrived", "cancelled"],
  failed: [],
  offered: ["accepted", "declined"],
  recording: ["uploading", "failed", "cancelled"],
  requested: [],
  uploading: ["completed", "failed", "cancelled"],
};

/** Grace period after a job's start time before a no-show re-dispatch. */
const NO_SHOW_GRACE_MS = 30 * 60 * 1000;

/** Statuses a caster can ask for more time in. */
const EXTENSION_STATUSES = new Set<CastingJobStatus>(["arrived", "recording"]);

const settlementResponse = (c: Context<AppEnv>, error: SettlementError) =>
  c.json({ message: error.message }, error.status);

/**
 * The ticket payload for one viewer: the meet-up code only for the
 * requester, plus what a cancel would cost them right now, so web and the
 * app can warn before confirming.
 */
const forViewer = (job: CastingJobRow, viewerId: string) => ({
  ...redactForViewer(job, viewerId),
  cancelPreview: cancelPreview(
    job,
    job.casterUserId === viewerId && job.requesterUserId !== viewerId
      ? "caster"
      : "requester"
  ),
});

const syncCoordinator = (c: Context<AppEnv>, jobId: string) => {
  const pending = syncCastingCoordinator(c.env, jobId);
  if (pending) {
    runInBackground(c, pending);
  }
};

/** Lazy fallback for the coordinator alarm: cancel on read when overdue. */
const expireAbsentRequester = (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  job: CastingJobRow
): Promise<CastingJobRow> =>
  presenceExpired(job)
    ? cancelForAbsentRequester(c.env, db, job)
    : Promise.resolve(job);

const notify = async (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  input: Parameters<typeof createNotification>[1]
) => {
  try {
    await createNotification(db, input, c.env);
  } catch (error) {
    console.warn("Casting notification failed:", error);
  }
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const loadOwnJob = async (
  db: ReturnType<typeof createDb>,
  id: string,
  userId: string,
  role: "caster" | "either" | "requester"
) => {
  const who = {
    caster: eq(castingJob.casterUserId, userId),
    either: or(
      eq(castingJob.requesterUserId, userId),
      eq(castingJob.casterUserId, userId)
    ),
    requester: eq(castingJob.requesterUserId, userId),
  }[role];
  const [job] = await db
    .select()
    .from(castingJob)
    .where(and(eq(castingJob.id, id), who))
    .limit(1);
  return job ?? null;
};

const notFound = (c: Context<AppEnv>) =>
  c.json({ message: "Casting job not found" }, HttpStatusCodes.NOT_FOUND);

const cancelNoticeBody = (cancelledBy: CancelledBy, feeCents: number) => {
  if (cancelledBy === "caster") {
    return "Your caster cancelled. Any payment is fully refunded.";
  }
  if (feeCents > 0) {
    return `The player cancelled. You get a ${money(feeCents)} trip fee.`;
  }
  return "The player cancelled the order.";
};

/** Cancels from PATCH /status: settles money, tells the other side. */
const cancelFromStatusRoute = async (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  job: typeof castingJob.$inferSelect,
  actor: { cancelledBy: CancelledBy; userId: string }
) => {
  const result = await cancelCastingJob(c.env, db, job, actor.cancelledBy);
  if ("error" in result) {
    return settlementResponse(c, result.error);
  }
  const stored = result.job;
  const otherUserId =
    actor.cancelledBy === "caster"
      ? stored.requesterUserId
      : stored.casterUserId;
  if (otherUserId) {
    await notify(c, db, {
      actorUserId: actor.userId,
      body: cancelNoticeBody(actor.cancelledBy, stored.cancellationFeeCents),
      entityId: stored.id,
      entityType: "casting_job",
      href: "/u/casts",
      id: `casting-cancelled:${stored.id}:${otherUserId}`,
      title: "Order cancelled",
      type: "casting_job",
      userId: otherUserId,
    });
  }
  syncCoordinator(c, stored.id);
  return c.json(
    {
      cancellationFeeCents: stored.cancellationFeeCents,
      id: stored.id,
      refundedCents: stored.refundedCents,
      status: "cancelled" as const,
    },
    HttpStatusCodes.OK
  );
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
      { jobs: current.map((job) => forViewer(job, user.id)) },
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
    // A Later booking at a park waits for the requester to show up before
    // any caster is dispatched, and gets a "Head to the park" reminder.
    const holdForArrival = Boolean(
      data.venueId &&
      data.startsAt.getTime() > Date.now() + LATER_BOOKING_THRESHOLD_MS
    );
    const draft = {
      code: makeOrderCode(),
      id: createId(),
      meetupCode: makeMeetupCode(),
      requesterUserId: user.id,
      ...data,
      endsAt: new Date(data.startsAt.getTime() + booked.hours * 3_600_000),
      holdForArrival,
      priceCents,
      requestedHours: booked.hours,
      tipCents: priceCents - booked.priceCents,
    };

    const job = await insertWithOrderCode(draft, (row) =>
      db.insert(castingJob).values(row)
    );
    if (holdForArrival) {
      syncCoordinator(c, job.id);
      return c.json({ job }, HttpStatusCodes.CREATED);
    }
    // ASAP bookings at a park go out to nearby casters right away.
    const stored = job.venueId ? await loadCastingJob(db, job.id) : null;
    const dispatched = stored
      ? await dispatchCastingJob(c.env, db, stored)
      : null;
    return c.json(
      {
        job: dispatched
          ? { ...job, dispatchedAt: dispatched.dispatchedAt }
          : job,
      },
      HttpStatusCodes.CREATED
    );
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
      ...forViewer(job, user.id),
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
    const job = await loadOwnJob(db, c.req.param("id"), user.id, "either");
    if (!job) {
      return notFound(c);
    }
    const current = await expireAbsentRequester(c, db, job);
    return c.json({ job: forViewer(current, user.id) }, HttpStatusCodes.OK);
  })
  // What cancelling now would refund, and the caster trip fee if any.
  .get("/:id/cancel-preview", async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const job = await loadOwnJob(db, c.req.param("id"), user.id, "either");
    if (!job) {
      return notFound(c);
    }
    return c.json(
      { cancelPreview: forViewer(job, user.id).cancelPreview },
      HttpStatusCodes.OK
    );
  })
  // The requester's phone reports leaving or re-entering the park. Leaving
  // before recording starts opens a 5-minute "still there?" window; the
  // order's coordinator alarm cancels it when the window runs out. A held
  // Later booking is dispatched the first time they enter the park.
  .post("/:id/presence", zValidator("json", presenceSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { inside } = c.req.valid("json");
    const found = await loadOwnJob(db, id, user.id, "requester");
    if (!found) {
      return notFound(c);
    }
    const job = await expireAbsentRequester(c, db, found);
    if (!PRESENCE_CHECKED_STATUSES.has(job.status)) {
      return c.json(
        {
          dispatchedAt: job.dispatchedAt,
          presenceDeadlineAt: null,
          status: job.status,
        },
        HttpStatusCodes.OK
      );
    }
    if (job.holdForArrival && !job.dispatchedAt) {
      // Not at the park yet: leaving doesn't count until they've arrived.
      if (!inside) {
        return c.json(
          { dispatchedAt: null, presenceDeadlineAt: null, status: job.status },
          HttpStatusCodes.OK
        );
      }
      const { dispatchedAt } = await dispatchCastingJob(c.env, db, job);
      syncCoordinator(c, id);
      return c.json(
        { dispatchedAt, presenceDeadlineAt: null, status: job.status },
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
    syncCoordinator(c, id);
    return c.json(
      {
        dispatchedAt: job.dispatchedAt,
        presenceDeadlineAt,
        status: job.status,
      },
      HttpStatusCodes.OK
    );
  })
  // "I'm here": the requester confirms they're at the park (within 200 m
  // or inside its geofence). Dispatches a held Later booking and clears a
  // pending "still there?" window.
  .post("/:id/arrive", zValidator("json", arriveSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const point = c.req.valid("json");
    const found = await loadOwnJob(db, id, user.id, "requester");
    if (!found) {
      return notFound(c);
    }
    const job = await expireAbsentRequester(c, db, found);
    if (!PRESENCE_CHECKED_STATUSES.has(job.status)) {
      return c.json(
        { message: "This order is no longer active." },
        HttpStatusCodes.CONFLICT
      );
    }
    const [park] = job.venueId
      ? await db
          .select({
            courtCount: venue.courtCount,
            id: venue.id,
            latitude: venue.latitude,
            longitude: venue.longitude,
          })
          .from(venue)
          .where(eq(venue.id, job.venueId))
          .limit(1)
      : [];
    if (!park) {
      return c.json(
        { message: "This order has no park to check in at." },
        HttpStatusCodes.CONFLICT
      );
    }
    const here = { latitude: point.lat, longitude: point.lng };
    const meters = Math.round(distanceMeters(here, park));
    const atPark =
      meters <= ARRIVAL_RADIUS_METERS || Boolean(pickVenueInside(here, [park]));
    if (!atPark) {
      return c.json(
        {
          distanceMeters: meters,
          message: "You need to be at the park to check in.",
        },
        HttpStatusCodes.FORBIDDEN
      );
    }
    const { dispatchedAt, offered } =
      job.holdForArrival && AWAITING_DISPATCH_STATUSES.has(job.status)
        ? await dispatchCastingJob(c.env, db, job)
        : { dispatchedAt: job.dispatchedAt, offered: 0 };
    if (job.presenceDeadlineAt) {
      await db
        .update(castingJob)
        .set({ presenceDeadlineAt: null, updatedAt: new Date() })
        .where(eq(castingJob.id, id));
    }
    syncCoordinator(c, id);
    return c.json(
      {
        dispatchedAt,
        distanceMeters: meters,
        offered,
        presenceDeadlineAt: null,
        status: job.status,
      },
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
    const job = await loadOwnJob(db, id, user.id, "caster");
    if (!job) {
      return notFound(c);
    }
    if (
      job.status !== "accepted" &&
      job.status !== "en_route" &&
      job.status !== "arrived"
    ) {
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

    const job = await loadOwnJob(db, id, user.id, "either");
    if (!job) {
      return notFound(c);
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

    if (status === "cancelled") {
      return cancelFromStatusRoute(c, db, job, {
        cancelledBy: isCaster && !isRequester ? "caster" : "requester",
        userId: user.id,
      });
    }

    const settlementError = await settleCastingStatusChange(
      c.env,
      db,
      job,
      status
    );
    if (settlementError) {
      return settlementResponse(c, settlementError);
    }

    const now = new Date();
    await db
      .update(castingJob)
      .set({
        ...(PRESENCE_CHECKED_STATUSES.has(status)
          ? {}
          : { presenceDeadlineAt: null }),
        ...(status === "en_route" ? { enRouteAt: now } : {}),
        status,
        updatedAt: now,
      })
      .where(eq(castingJob.id, id));
    if (status === "en_route") {
      await notify(c, db, {
        actorUserId: user.id,
        body: `${user.name} is on the way.`,
        entityId: id,
        entityType: "casting_job",
        href: "/u/casts",
        id: `caster-en-route:${id}`,
        title: "Caster on the way",
        type: "casting_job",
        userId: job.requesterUserId,
      });
    }
    syncCoordinator(c, id);

    return c.json({ id, status }, HttpStatusCodes.OK);
  })
  // The caster asks for more time on site (+1 hour by default). The
  // requester approves or declines; paid orders pay for the extra hours
  // through a second Checkout.
  .post("/:id/extension", zValidator("json", extensionSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { hours } = c.req.valid("json");
    const job = await loadOwnJob(db, id, user.id, "caster");
    if (!job) {
      return notFound(c);
    }
    if (!EXTENSION_STATUSES.has(job.status)) {
      return c.json(
        { message: "You can ask for more time once you're at the court." },
        HttpStatusCodes.CONFLICT
      );
    }
    const now = new Date();
    await db
      .update(castingJob)
      .set({
        extensionRequestedAt: now,
        extensionRequestedHours: hours,
        updatedAt: now,
      })
      .where(eq(castingJob.id, id));
    const priceCents = hours * CASTER_HOURLY_CENTS;
    await notify(c, db, {
      actorUserId: user.id,
      body: `${user.name} can stay ${hours} more hour${hours === 1 ? "" : "s"} for ${money(priceCents)}. Tap to approve.`,
      entityId: id,
      entityType: "casting_job",
      href: "/u/casts",
      id: `casting-extension:${id}:${now.getTime()}`,
      title: "More time?",
      type: "casting_job",
      userId: job.requesterUserId,
    });
    return c.json(
      {
        extension: {
          hours,
          priceCents,
          requestedAt: now,
        },
        id,
      },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/extension/respond",
    zValidator("json", extensionResponseSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user } = c.var.authSession;
      const id = c.req.param("id");
      const { approve } = c.req.valid("json");
      const job = await loadOwnJob(db, id, user.id, "requester");
      if (!job) {
        return notFound(c);
      }
      const hours = job.extensionRequestedHours;
      if (!hours || !EXTENSION_STATUSES.has(job.status)) {
        return c.json(
          { message: "There's no extra time waiting on you." },
          HttpStatusCodes.CONFLICT
        );
      }
      const clear = {
        extensionRequestedAt: null,
        extensionRequestedHours: null,
      };
      if (!approve) {
        await db
          .update(castingJob)
          .set({ ...clear, updatedAt: new Date() })
          .where(eq(castingJob.id, id));
        if (job.casterUserId) {
          await notify(c, db, {
            actorUserId: user.id,
            body: "The player passed on extra time. Wrap up at the booked end.",
            entityId: id,
            entityType: "casting_job",
            href: "/u/casts",
            id: `casting-extension-declined:${id}:${Date.now()}`,
            title: "No extra time",
            type: "casting_job",
            userId: job.casterUserId,
          });
        }
        return c.json(
          { approved: false, checkoutUrl: null, id },
          HttpStatusCodes.OK
        );
      }
      const priceCents = hours * CASTER_HOURLY_CENTS;
      // Free and unpaid orders extend right away; a paid order pays the
      // extra hours first and the Stripe webhook extends it.
      if (job.paymentStatus !== "paid" || job.priceCents === 0) {
        const endsAt = new Date(
          (job.endsAt ?? job.startsAt).getTime() + hours * 3_600_000
        );
        await db
          .update(castingJob)
          .set({
            ...clear,
            endsAt,
            requestedHours: job.requestedHours + hours,
            updatedAt: new Date(),
          })
          .where(eq(castingJob.id, id));
        return c.json(
          { approved: true, checkoutUrl: null, endsAt, id },
          HttpStatusCodes.OK
        );
      }
      if (job.extensionPaymentIntentId) {
        return c.json(
          { message: "This order already has paid extra time." },
          HttpStatusCodes.CONFLICT
        );
      }
      const secret = c.env.STRIPE_SECRET_KEY;
      if (!secret) {
        return c.json(
          { message: "Stripe is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      const appUrl =
        c.env.CORS_ORIGIN?.split(",")[0] ?? "http://localhost:3001";
      let checkoutUrl: null | string = null;
      try {
        const session = await stripeForm<Record<string, unknown>>(
          "/v1/checkout/sessions",
          secret,
          {
            cancel_url: `${appUrl}/u/casts?checkout=cast_extension_cancel`,
            client_reference_id: job.id,
            customer_email: user.email,
            "line_items[0][price_data][currency]": job.currency,
            "line_items[0][price_data][product_data][name]": `RallyCasts caster: ${hours} more hour${hours === 1 ? "" : "s"}`,
            "line_items[0][price_data][unit_amount]": String(priceCents),
            "line_items[0][quantity]": "1",
            "metadata[casting_extension_hours]": String(hours),
            "metadata[casting_job_id]": job.id,
            mode: "payment",
            success_url: `${appUrl}/u/casts?checkout=cast_extension_success`,
          },
          // A repeated approve of the same request reuses one session.
          `cast-ext-checkout:${job.id}:${job.extensionRequestedAt?.getTime() ?? 0}`
        );
        checkoutUrl = typeof session.url === "string" ? session.url : null;
      } catch {
        checkoutUrl = null;
      }
      if (!checkoutUrl) {
        return c.json(
          { message: "Stripe returned an invalid checkout session" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
      return c.json(
        { approved: true, checkoutUrl, endsAt: job.endsAt, id },
        HttpStatusCodes.OK
      );
    }
  )
  // The caster hands over the raw recording. It becomes the requester's
  // private video, and AI clip suggestions start once Mux has it.
  .post("/:id/deliver", zValidator("json", deliverSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const id = c.req.param("id");
    const { videoId } = c.req.valid("json");
    const job = await loadOwnJob(db, id, user.id, "caster");
    if (!job) {
      return notFound(c);
    }
    if (!["recording", "uploading", "completed"].includes(job.status)) {
      return c.json(
        { message: "Deliver the footage after recording." },
        HttpStatusCodes.CONFLICT
      );
    }
    const [raw] = await db
      .select({
        id: video.id,
        muxAssetId: video.muxAssetId,
        muxPlaybackId: video.muxPlaybackId,
        muxPlaybackPolicy: video.muxPlaybackPolicy,
        ownerUserId: video.ownerUserId,
        status: video.status,
      })
      .from(video)
      .where(eq(video.id, videoId))
      .limit(1);
    if (
      !raw ||
      (raw.ownerUserId !== user.id && raw.ownerUserId !== job.requesterUserId)
    ) {
      return c.json({ message: "Video not found" }, HttpStatusCodes.NOT_FOUND);
    }
    // Raw footage is private to the player: a ready public asset swaps to
    // signed playback now; a processing one is aligned by the Mux webhook.
    let signedPlaybackId: string | undefined;
    if (
      raw.status === "ready" &&
      raw.muxAssetId &&
      raw.muxPlaybackPolicy !== "signed"
    ) {
      if (!(c.env.MUX_TOKEN_ID && c.env.MUX_TOKEN_SECRET)) {
        return c.json(
          { message: "Mux playback policy is not configured" },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      try {
        signedPlaybackId = await replaceMuxAssetPlaybackPolicy(
          raw.muxAssetId,
          "signed",
          c.env.MUX_TOKEN_ID,
          c.env.MUX_TOKEN_SECRET,
          raw.muxPlaybackId
        );
      } catch {
        return c.json(
          { message: "Could not make the video private" },
          HttpStatusCodes.BAD_GATEWAY
        );
      }
    }
    const now = new Date();
    await db
      .update(video)
      .set({
        clipSuggestionsStatus: raw.status === "ready" ? "pending" : null,
        ...(signedPlaybackId
          ? { muxPlaybackId: signedPlaybackId, muxPlaybackPolicy: "signed" }
          : {}),
        ownerUserId: job.requesterUserId,
        thumbnailUrl: null,
        updatedAt: now,
        visibility: "private",
      })
      .where(eq(video.id, videoId));
    await removeSearchDocument(db, c.env, "video", videoId);
    await db
      .update(castingJob)
      .set({ rawVideoId: videoId, updatedAt: now })
      .where(eq(castingJob.id, id));
    if (raw.status === "ready") {
      queueClipSuggestions(c, videoId);
    }
    await notify(c, db, {
      actorUserId: user.id,
      body: "Your raw match video is in. Clip your best rallies and post them.",
      entityId: videoId,
      entityType: "video",
      href: `/videos/${videoId}/clips`,
      id: `casting-delivered:${id}`,
      title: "Your match video is ready",
      type: "casting_job",
      userId: job.requesterUserId,
    });
    return c.json(
      { id, rawVideoId: videoId, visibility: "private" as const },
      HttpStatusCodes.OK
    );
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
      return notFound(c);
    }
    if (job.status !== "accepted" && job.status !== "en_route") {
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
        enRouteAt: null,
        status: "requested",
        updatedAt: new Date(),
      })
      .where(eq(castingJob.id, id));

    return c.json({ id, status: "requested" }, HttpStatusCodes.OK);
  });
