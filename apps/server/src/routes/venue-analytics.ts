import { createDb } from "@rallycaststv/db";
import { venueVisit } from "@rallycaststv/db/schema/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";

import type { AppEnv } from "../lib/types";
import { findVenueByIdOrSlug } from "../lib/venues";
import { optionalAuth } from "../middleware/auth";

type VenuePresenceStub = DurableObjectStub & {
  getActiveUsers: () => Promise<{ enteredAt: string; userId: string }[]>;
};

export const venueAnalyticsRouter = new Hono<AppEnv>().get(
  "/:id/analytics",
  optionalAuth,
  // oxlint-disable-next-line complexity -- Handler aggregates real presence, visits, peak hours and peak days.
  async (c) => {
    const param = c.req.param("id");
    const db = createDb(c.env.HYPERDRIVE.connectionString);
    const authUser = c.var.authSession?.user;

    const venueRecord = await findVenueByIdOrSlug({
      db,
      env: c.env,
      getExecutionContext: () => {
        try {
          return c.executionCtx;
        } catch {
          // Unit-test requests may not provide an execution context.
        }
      },
      param,
      userId: authUser?.id,
    });

    if (!venueRecord) {
      return c.json({ message: "Venue not found" }, HttpStatusCodes.NOT_FOUND);
    }

    const venueId = venueRecord.id;

    const retentionCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const retentionTask = (async () => {
      try {
        await db
          .delete(venueVisit)
          .where(
            sql`${venueVisit.createdAt} < ${retentionCutoff.toISOString()}`
          );
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "venue_visit_retention_failed",
            message: error instanceof Error ? error.message : "unknown error",
          })
        );
      }
    })();
    try {
      c.executionCtx.waitUntil(retentionTask);
    } catch {
      // Unit-test requests may not provide an execution context.
    }

    let activeUsers: { enteredAt: string; userId: string }[] = [];
    if (c.env.VENUE_PRESENCE) {
      try {
        const venuePresence: DurableObjectNamespace = c.env.VENUE_PRESENCE;
        const doId = venuePresence.idFromName(venueId);
        const presence = venuePresence.get(doId) as VenuePresenceStub;
        activeUsers = await presence.getActiveUsers();
      } catch (error) {
        console.warn("Failed to get venue active presence:", error);
      }
    }

    const activeCount = activeUsers.length;
    const isCheckedIn = Boolean(
      authUser && activeUsers.some((u) => u.userId === authUser.id)
    );

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayVisits = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          sql`${venueVisit.enteredAt} >= ${today.toISOString()}`
        )
      );

    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    weekStart.setHours(0, 0, 0, 0);
    const weekVisits = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          sql`${venueVisit.enteredAt} >= ${weekStart.toISOString()}`
        )
      );

    const durations = await db
      .select({
        avgDuration: sql<number>`AVG(${venueVisit.durationMinutes})::float`,
      })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          sql`${venueVisit.durationMinutes} IS NOT NULL`
        )
      );

    const peakHours = await db
      .select({
        hour: sql<number>`extract(hour from ${venueVisit.enteredAt})::int`,
        visits: sql<number>`count(*)::int`,
      })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          sql`${venueVisit.enteredAt} >= ${weekStart.toISOString()}`
        )
      )
      .groupBy(sql`extract(hour from ${venueVisit.enteredAt})::int`)
      .orderBy(desc(sql<number>`count(*)::int`))
      .limit(8);

    const monthStart = new Date();
    monthStart.setDate(monthStart.getDate() - 30);
    monthStart.setHours(0, 0, 0, 0);
    const peakDays = await db
      .select({
        day: sql<string>`extract(dow from ${venueVisit.enteredAt})::text`,
        visits: sql<number>`count(*)::int`,
      })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          sql`${venueVisit.enteredAt} >= ${monthStart.toISOString()}`
        )
      )
      .groupBy(sql`extract(dow from ${venueVisit.enteredAt})::text`)
      .orderBy(desc(sql<number>`count(*)::int`));

    const rawHeatScore = Math.min(
      100,
      Math.round(
        activeCount * 25 +
          (todayVisits[0]?.count ?? 0) * 10 +
          (weekVisits[0]?.count ?? 0) * 2
      )
    );

    return c.json(
      {
        activeCount,
        avgDurationMinutes: Math.round(durations[0]?.avgDuration ?? 0),
        heatScore: rawHeatScore,
        isCheckedIn,
        peakDays: peakDays.map((record) => ({
          day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
            Math.trunc(Number(record.day))
          ],
          visits: record.visits,
        })),
        peakHours: peakHours.map((record) => ({
          hour: `${record.hour}:00`,
          visits: record.visits,
        })),
        todayVisits: todayVisits[0]?.count ?? 0,
        weekVisits: weekVisits[0]?.count ?? 0,
      },
      HttpStatusCodes.OK
    );
  }
);
