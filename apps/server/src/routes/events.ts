import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user as userTable } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventPayment,
  eventRegistration,
  organizationMember,
  userProfile,
} from "@rallycaststv/db/schema/domain";
import { league } from "@rallycaststv/db/schema/leagues";
import { and, asc, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import type { Context } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { isPlatformAdminUser } from "../lib/admin";
import {
  buildRoundRobinMatches,
  buildSingleEliminationMatches,
} from "../lib/bracket";
import { enqueueEventActivity } from "../lib/event-activity";
import {
  runInBackground,
  scheduleEventLifecycle,
  syncEventSearch,
} from "../lib/event-lifecycle";
import { insertEventMatches } from "../lib/event-matches";
import { createId } from "../lib/ids";
import {
  createSideLabelResolver,
  loadLeagueSideLabels,
} from "../lib/league/labels";
import type { SideUserSummary } from "../lib/league/labels";
import { createNotification } from "../lib/notifications";
import {
  STRIPE_API_VERSION,
  STRIPE_REQUEST_TIMEOUT_MS,
} from "../lib/stripe-form";
import { sendTournamentNotification } from "../lib/tournament-notifications";
import type { AppEnv } from "../lib/types";
import { findOrCreateVenueFromGooglePlace } from "../lib/venues";
import { optionalAuth, requireAuth } from "../middleware/auth";

/**
 * Organizer-controlled preview branding. Applied to the private preview and
 * the published event page. Defaults are theme-driven, so every field is
 * optional; null clears a value.
 */
const eventBrandingSchema = z.object({
  accentColor: z
    .string()
    .regex(
      /^#[0-9a-fA-F]{6}$/u,
      "Accent color must be a hex color like #16a34a"
    )
    .optional(),
  bannerUrl: z.string().url().nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
});

export type EventBranding = z.infer<typeof eventBrandingSchema>;

const parseBranding = (brandingJson: string | null): EventBranding | null => {
  if (!brandingJson) {
    return null;
  }
  try {
    return eventBrandingSchema.parse(JSON.parse(brandingJson));
  } catch {
    return null;
  }
};

const eventFields = z.object({
  bracketType: z
    .enum(["single_elimination", "round_robin"])
    .default("single_elimination"),
  branding: eventBrandingSchema.optional(),
  capacity: z.number().int().positive().optional(),
  checkInMinutes: z.number().int().min(0).max(240).default(30),
  courtLabels: z.array(z.string().trim().min(1).max(40)).max(50).default([]),
  currency: z.literal("usd").default("usd"),
  description: z.string().max(2000).optional(),
  endsAt: z.coerce.date().optional(),
  entryFeeCents: z.number().int().min(0).max(1_000_000).default(0),
  eventType: z
    .enum(["open_play", "tournament", "clinic", "league"])
    .default("open_play"),
  googlePlaceId: z.string().min(1).optional(),
  name: z.string().min(1).max(160),
  organizationId: z.string().min(1).optional(),
  refundPolicy: z.string().max(1000).optional(),
  registrationDeadline: z.coerce.date().optional(),
  startsAt: z.coerce.date(),
  status: z
    .enum(["draft", "published", "cancelled", "completed"])
    .default("draft"),
  venueId: z.string().min(1).optional(),
});

const eventSchema = eventFields
  .refine((data) => !data.endsAt || data.endsAt > data.startsAt, {
    message: "Event must end after it starts.",
    path: ["endsAt"],
  })
  .refine(
    (data) =>
      data.status !== "published" ||
      Boolean(data.venueId || data.googlePlaceId),
    {
      message: "Published events require a validated location.",
      path: ["googlePlaceId"],
    }
  );

const updateEventSchema = eventFields
  .omit({ googlePlaceId: true, organizationId: true })
  .partial()
  .extend({
    // Optional content fields accept null so organizers can clear them;
    // omitted keys keep their current value. refundPolicy is NOT NULL in
    // the database, so it clears to an empty string instead.
    capacity: z.number().int().positive().nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    refundPolicy: z.string().max(1000).optional(),
    registrationDeadline: z.coerce.date().nullable().optional(),
  })
  .extend({
    // Zod keeps .default() values through .partial(), which would reset
    // these fields on every edit that leaves them out. Drop the defaults.
    bracketType: eventFields.shape.bracketType.unwrap().optional(),
    checkInMinutes: eventFields.shape.checkInMinutes.unwrap().optional(),
    courtLabels: eventFields.shape.courtLabels.unwrap().optional(),
    currency: eventFields.shape.currency.unwrap().optional(),
    entryFeeCents: eventFields.shape.entryFeeCents.unwrap().optional(),
    eventType: eventFields.shape.eventType.unwrap().optional(),
    status: eventFields.shape.status.unwrap().optional(),
  })
  .refine(
    (data) => !data.endsAt || !data.startsAt || data.endsAt > data.startsAt,
    {
      message: "Event must end after it starts.",
      path: ["endsAt"],
    }
  );

const generateBracketSchema = z.object({
  force: z.boolean().default(false),
});

const testNotificationSchema = z
  .object({ matchId: z.string().min(1).optional() })
  .default({});

const walkInSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    username: z.string().trim().min(1).max(80).optional(),
  })
  .refine((data) => data.name || data.username, {
    message: "Provide a player name or username.",
    path: ["name"],
  });

const updateRegistrationSchema = z.object({
  seed: z.number().int().positive().nullable().optional(),
  status: z
    .enum(["registered", "waitlisted", "cancelled", "checked_in"])
    .optional(),
});

const updateMatchSchema = z
  .object({
    courtLabel: z.string().max(80).optional(),
    playerOneScore: z.number().int().min(0).optional(),
    playerTwoScore: z.number().int().min(0).optional(),
    scheduledAt: z.coerce.date().optional(),
    status: z
      .enum(["scheduled", "in_progress", "completed", "cancelled"])
      .optional(),
    winnerUserId: z.string().min(1).optional(),
  })
  .refine((data) => data.status !== "completed" || data.winnerUserId, {
    message: "Completed matches require a winner.",
    path: ["winnerUserId"],
  });

/** Events stay in discovery lists this long past their start. */
const EVENT_LIST_GRACE_MS = 6 * 60 * 60 * 1000;

const submitScoreSchema = z.object({
  note: z.string().max(500).optional(),
  playerOneScore: z.number().int().min(0),
  playerTwoScore: z.number().int().min(0),
  winnerUserId: z.string().min(1),
});

const playerOneTable = alias(userTable, "player_one");
const playerTwoTable = alias(userTable, "player_two");
const winnerTable = alias(userTable, "winner");

