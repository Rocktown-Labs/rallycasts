import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { REMINDER_LEAD_MS } from "../lib/casting-orders";

const MINUTE = 60 * 1000;

const seedUser = async (label: string) => {
  const userId = `${label}-${crypto.randomUUID()}`;
  await createDb(env.DB)
    .insert(user)
    .values({ email: `${userId}@example.com`, id: userId, name: label });
  return userId;
};

/** An unpaid order, so settling needs no Stripe call. */
const seedJob = async (input: {
  holdForArrival?: boolean;
  presenceDeadlineAt?: number;
  startsAt: number;
  status: string;
  withCaster?: boolean;
}) => {
  const requesterId = await seedUser("requester");
  const casterId = input.withCaster ? await seedUser("caster") : null;
  if (casterId) {
    await env.DB.prepare(
      "insert into caster_profile (user_id, display_name, status) values (?, 'Jon Caster', 'active')"
    )
      .bind(casterId)
      .run();
  }
  const jobId = `job-${crypto.randomUUID()}`;
  await env.DB.prepare(
    "insert into casting_job (id, requester_user_id, caster_user_id, status, price_cents, requested_hours, starts_at, ends_at, currency, presence_deadline_at, hold_for_arrival) values (?, ?, ?, ?, 4000, 2, ?, ?, 'usd', ?, ?)"
  )
    .bind(
      jobId,
      requesterId,
      casterId,
      input.status,
      input.startsAt,
      input.startsAt + 2 * 60 * MINUTE,
      input.presenceDeadlineAt ?? null,
      input.holdForArrival ? 1 : 0
    )
    .run();
  return { casterId, jobId, requesterId };
};

const readJob = (jobId: string) =>
  env.DB.prepare("select * from casting_job where id = ?")
    .bind(jobId)
    .first<Record<string, number | string | null>>();

const notificationsFor = async (userId: string) => {
  const rows = await env.DB.prepare(
    "select title from notification where user_id = ?"
  )
    .bind(userId)
    .all<{ title: string }>();
  return rows.results.map((row) => row.title);
};

const stubFor = (jobId: string) =>
  env.CASTING_ORDER_COORDINATOR.getByName(jobId);

describe("CastingOrderCoordinator Durable Object", () => {
  it("cancels an order once the requester's 5-minute window runs out", async () => {
    const { casterId, jobId, requesterId } = await seedJob({
      presenceDeadlineAt: Date.now() - MINUTE,
      startsAt: Date.now() - 10 * MINUTE,
      status: "accepted",
      withCaster: true,
    });
    const result = await runInDurableObject(stubFor(jobId), (instance) =>
      instance.sync(jobId)
    );
    expect(result).toMatchObject({ cancelled: true, status: "cancelled" });
    const job = await readJob(jobId);
    expect(job?.status).toBe("cancelled");
    expect(job?.cancelled_by).toBe("presence");
    const requesterNotes = await notificationsFor(requesterId);
    const casterNotes = await notificationsFor(casterId ?? "");
    expect(requesterNotes.length).toBeGreaterThan(0);
    expect(casterNotes.length).toBeGreaterThan(0);
  });

  it("arms an exact alarm for the presence deadline and fires it unattended", async () => {
    const deadline = Date.now() + 5 * MINUTE;
    const { jobId } = await seedJob({
      presenceDeadlineAt: deadline,
      startsAt: Date.now() - 10 * MINUTE,
      status: "arrived",
      withCaster: true,
    });
    const stub = stubFor(jobId);
    const result = await runInDurableObject(stub, (instance) =>
      instance.sync(jobId)
    );
    expect(result).toMatchObject({ cancelled: false, nextAlarmAt: deadline });
    const alarm = await runInDurableObject(stub, (_instance, state) =>
      state.storage.getAlarm()
    );
    expect(alarm).toBe(deadline);

    // Nobody opens the order again: the deadline passes, the alarm fires.
    await env.DB.prepare(
      "update casting_job set presence_deadline_at = ? where id = ?"
    )
      .bind(Date.now() - 1000, jobId)
      .run();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const cancelled = await readJob(jobId);
    expect(cancelled?.status).toBe("cancelled");
  });

  it("reminds a Later booking 15 minutes before start", async () => {
    const startsAt = Date.now() + 60 * MINUTE;
    const { jobId, requesterId } = await seedJob({
      holdForArrival: true,
      startsAt,
      status: "requested",
    });
    const stub = stubFor(jobId);
    const armed = await runInDurableObject(stub, (instance) =>
      instance.sync(jobId)
    );
    expect(armed).toMatchObject({
      nextAlarmAt: startsAt - REMINDER_LEAD_MS,
      reminded: false,
    });

    await env.DB.prepare("update casting_job set starts_at = ? where id = ?")
      .bind(Date.now() + 10 * MINUTE, jobId)
      .run();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const job = await readJob(jobId);
    expect(job?.reminder_sent_at).not.toBeNull();
    expect(job?.status).toBe("requested");
    expect(await notificationsFor(requesterId)).toContain("Head to the park");

    // The reminder goes out once; nothing else is pending.
    const again = await runInDurableObject(stub, (instance) =>
      instance.sync(jobId)
    );
    expect(again).toMatchObject({ nextAlarmAt: null, reminded: false });
  });

  it("clears its alarm when the order no longer exists", async () => {
    const stub = stubFor("job-missing");
    const result = await runInDurableObject(stub, (instance) =>
      instance.sync("job-missing")
    );
    expect(result).toEqual({
      cancelled: false,
      nextAlarmAt: null,
      reminded: false,
      status: null,
    });
  });
});
