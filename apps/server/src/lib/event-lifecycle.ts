import type { createDb } from "@rallycaststv/db";
import type { event } from "@rallycaststv/db/schema/domain";
import type { Context } from "hono";

import { enqueueEventActivity } from "./event-activity";
import type { EventActivityMessage } from "./event-activity";
import {
  removeSearchDocument,
  scheduleSearchDocumentIndex,
  upsertSearchDocument,
} from "./search-index";
import type { AppEnv } from "./types";

/**
 * Runs a non-critical promise after the response, falling back to a detached
 * promise when the runtime has no ExecutionContext (local tests).
 */
export const runInBackground = (
  c: Context<AppEnv>,
  promise: Promise<unknown>
) => {
  const task = (async () => {
    try {
      await promise;
    } catch (error) {
      console.error("Background event task failed:", error);
    }
  })();
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task;
  }
};

export const scheduleEventLifecycle = (
  queue: Queue<EventActivityMessage> | undefined,
  record: {
    checkInMinutes?: number | null;
    id: string;
    startsAt: Date | string;
  }
) => {
  const startsAt = new Date(record.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return Promise.resolve([]);
  }

  // The reminder goes out when check-in opens, so players can tap
  // "Check in" in Active Mode as soon as they get to the park.
  const reminderAt = new Date(
    startsAt.getTime() - (record.checkInMinutes ?? 30) * 60 * 1000
  );

  return Promise.all([
    enqueueEventActivity(queue, {
      deliverAt: reminderAt.toISOString(),
      eventId: record.id,
      type: "event.reminder",
    }),
    enqueueEventActivity(queue, {
      deliverAt: startsAt.toISOString(),
      eventId: record.id,
      type: "event.started",
    }),
  ]);
};

export const syncEventSearch = async (
  c: Context<AppEnv>,
  db: ReturnType<typeof createDb>,
  record: typeof event.$inferSelect
) => {
  if (record.status !== "published") {
    await removeSearchDocument(db, c.env, "event", record.id);
    return;
  }
  const searchRecord = await upsertSearchDocument(db, {
    content: [record.description, record.eventType, record.hostLabel]
      .filter(Boolean)
      .join(". "),
    entityId: record.id,
    entityType: "event",
    metadata: {
      organizationId: record.organizationId,
      venueId: record.venueId,
    },
    title: record.name,
  });
  scheduleSearchDocumentIndex(() => c.executionCtx, db, c.env, searchRecord);
};