type EventCoordinatorStub = DurableObjectStub & {
  getSnapshot: (eventId: string) => Promise<unknown>;
  joinEvent: (input: {
    eventId: string;
    userId: string;
  }) => Promise<
    | { error: "Event not found" }
    | { registration: typeof eventRegistration.$inferSelect }
  >;
  submitScore: (input: {
    eventId: string;
    matchId: string;
    note?: string;
    playerOneScore: number;
    playerTwoScore: number;
    submittedByUserId: string;
    winnerUserId: string;
  }) => Promise<
    | { error: string }
    | {
        status: "confirmed" | "disputed" | "pending";
        submission: Record<string, unknown>;
      }
  >;
};

const getEventCoordinator = (
  namespace: DurableObjectNamespace,
  eventId: string
): EventCoordinatorStub => {
  const id = namespace.idFromName(eventId);
  return namespace.get(id) as unknown as EventCoordinatorStub;
};

/** Upsert condition: the existing registration's payment no longer applies. */
const staleWalkInPayment = sql`(${eventRegistration.status} = 'cancelled' OR ${eventRegistration.paymentStatus} IN ('refunded', 'failed'))`;

const getManageableEvent = async (
  db: ReturnType<typeof createDb>,
  eventId: string,
  userId: string
) => {
  const [record] = await db
    .select()
    .from(event)
    .where(eq(event.id, eventId))
    .limit(1);
  if (!record) {
    return null;
  }
  if (record.organizerUserId === userId) {
    return record;
  }
  if (!record.organizationId) {
    return null;
  }
  const [membership] = await db
    .select({ role: organizationMember.role })
    .from(organizationMember)
    .where(
      and(
        eq(organizationMember.organizationId, record.organizationId),
        eq(organizationMember.userId, userId)
      )
    )
    .limit(1);
  return membership && membership.role !== "editor" ? record : null;
};

const waitUntil = (c: Context<AppEnv>, promise: Promise<unknown>) =>
  runInBackground(c, promise);

const refundCancelledEventPayments = async (
  db: ReturnType<typeof createDb>,
  notificationEnv: AppEnv["Bindings"],
  eventId: string,
  eventName: string,
  stripeSecretKey: string
) => {
  const payments = await db
    .select({ payment: eventPayment, registration: eventRegistration })
    .from(eventPayment)
    .innerJoin(
      eventRegistration,
      eq(eventPayment.registrationId, eventRegistration.id)
    )
    .where(
      and(
        eq(eventPayment.eventId, eventId),
        eq(eventPayment.status, "succeeded")
      )
    );
  const refundErrors: string[] = [];
  for (const { payment, registration } of payments) {
    if (!payment.stripePaymentIntentId) {
      refundErrors.push(payment.id);
      continue;
    }
    let response: Response;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Stripe refund flow: per-payment transactional updates, sequential to respect API limits
      response = await fetch("https://api.stripe.com/v1/refunds", {
        body: new URLSearchParams({
          payment_intent: payment.stripePaymentIntentId,
        }),
        headers: {
          Authorization: `Bearer ${stripeSecretKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Idempotency-Key": `event-cancel-refund/${payment.id}`,
          "Stripe-Version": STRIPE_API_VERSION,
        },
        method: "POST",
        signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
      });
    } catch {
      refundErrors.push(payment.id);
      continue;
    }
    if (!response.ok) {
      refundErrors.push(payment.id);
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stripe refund flow: per-payment transactional updates, sequential to respect API limits
    const refund = (await response.json()) as { id?: unknown };
    if (typeof refund.id !== "string") {
      refundErrors.push(payment.id);
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stripe refund flow: per-payment transactional updates, sequential to respect API limits
    const [refundedPayment] = await db
      .update(eventPayment)
      .set({
        status: "refunded",
        stripeRefundId: refund.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(eventPayment.id, payment.id),
          eq(eventPayment.status, "succeeded")
        )
      )
      .returning({ id: eventPayment.id });
    if (!refundedPayment) {
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stripe refund flow: per-payment transactional updates, sequential to respect API limits
    await db
      .update(eventRegistration)
      .set({
        paymentStatus: "refunded",
        status: "cancelled",
        updatedAt: new Date(),
      })
      .where(eq(eventRegistration.id, registration.id));
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stripe refund flow: per-payment transactional updates, sequential to respect API limits
    await createNotification(
      db,
      {
        body: `${eventName} was cancelled, so your registration was refunded in full.`,
        entityId: eventId,
        entityType: "event",
        href: `/events/${eventId}`,
        title: "Tournament cancelled and refunded",
        type: "event",
        userId: registration.userId,
      },
      notificationEnv
    );
  }
  if (refundErrors.length > 0) {
    throw new Error(
      `Stripe refunds failed for ${refundErrors.length} registration(s)`
    );
  }
};

const SEVEN_DEMO_USERS = [
  {
    name: "Marcus Vance",
    skillLevel: "advanced" as const,
    username: "vance_pickle",
  },
  {
    name: "Sarah Jenkins",
    skillLevel: "pro" as const,
    username: "sarah_smash",
  },
  {
    name: "Dave Miller",
    skillLevel: "intermediate" as const,
    username: "dave_kitchen",
  },
  {
    name: "Elena Rostova",
    skillLevel: "advanced" as const,
    username: "elena_drive",
  },
  {
    name: "Carlos Mendez",
    skillLevel: "intermediate" as const,
    username: "carlos_lob",
  },
  {
    name: "Chloe Bennett",
    skillLevel: "advanced" as const,
    username: "chloe_drop",
  },
  { name: "Zach Taylor", skillLevel: "pro" as const, username: "zach_erne" },
] as const;

async function seedDemoUsers(
  db: ReturnType<typeof createDb>,
  requestedCount: number,
  authUser?: {
    displayUsername?: string | null;
    email?: string | null;
    id: string;
    name?: string | null;
    username?: string | null;
  }
): Promise<string[]> {
  const primaryUserId = authUser?.id ?? "demo-cgstewart";
  const primaryUserName =
    authUser?.name ||
    authUser?.displayUsername ||
    authUser?.username ||
    "CG Stewart";
  const primaryUserEmail = authUser?.email || "cgstewart@rallycasts.com";
  const primaryUserUsername = authUser?.username || "cgstewart";

  if (!authUser) {
    await db
      .insert(userTable)
      .values({
        createdAt: new Date(),
        displayUsername: primaryUserName,
        email: primaryUserEmail,
        emailVerified: true,
        id: primaryUserId,
        name: primaryUserName,
        updatedAt: new Date(),
        username: primaryUserUsername,
      })
      .onConflictDoNothing();
  }

  await db
    .insert(userProfile)
    .values({
      accountTier: "premium",
      homeCity: "Searcy",
      homeState: "AR",
      isPlayer: true,
      onboardingStatus: "complete",
      skillLevel: "pro",
      userId: primaryUserId,
    })
    .onConflictDoNothing();

  const rosterCount = Math.max(0, requestedCount - 1);
  const personas =
    rosterCount <= SEVEN_DEMO_USERS.length
      ? SEVEN_DEMO_USERS.slice(0, rosterCount)
      : [
          ...SEVEN_DEMO_USERS,
          ...Array.from(
            { length: rosterCount - SEVEN_DEMO_USERS.length },
            (_, index) => {
              const suffix = index + 8;
              return {
                name: `Demo Player ${suffix}`,
                skillLevel: "intermediate" as const,
                username: `demo_player_${suffix}`,
              };
            }
          ),
        ];
  const playerIds: string[] = [
    primaryUserId,
    ...personas.map((persona) => `demo-${persona.username}`),
  ];

  await db
    .insert(userTable)
    .values(
      personas.map((demoUser) => ({
        createdAt: new Date(),
        displayUsername: demoUser.name,
        email: `${demoUser.username}@rallycasts.demo`,
        emailVerified: true,
        id: `demo-${demoUser.username}`,
        name: demoUser.name,
        updatedAt: new Date(),
        username: demoUser.username,
      }))
    )
    .onConflictDoNothing();

  await db
    .insert(userProfile)
    .values(
      personas.map((demoUser) => ({
        accountTier: "free" as const,
        homeCity: "Searcy",
        homeState: "AR",
        isPlayer: true,
        onboardingStatus: "complete" as const,
        skillLevel: demoUser.skillLevel,
        userId: `demo-${demoUser.username}`,
      }))
    )
    .onConflictDoNothing();

  return playerIds;
}

/**
 * Demo single-elimination bracket: standard seed placement (1 and 2 only
 * meet in the final), byes for the top seeds, and placeholder later rounds
 * that fill in as winners are recorded.
 */
function buildDemoBracketMatches(
  eventId: string,
  courtLabels: string[],
  playerIds: string[]
) {
  const matches = buildSingleEliminationMatches({
    courtLabels,
    createId,
    eventId,
    playerIds,
    startAt: new Date(),
  });
  const firstMatchId =
    matches.find((match) => match.playerOneUserId === playerIds[0])?.id ??
    matches[0]?.id;
  return { firstMatchId, matches };
}

async function seedDemoTournamentData(
  db: ReturnType<typeof createDb>,
  eventId: string,
  playerCount: number,
  authUser?: {
    displayUsername?: string | null;
    email?: string | null;
    id: string;
    name?: string | null;
    username?: string | null;
  },
  env?: { DB: D1Database; RESEND_API_KEY?: string }
) {
  const playerIds = await seedDemoUsers(db, playerCount, authUser);

  await db.delete(eventMatch).where(eq(eventMatch.eventId, eventId));
  await db
    .delete(eventRegistration)
    .where(eq(eventRegistration.eventId, eventId));

  await db.insert(eventRegistration).values(
    playerIds.map((userId, index) => ({
      createdAt: new Date(Date.now() - (playerIds.length - index) * 60_000),
      eventId,
      id: createId(),
      seed: index + 1,
      status: "checked_in" as const,
      userId,
    }))
  );

  const [eventRecord] = await db
    .select()
    .from(event)
    .where(eq(event.id, eventId))
    .limit(1);

  const parsedCourts = JSON.parse(
    eventRecord?.courtLabelsJson ?? "[]"
  ) as string[];
  const courtLabels =
    parsedCourts.length >= 4
      ? parsedCourts
      : ["Court 1", "Court 2", "Court 3", "Center Court"];

  const { matches, firstMatchId } = buildDemoBracketMatches(
    eventId,
    courtLabels,
    playerIds
  );

  await insertEventMatches(db, matches);
  await db
    .update(event)
    .set({ status: "published", updatedAt: new Date() })
    .where(eq(event.id, eventId));

  if (env) {
    await sendTournamentNotification({
      db,
      env,
      eventId,
      matchId: firstMatchId,
      targetUserId: playerIds[0],
      type: "match_ready",
    });
  }

  return { matchesCount: matches.length, playersCount: playerIds.length };
}

async function advanceDemoQuarterfinals(
  db: ReturnType<typeof createDb>,
  env: { DB: D1Database; RESEND_API_KEY?: string },
  eventId: string,
  authUser: { id: string },
  currentMatch: typeof eventMatch.$inferSelect
) {
  await db
    .update(eventMatch)
    .set({
      playerOneScore: currentMatch.playerOneUserId === authUser.id ? 11 : 7,
      playerTwoScore: currentMatch.playerOneUserId === authUser.id ? 7 : 11,
      status: "completed",
      updatedAt: new Date(),
      winnerUserId: authUser.id,
    })
    .where(eq(eventMatch.id, currentMatch.id));

  const otherQfs = await db
    .select()
    .from(eventMatch)
    .where(
      and(
        eq(eventMatch.eventId, eventId),
        eq(eventMatch.round, 1),
        ne(eventMatch.id, currentMatch.id)
      )
    )
    .orderBy(asc(eventMatch.createdAt));

  if (otherQfs[0]) {
    await db
      .update(eventMatch)
      .set({
        playerOneScore: 9,
        playerTwoScore: 11,
        status: "completed",
        updatedAt: new Date(),
        winnerUserId: otherQfs[0].playerTwoUserId,
      })
      .where(eq(eventMatch.id, otherQfs[0].id));
  }
  if (otherQfs[1]) {
    await db
      .update(eventMatch)
      .set({
        playerOneScore: 11,
        playerTwoScore: 6,
        status: "completed",
        updatedAt: new Date(),
        winnerUserId: otherQfs[1].playerOneUserId,
      })
      .where(eq(eventMatch.id, otherQfs[1].id));
  }
  if (otherQfs[2]) {
    await db
      .update(eventMatch)
      .set({
        playerOneScore: 11,
        playerTwoScore: 8,
        status: "completed",
        updatedAt: new Date(),
        winnerUserId: otherQfs[2].playerOneUserId,
      })
      .where(eq(eventMatch.id, otherQfs[2].id));
  }

  const sfMatches = await db
    .select()
    .from(eventMatch)
    .where(and(eq(eventMatch.eventId, eventId), eq(eventMatch.round, 2)))
    .orderBy(asc(eventMatch.createdAt));

  const sf1Opponent = otherQfs[0]?.playerTwoUserId ?? "demo-elena_drive";
  if (sfMatches[0]) {
    await db
      .update(eventMatch)
      .set({
        courtLabel: "Court 1",
        playerOneUserId: authUser.id,
        playerTwoUserId: sf1Opponent,
        status: "scheduled",
        updatedAt: new Date(),
      })
      .where(eq(eventMatch.id, sfMatches[0].id));
  }
  if (sfMatches[1]) {
    await db
      .update(eventMatch)
      .set({
        courtLabel: "Court 2",
        playerOneUserId: otherQfs[1]?.playerOneUserId ?? "demo-vance_pickle",
        playerTwoUserId: otherQfs[2]?.playerOneUserId ?? "demo-sarah_smash",
        status: "scheduled",
        updatedAt: new Date(),
      })
      .where(eq(eventMatch.id, sfMatches[1].id));
  }

  await sendTournamentNotification({
    db,
    env,
    eventId,
    matchId: sfMatches[0]?.id,
    targetUserId: authUser.id,
    type: "match_ready",
  });

  return {
    court: "Court 1",
    message:
      "Victory in Quarterfinals! Advanced to Semifinals. Match call notification and email sent.",
    nextRound: 2,
    opponent: "Elena Rostova",
    success: true,
  };
}

async function advanceDemoSemifinals(
  db: ReturnType<typeof createDb>,
  env: { DB: D1Database; RESEND_API_KEY?: string },
  eventId: string,
  authUser: { id: string },
  currentMatch: typeof eventMatch.$inferSelect
) {
  await db
    .update(eventMatch)
    .set({
      playerOneScore: currentMatch.playerOneUserId === authUser.id ? 11 : 8,
      playerTwoScore: currentMatch.playerOneUserId === authUser.id ? 8 : 11,
      status: "completed",
      updatedAt: new Date(),
      winnerUserId: authUser.id,
    })
    .where(eq(eventMatch.id, currentMatch.id));

  const otherSf = await db
    .select()
    .from(eventMatch)
    .where(
      and(
        eq(eventMatch.eventId, eventId),
        eq(eventMatch.round, 2),
        ne(eventMatch.id, currentMatch.id)
      )
    )
    .limit(1);

  if (otherSf[0]) {
    await db
      .update(eventMatch)
      .set({
        playerOneScore: 11,
        playerTwoScore: 9,
        status: "completed",
        updatedAt: new Date(),
        winnerUserId: otherSf[0].playerOneUserId ?? "demo-vance_pickle",
      })
      .where(eq(eventMatch.id, otherSf[0].id));
  }

  const [finalMatch] = await db
    .select()
    .from(eventMatch)
    .where(and(eq(eventMatch.eventId, eventId), eq(eventMatch.round, 3)))
    .limit(1);

  const finalOpponent = otherSf[0]?.playerOneUserId ?? "demo-vance_pickle";
  if (finalMatch) {
    await db
      .update(eventMatch)
      .set({
        courtLabel: "Center Court",
        playerOneUserId: authUser.id,
        playerTwoUserId: finalOpponent,
        status: "scheduled",
        updatedAt: new Date(),
      })
      .where(eq(eventMatch.id, finalMatch.id));
  }

  await sendTournamentNotification({
    db,
    env,
    eventId,
    matchId: finalMatch?.id,
    targetUserId: authUser.id,
    type: "match_ready",
  });

  return {
    court: "Center Court",
    message:
      "Victory in Semifinals! Advanced to the Championship Final! Match call notification and email sent.",
    nextRound: 3,
    opponent: "Marcus Vance",
    success: true,
  };
}

async function advanceDemoFinals(
  db: ReturnType<typeof createDb>,
  env: { DB: D1Database; RESEND_API_KEY?: string },
  eventId: string,
  authUser: {
    displayUsername?: string | null;
    id: string;
    name?: string | null;
    username?: string | null;
  },
  currentMatch: typeof eventMatch.$inferSelect
) {
  await db
    .update(eventMatch)
    .set({
      playerOneScore: currentMatch.playerOneUserId === authUser.id ? 11 : 9,
      playerTwoScore: currentMatch.playerOneUserId === authUser.id ? 9 : 11,
      status: "completed",
      updatedAt: new Date(),
      winnerUserId: authUser.id,
    })
    .where(eq(eventMatch.id, currentMatch.id));

  await db
    .update(event)
    .set({ status: "completed", updatedAt: new Date() })
    .where(eq(event.id, eventId));

  await sendTournamentNotification({
    db,
    env,
    eventId,
    targetUserId: authUser.id,
    type: "tournament_won",
  });

  return {
    champion: authUser.name || authUser.username || "CG Stewart",
    completed: true,
    message:
      "🏆 Championship Victory! You won the tournament! Celebration notification and email sent.",
    success: true,
  };
}

/**
 * Anyone who enabled organizer mode on their profile can host personal
 * tournaments; platform admins can always host.
 */
const isOrganizerUser = async (
  db: ReturnType<typeof createDb>,
  userId: string
) => {
  const [profile] = await db
    .select({ isOrganizer: userProfile.isOrganizer })
    .from(userProfile)
    .where(eq(userProfile.userId, userId))
    .limit(1);
  if (profile?.isOrganizer) {
    return true;
  }
  return isPlatformAdminUser(db, userId);
};

type PlayerSummary = {
  displayUsername: string | null;
  id: string;
  image: string | null;
  name: string;
  username: string | null;
} | null;

/**
 * Left-joined user columns are selected flat and folded here: Drizzle nulls a
 * nested object whenever its first column is null, which hid players whose
 * displayUsername is unset (most email sign-ups) as "TBD".
 */
const toPlayerSummary = (
  id: string | null,
  name: string | null,
  displayUsername: string | null,
  username: string | null,
  image: string | null
): PlayerSummary =>
  id
    ? {
        displayUsername,
        id,
        image,
        name: name || displayUsername || username || "Player",
        username,
      }
    : null;

export const eventsRouter = new Hono<AppEnv>()
  .get("/", async (c) => {
    const db = createDb(c.env.DB);
    // Discovery lists upcoming events only; without a date guard a stale
    // event would linger here for days after it ended.
    const upcomingCutoff = new Date(Date.now() - EVENT_LIST_GRACE_MS);
    const events = await db
      .select()
      .from(event)
      .where(
        and(eq(event.status, "published"), gte(event.startsAt, upcomingCutoff))
      )
      .orderBy(desc(event.startsAt))
      .limit(50);

    return c.json({ events }, HttpStatusCodes.OK);
  })
  .get("/mine", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const memberships = await db
      .select({ organizationId: organizationMember.organizationId })
      .from(organizationMember)
      .where(
        and(
          eq(organizationMember.userId, user.id),
          ne(organizationMember.role, "editor")
        )
      );
    const organizationIds = memberships.map(
      (membership) => membership.organizationId
    );
    const manageableEventsWhere =
      organizationIds.length > 0
        ? or(
            eq(event.organizerUserId, user.id),
            inArray(event.organizationId, organizationIds)
          )
        : eq(event.organizerUserId, user.id);
    const events = await db
      .select()
      .from(event)
      .where(manageableEventsWhere)
      .orderBy(desc(event.startsAt))
      .limit(100);

    return c.json({ events }, HttpStatusCodes.OK);
  })
  .post("/", requireAuth, zValidator("json", eventSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { user } = c.var.authSession;
    const data = c.req.valid("json");
    const { branding, googlePlaceId, ...eventData } = data;
    if (data.organizationId) {
      const [membership] = await db
        .select({ role: organizationMember.role })
        .from(organizationMember)
        .where(
          and(
            eq(organizationMember.organizationId, data.organizationId),
            eq(organizationMember.userId, user.id)
          )
        )
        .limit(1);
      if (!membership || membership.role === "editor") {
        return c.json({ message: "Forbidden" }, HttpStatusCodes.FORBIDDEN);
      }
    }
    const isPlatformAdmin = await isPlatformAdminUser(db, user.id);

    if (!data.organizationId && !(await isOrganizerUser(db, user.id))) {
      return c.json(
        { message: "Organizer profile required" },
        HttpStatusCodes.FORBIDDEN
      );
    }
    // Events belong to a club: only platform admins may host without one
    // (official RallyCasts events).
    if (!(data.organizationId || isPlatformAdmin)) {
      return c.json(
        { message: "An organization is required to host an event." },
        HttpStatusCodes.FORBIDDEN
      );
    }
    let { venueId } = eventData;
    if (googlePlaceId) {
      try {
        const validatedVenue = await findOrCreateVenueFromGooglePlace({
          db,
          env: c.env,
          getExecutionContext: () => {
            try {
              return c.executionCtx;
            } catch {
              // Hono app.request tests may not provide an ExecutionContext.
            }
          },
          placeId: googlePlaceId,
          userId: user.id,
        });
        venueId = validatedVenue.id;
      } catch (error) {
        console.error("Event location validation failed:", error);
        return c.json(
          { message: "Unable to validate event location" },
          HttpStatusCodes.BAD_REQUEST
        );
      }
    }

    // Official RallyCasts branding follows the chosen host: an admin hosting
    // through a club publishes as that club, not as RallyCasts.
    const isOfficialEvent = isPlatformAdmin && !data.organizationId;
    const record = {
      ...eventData,
      brandingJson: branding ? JSON.stringify(branding) : null,
      courtLabels: undefined,
      courtLabelsJson: JSON.stringify(data.courtLabels),
      hostLabel: isOfficialEvent ? "RallyCasts" : undefined,
      hostType: isOfficialEvent
        ? ("rallycasts" as const)
        : ("organizer" as const),
      id: createId(),
      organizerUserId: user.id,
      venueId,
    };

    const [created] = await db.insert(event).values(record).returning();
    if (record.status === "published") {
      waitUntil(c, scheduleEventLifecycle(c.env.EVENT_ACTIVITY_QUEUE, record));
    }
    if (created) {
      await syncEventSearch(c, db, created);
    }

    return c.json({ event: record }, HttpStatusCodes.CREATED);
  })
  .get("/:id", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const [record] = await db
      .select()
      .from(event)
      .where(eq(event.id, c.req.param("id")))
      .limit(1);

    if (!record) {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }

    // Draft, completed, and cancelled events stay hidden from the public,
    // but their organizers (directly or through their organization) must
    // reach them: the manage console operates across the whole lifecycle.
    if (record.status !== "published") {
      const authUser = c.var.authSession?.user;
      const manageable = authUser
        ? await getManageableEvent(db, record.id, authUser.id)
        : null;
      if (!manageable) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
    }

    return c.json(
      {
        event: {
          ...record,
          branding: parseBranding(record.brandingJson),
          brandingJson: undefined,
        },
      },
      HttpStatusCodes.OK
    );
  })
  .post("/:id/join", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    const id = c.req.param("id");
    const [record] = await db
      .select()
      .from(event)
      .where(eq(event.id, id))
      .limit(1);
    if (!record || record.status !== "published") {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }
    if (
      record.registrationDeadline &&
      record.registrationDeadline.getTime() < Date.now()
    ) {
      return c.json(
        { message: "Registration is closed" },
        HttpStatusCodes.CONFLICT
      );
    }
    if (record.entryFeeCents > 0) {
      return c.json(
        {
          checkoutRequired: true,
          message: "Paid events require Stripe Checkout",
        },
        HttpStatusCodes.PAYMENT_REQUIRED
      );
    }
    const result = await getEventCoordinator(
      c.env.EVENT_COORDINATOR,
      id
    ).joinEvent({
      eventId: id,
      userId: authUser.id,
    });

    if ("error" in result) {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }

    return c.json({ registration: result.registration }, HttpStatusCodes.OK);
  })
  .delete("/:id/join", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    const id = c.req.param("id");
    const [existing] = await db
      .select({ paymentStatus: eventRegistration.paymentStatus })
      .from(eventRegistration)
      .where(
        and(
          eq(eventRegistration.eventId, id),
          eq(eventRegistration.userId, authUser.id)
        )
      )
      .limit(1);
    // Paid entries must go through the Stripe refund route so the player
    // gets their money back; a plain leave would keep the charge.
    if (existing?.paymentStatus === "paid") {
      return c.json(
        {
          message: "Paid registrations are cancelled through a refund.",
          refundRequired: true,
        },
        HttpStatusCodes.CONFLICT
      );
    }

    await db
      .update(eventRegistration)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(eventRegistration.eventId, id),
          eq(eventRegistration.userId, authUser.id)
        )
      );

    return c.json({ joined: false }, HttpStatusCodes.OK);
  })
  .get("/:id/players", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const id = c.req.param("id");
    // Managers see the full lifecycle picture: unpaid (pending payment)
    // registrations that hold capacity, plus completed and cancelled
    // events' final rosters. The public only sees active rosters of
    // published events.
    const authUser = c.var.authSession?.user;
    const isManager = authUser
      ? Boolean(await getManageableEvent(db, id, authUser.id))
      : false;
    const players = await db
      .select({
        player: {
          displayUsername: userTable.displayUsername,
          id: userTable.id,
          image: userTable.image,
          name: userTable.name,
          username: userTable.username,
        },
        registration: {
          createdAt: eventRegistration.createdAt,
          id: eventRegistration.id,
          paymentStatus: eventRegistration.paymentStatus,
          seed: eventRegistration.seed,
          status: eventRegistration.status,
        },
      })
      .from(eventRegistration)
      .innerJoin(event, eq(eventRegistration.eventId, event.id))
      .innerJoin(userTable, eq(eventRegistration.userId, userTable.id))
      .where(
        and(
          eq(event.id, id),
          ...(isManager ? [] : [eq(event.status, "published")]),
          inArray(
            eventRegistration.status,
            isManager
              ? ["checked_in", "pending_payment", "registered", "waitlisted"]
              : ["checked_in", "registered", "waitlisted"]
          )
        )
      )
      .orderBy(asc(eventRegistration.createdAt));

    // Payment status is private: managers see everyone's, a player only
    // their own (the cancel flow needs it to route paid entries to refunds).
    const visiblePlayers = players.map((row) =>
      isManager || row.player.id === authUser?.id
        ? row
        : {
            ...row,
            registration: { ...row.registration, paymentStatus: undefined },
          }
    );

    return c.json({ players: visiblePlayers }, HttpStatusCodes.OK);
  })
  .get("/:id/live", async (c) => {
    const db = createDb(c.env.DB);
    const id = c.req.param("id");
    const [publishedEvent] = await db
      .select({ id: event.id })
      .from(event)
      .where(and(eq(event.id, id), eq(event.status, "published")))
      .limit(1);
    if (!publishedEvent) {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }
    const snapshot = await getEventCoordinator(
      c.env.EVENT_COORDINATOR,
      id
    ).getSnapshot(id);

    return c.json({ snapshot }, HttpStatusCodes.OK);
  })
  .get("/:id/bracket", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const id = c.req.param("id");
    const [record] = await db
      .select({
        eventType: event.eventType,
        id: event.id,
        status: event.status,
      })
      .from(event)
      .where(eq(event.id, id))
      .limit(1);
    if (!record) {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }
    // Public users only see brackets for published events; managers also
    // see the bracket of completed and cancelled events from the console.
    if (record.status !== "published") {
      const authUser = c.var.authSession?.user;
      const manageable = authUser
        ? await getManageableEvent(db, id, authUser.id)
        : null;
      if (!manageable) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
    }
    const rows = await db
      .select({
        match: eventMatch,
        playerOneDisplayUsername: playerOneTable.displayUsername,
        playerOneId: playerOneTable.id,
        playerOneImage: playerOneTable.image,
        playerOneName: playerOneTable.name,
        playerOneUsername: playerOneTable.username,
        playerTwoDisplayUsername: playerTwoTable.displayUsername,
        playerTwoId: playerTwoTable.id,
        playerTwoImage: playerTwoTable.image,
        playerTwoName: playerTwoTable.name,
        playerTwoUsername: playerTwoTable.username,
        winnerDisplayUsername: winnerTable.displayUsername,
        winnerId: winnerTable.id,
        winnerImage: winnerTable.image,
        winnerName: winnerTable.name,
        winnerUsername: winnerTable.username,
      })
      .from(eventMatch)
      .leftJoin(
        playerOneTable,
        eq(eventMatch.playerOneUserId, playerOneTable.id)
      )
      .leftJoin(
        playerTwoTable,
        eq(eventMatch.playerTwoUserId, playerTwoTable.id)
      )
      .leftJoin(winnerTable, eq(eventMatch.winnerUserId, winnerTable.id))
      .where(eq(eventMatch.eventId, id))
      .orderBy(
        asc(eventMatch.round),
        asc(eventMatch.createdAt),
        asc(eventMatch.scheduledAt),
        asc(eventMatch.id)
      );
    // League playoff events store team/captain labels on round-1 sides and
    // fill later rounds when a winner advances. Resolve missing labels on
    // read so round-2+ slots always show the team or player name.
    const [playoffLeague] =
      record.eventType === "league"
        ? await db
            .select({ id: league.id })
            .from(league)
            .where(eq(league.playoffEventId, id))
            .limit(1)
        : [];
    const { teamNameById, teamNameByUser } = playoffLeague
      ? await loadLeagueSideLabels(db, playoffLeague.id)
      : {
          teamNameById: new Map<string, string>(),
          teamNameByUser: new Map<string, string>(),
        };
    const userSummaryById = new Map<string, SideUserSummary>();
    for (const row of rows) {
      if (row.playerOneId) {
        userSummaryById.set(row.playerOneId, {
          displayName: row.playerOneDisplayUsername ?? row.playerOneName,
          name: row.playerOneName,
          username: row.playerOneUsername,
        });
      }
      if (row.playerTwoId) {
        userSummaryById.set(row.playerTwoId, {
          displayName: row.playerTwoDisplayUsername ?? row.playerTwoName,
          name: row.playerTwoName,
          username: row.playerTwoUsername,
        });
      }
    }
    const resolveLabel = playoffLeague
      ? createSideLabelResolver({
          teamNameById,
          teamNameByUser,
          userSummaryById,
        })
      : null;
    const matches = rows.map((row) => {
      const playerOne = toPlayerSummary(
        row.playerOneId,
        row.playerOneName,
        row.playerOneDisplayUsername,
        row.playerOneUsername,
        row.playerOneImage
      );
      const playerTwo = toPlayerSummary(
        row.playerTwoId,
        row.playerTwoName,
        row.playerTwoDisplayUsername,
        row.playerTwoUsername,
        row.playerTwoImage
      );
      const sideOneLabel = resolveLabel
        ? resolveLabel({
            explicitLabel: row.match.sideOneLabel,
            teamId: row.match.sideOneTeamId,
            userId: row.match.playerOneUserId,
          })
        : null;
      const sideTwoLabel = resolveLabel
        ? resolveLabel({
            explicitLabel: row.match.sideTwoLabel,
            teamId: row.match.sideTwoTeamId,
            userId: row.match.playerTwoUserId,
          })
        : null;
      return {
        match: {
          ...row.match,
          sideOneLabel: sideOneLabel ?? row.match.sideOneLabel,
          sideTwoLabel: sideTwoLabel ?? row.match.sideTwoLabel,
        },
        playerOne,
        playerTwo,
        sideOneLabel,
        sideTwoLabel,
        winner: toPlayerSummary(
          row.winnerId,
          row.winnerName,
          row.winnerDisplayUsername,
          row.winnerUsername,
          row.winnerImage
        ),
      };
    });

    return c.json({ matches }, HttpStatusCodes.OK);
  })
  .post(
    "/:id/bracket/generate",
    requireAuth,
    zValidator("json", generateBracketSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const { force } = c.req.valid("json");
      const record = await getManageableEvent(db, id, authUser.id);

      if (!record) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      const existingMatches = await db
        .select({ id: eventMatch.id })
        .from(eventMatch)
        .where(eq(eventMatch.eventId, id))
        .limit(1);

      if (existingMatches.length > 0 && !force) {
        return c.json(
          { message: "Bracket already exists" },
          HttpStatusCodes.CONFLICT
        );
      }

      const registrations = await db
        .select()
        .from(eventRegistration)
        .where(
          and(
            eq(eventRegistration.eventId, id),
            inArray(eventRegistration.status, ["checked_in", "registered"])
          )
        )
        .orderBy(asc(eventRegistration.seed), asc(eventRegistration.createdAt));

      if (registrations.length < 2) {
        return c.json(
          { message: "At least two players are required for a bracket" },
          HttpStatusCodes.BAD_REQUEST
        );
      }

      // Only clear the old bracket (and its scores) once a new one can be
      // built, so a failed regeneration never leaves the event empty.
      if (force) {
        await db.delete(eventMatch).where(eq(eventMatch.eventId, id));
      }

      const courtLabels = JSON.parse(
        record.courtLabelsJson ?? "[]"
      ) as string[];
      const generate =
        record.bracketType === "round_robin"
          ? buildRoundRobinMatches
          : buildSingleEliminationMatches;
      const matches = generate({
        courtLabels,
        createId,
        eventId: id,
        playerIds: registrations.map((registration) => registration.userId),
      });

      await insertEventMatches(db, matches);
      for (const match of matches) {
        if (
          match.status !== "scheduled" ||
          !(match.playerOneUserId && match.playerTwoUserId)
        ) {
          continue;
        }
        waitUntil(
          c,
          enqueueEventActivity(c.env.EVENT_ACTIVITY_QUEUE, {
            eventId: id,
            matchId: match.id,
            type: "event.match.assigned",
          })
        );
      }

      return c.json({ matches }, HttpStatusCodes.CREATED);
    }
  )
  .post(
    "/:id/seed-demo",
    requireAuth,
    zValidator(
      "json",
      z.object({ playerCount: z.number().int().min(2).max(64).default(8) })
    ),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      // Demo seeding generates fake competitor rosters; platform admins
      // only, on every environment (prod included), so organizers can test
      // brackets against real data without the endpoint being public.
      if (!(await isPlatformAdminUser(db, authUser.id))) {
        return c.json(
          { message: "Only platform admins can seed demo brackets" },
          HttpStatusCodes.FORBIDDEN
        );
      }
      const id = c.req.param("id");
      const { playerCount } = c.req.valid("json");
      const record = await getManageableEvent(db, id, authUser.id);
      if (!record) {
        return c.json(
          { message: "Event not found or unauthorized" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      const result = await seedDemoTournamentData(
        db,
        id,
        playerCount,
        authUser,
        c.env
      );
      return c.json(
        {
          matchesCount: result.matchesCount,
          message: `Tournament seeded with ${result.playersCount} competitors including ${authUser.name || authUser.username || "you"} as Seed #1! Match assignment notification sent.`,
          playersCount: result.playersCount,
          success: true,
        },
        HttpStatusCodes.CREATED
      );
    }
  )
  .post(
    "/:id/test-notification",
    requireAuth,
    zValidator("json", testNotificationSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const { matchId } = c.req.valid("json");
      const record = await getManageableEvent(db, id, authUser.id);
      if (!record) {
        return c.json(
          { message: "Event not found or unauthorized" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      if (matchId) {
        const [match] = await db
          .select({ id: eventMatch.id })
          .from(eventMatch)
          .where(and(eq(eventMatch.id, matchId), eq(eventMatch.eventId, id)))
          .limit(1);
        if (!match) {
          return c.json(
            { message: "Match not found" },
            HttpStatusCodes.NOT_FOUND
          );
        }
      }

      // "Call court" for a specific match notifies both of its players; the
      // bare test call (no match) still pings the organizer only.
      const result = await sendTournamentNotification({
        db,
        env: c.env,
        eventId: id,
        ...(matchId ? { matchId } : { targetUserId: authUser.id }),
        type: "match_ready",
      });

      if ("error" in result && result.error) {
        return c.json(
          { message: result.error, success: false },
          HttpStatusCodes.BAD_REQUEST
        );
      }

      const courtLabel =
        "courtLabel" in result && result.courtLabel
          ? result.courtLabel
          : "Court 1";
      const roundName =
        "roundName" in result && result.roundName ? result.roundName : "Round";

      return c.json(
        {
          court: courtLabel,
          message: `Match call notification sent for ${courtLabel} (${roundName})!`,
          round: roundName,
          success: true,
        },
        HttpStatusCodes.OK
      );
    }
  )
  .post("/:id/advance-demo-round", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    if (!(await isPlatformAdminUser(db, authUser.id))) {
      return c.json(
        { message: "Only platform admins can advance demo brackets" },
        HttpStatusCodes.FORBIDDEN
      );
    }
    const id = c.req.param("id");
    const [record] = await db
      .select()
      .from(event)
      .where(eq(event.id, id))
      .limit(1);

    if (!record) {
      return c.json({ message: "Event not found" }, HttpStatusCodes.NOT_FOUND);
    }

    const userMatches = await db
      .select()
      .from(eventMatch)
      .where(
        and(
          eq(eventMatch.eventId, id),
          or(
            eq(eventMatch.playerOneUserId, authUser.id),
            eq(eventMatch.playerTwoUserId, authUser.id)
          )
        )
      )
      .orderBy(desc(eventMatch.round));

    const currentMatch =
      userMatches.find(
        (m) => m.status === "scheduled" || m.status === "in_progress"
      ) ?? userMatches[0];

    if (!currentMatch) {
      return c.json(
        { message: "No match found for your player in this tournament" },
        HttpStatusCodes.BAD_REQUEST
      );
    }

    if (currentMatch.round === 1) {
      const result = await advanceDemoQuarterfinals(
        db,
        c.env,
        id,
        authUser,
        currentMatch
      );
      return c.json(result, HttpStatusCodes.OK);
    }

    if (currentMatch.round === 2) {
      const result = await advanceDemoSemifinals(
        db,
        c.env,
        id,
        authUser,
        currentMatch
      );
      return c.json(result, HttpStatusCodes.OK);
    }

    if (currentMatch.round === 3) {
      const result = await advanceDemoFinals(
        db,
        c.env,
        id,
        authUser,
        currentMatch
      );
      return c.json(result, HttpStatusCodes.OK);
    }

    return c.json(
      { message: "Tournament already completed!", success: true },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/registrations",
    requireAuth,
    zValidator("json", walkInSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const record = await getManageableEvent(db, id, authUser.id);
      if (!record) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (record.status === "cancelled" || record.status === "completed") {
        return c.json(
          { message: `Walk-ins are closed for a ${record.status} event` },
          HttpStatusCodes.CONFLICT
        );
      }
      const { name, username } = c.req.valid("json");

      // Walk-ins: an existing player by username, or a guest player record
      // that cannot sign in (registrations need a real user row).
      let playerId: string | null = null;
      let playerName = name ?? username ?? "Walk-in player";
      if (username) {
        const handle = username.replace(/^@/u, "").toLowerCase();
        const [existing] = await db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(eq(userTable.username, handle))
          .limit(1);
        if (existing) {
          playerId = existing.id;
          playerName = existing.name;
        } else if (!name) {
          return c.json(
            { message: `No player found with username @${handle}` },
            HttpStatusCodes.NOT_FOUND
          );
        }
      }
      if (!playerId) {
        playerId = `walkin-${createId()}`;
        await db.insert(userTable).values({
          createdAt: new Date(),
          email: `${playerId.toLowerCase()}@walkin.rallycasts.invalid`,
          emailVerified: false,
          id: playerId,
          name: playerName,
          updatedAt: new Date(),
        });
      }

      const [registration] = await db
        .insert(eventRegistration)
        .values({
          checkedInAt: new Date(),
          eventId: id,
          id: createId(),
          status: "checked_in",
          userId: playerId,
        })
        .onConflictDoUpdate({
          // Reviving a cancelled, refunded or failed registration starts a
          // fresh walk-in entry, so its old payment state must not carry over.
          set: {
            checkedInAt: new Date(),
            paidAmountCents: sql`CASE WHEN ${staleWalkInPayment} THEN 0 ELSE ${eventRegistration.paidAmountCents} END`,
            paymentStatus: sql`CASE WHEN ${staleWalkInPayment} THEN 'not_required' ELSE ${eventRegistration.paymentStatus} END`,
            status: "checked_in",
            updatedAt: new Date(),
          },
          target: [eventRegistration.eventId, eventRegistration.userId],
        })
        .returning();

      return c.json(
        { player: { id: playerId, name: playerName }, registration },
        HttpStatusCodes.CREATED
      );
    }
  )
  .patch(
    "/:id/registrations/:registrationId",
    requireAuth,
    zValidator("json", updateRegistrationSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const record = await getManageableEvent(db, id, authUser.id);
      if (!record) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [registration] = await db
        .update(eventRegistration)
        .set({ ...c.req.valid("json"), updatedAt: new Date() })
        .where(
          and(
            eq(eventRegistration.id, c.req.param("registrationId")),
            eq(eventRegistration.eventId, id)
          )
        )
        .returning();
      if (!registration) {
        return c.json(
          { message: "Registration not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      return c.json({ registration }, HttpStatusCodes.OK);
    }
  )
  .post(
    "/:id/matches/:matchId/scores",
    requireAuth,
    zValidator("json", submitScoreSchema),
    async (c) => {
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const matchId = c.req.param("matchId");
      const data = c.req.valid("json");
      const result = await getEventCoordinator(
        c.env.EVENT_COORDINATOR,
        id
      ).submitScore({
        ...data,
        eventId: id,
        matchId,
        submittedByUserId: authUser.id,
      });

      if ("error" in result) {
        const errorStatus = {
          "Match is already closed": HttpStatusCodes.CONFLICT,
          "Match not found": HttpStatusCodes.NOT_FOUND,
        } as Record<string, 404 | 409>;
        return c.json(
          { message: result.error },
          errorStatus[result.error] ?? HttpStatusCodes.BAD_REQUEST
        );
      }

      return c.json(result, HttpStatusCodes.OK);
    }
  )
  .patch(
    "/:id/matches/:matchId",
    requireAuth,
    zValidator("json", updateMatchSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const id = c.req.param("id");
      const matchId = c.req.param("matchId");
      const data = c.req.valid("json");
      const record = await getManageableEvent(db, id, authUser.id);

      if (!record) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      const [match] = await db
        .select()
        .from(eventMatch)
        .where(and(eq(eventMatch.id, matchId), eq(eventMatch.eventId, id)))
        .limit(1);

      if (!match) {
        return c.json(
          { message: "Match not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      if (
        data.winnerUserId &&
        data.winnerUserId !== match.playerOneUserId &&
        data.winnerUserId !== match.playerTwoUserId
      ) {
        return c.json(
          { message: "Winner must be one of the match players" },
          HttpStatusCodes.BAD_REQUEST
        );
      }

      await db
        .update(eventMatch)
        .set({ ...data, updatedAt: new Date() })
        .where(and(eq(eventMatch.id, matchId), eq(eventMatch.eventId, id)));

      return c.json({ id: matchId, ...data }, HttpStatusCodes.OK);
    }
  )
  .patch(
    "/:id",
    requireAuth,
    zValidator("json", updateEventSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user } = c.var.authSession;
      const id = c.req.param("id");
      const data = c.req.valid("json");
      const { branding, ...updateData } = data;

      const manageableEvent = await getManageableEvent(db, id, user.id);
      if (!manageableEvent) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (
        data.status === "published" &&
        !(data.venueId ?? manageableEvent.venueId)
      ) {
        return c.json(
          { message: "Published events require a validated location" },
          HttpStatusCodes.BAD_REQUEST
        );
      }
      if (data.status === "cancelled") {
        const [succeededPayment] = await db
          .select({ id: eventPayment.id })
          .from(eventPayment)
          .where(
            and(
              eq(eventPayment.eventId, id),
              eq(eventPayment.status, "succeeded")
            )
          )
          .limit(1);
        if (succeededPayment && !c.env.STRIPE_SECRET_KEY) {
          return c.json(
            { message: "Stripe is required to cancel paid events" },
            HttpStatusCodes.SERVICE_UNAVAILABLE
          );
        }
        if (succeededPayment && c.env.STRIPE_SECRET_KEY) {
          try {
            await refundCancelledEventPayments(
              db,
              c.env,
              id,
              manageableEvent.name,
              c.env.STRIPE_SECRET_KEY
            );
          } catch (error) {
            console.error(
              JSON.stringify({
                event: "event_cancellation_refund_failed",
                eventId: id,
                message:
                  error instanceof Error ? error.message : "unknown error",
              })
            );
            return c.json(
              { message: "Event refunds could not be completed" },
              HttpStatusCodes.BAD_GATEWAY
            );
          }
        }
      }
      await db
        .update(event)
        .set({
          ...updateData,
          ...(branding === undefined
            ? {}
            : { brandingJson: JSON.stringify(branding) }),
          updatedAt: new Date(),
        })
        .where(eq(event.id, id));
      const [updated] = await db
        .select()
        .from(event)
        .where(eq(event.id, id))
        .limit(1);

      if (!updated) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      // Publishing, or moving a published event, queues fresh reminders.
      // The queue drops the old ones because their time no longer matches.
      const timingChanged =
        data.startsAt !== undefined || data.checkInMinutes !== undefined;
      if (
        data.status === "published" ||
        (updated.status === "published" && timingChanged)
      ) {
        waitUntil(
          c,
          scheduleEventLifecycle(c.env.EVENT_ACTIVITY_QUEUE, updated)
        );
      }
      await syncEventSearch(c, db, updated);

      return c.json({ event: updated }, HttpStatusCodes.OK);
    }
  );
