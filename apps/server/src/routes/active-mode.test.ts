import { createDb } from "@rallycaststv/db";
import {
  event,
  eventMatch,
  eventRegistration,
  venue,
} from "@rallycaststv/db/schema/domain";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import app from "../index";

const signUp = async (name: string) => {
  const username = `active${crypto.randomUUID().slice(0, 8)}`;
  const response = await app.request(
    "/api/auth/sign-up/email",
    {
      body: JSON.stringify({
        email: `${username}@example.com`,
        name,
        password: "password-12345678",
        username,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    env
  );
  const body = (await response.json()) as { user: { id: string } };
  return { cookie: response.headers.get("set-cookie") ?? "", id: body.user.id };
};

const get = (path: string, cookie: string) =>
  app.request(path, { headers: { Cookie: cookie } }, env);

const post = (path: string, cookie: string) =>
  app.request(path, { headers: { Cookie: cookie }, method: "POST" }, env);

describe("active mode route", () => {
  it("requires sign-in and valid coordinates", async () => {
    const anonymous = await app.request(
      "/api/v1/active-mode?lat=1&lng=1",
      {},
      env
    );
    expect(anonymous.status).toBe(401);
    const viewer = await signUp("Coordinates");
    const bad = await get("/api/v1/active-mode?lat=200&lng=1", viewer.cookie);
    expect(bad.status).toBe(400);
  });

  it("returns the venue, its tournament, the next match and players here", async () => {
    const db = createDb(env.DB);
    const viewer = await signUp("Viewer Player");
    const rival = await signUp("Rival Player");
    // Unique coordinates per run so other tests' venues never match.
    const latitude = 10 + Math.random() * 40;
    const longitude = -120 + Math.random() * 40;
    const venueId = `venue-active-${crypto.randomUUID()}`;
    await db.insert(venue).values({
      courtCount: 6,
      id: venueId,
      latitude,
      longitude,
      name: "Active Mode Park",
      venueType: "park",
    });
    const eventId = `event-active-${crypto.randomUUID()}`;
    await db.insert(event).values({
      checkInMinutes: 30,
      eventType: "tournament",
      id: eventId,
      name: "Winter Open",
      organizerUserId: rival.id,
      startsAt: new Date(Date.now() + 2 * 3_600_000),
      status: "published",
      venueId,
    });
    await db.insert(eventRegistration).values([
      { eventId, id: crypto.randomUUID(), userId: viewer.id },
      { eventId, id: crypto.randomUUID(), userId: rival.id },
    ]);
    await db.insert(eventMatch).values({
      courtLabel: "Court 3",
      eventId,
      id: crypto.randomUUID(),
      playerOneUserId: rival.id,
      playerTwoUserId: viewer.id,
      round: 1,
    });

    const away = await get(
      `/api/v1/active-mode?lat=${latitude + 0.02}&lng=${longitude}`,
      viewer.cookie
    );
    await expect(away.json()).resolves.toMatchObject({ venue: null });

    const rivalCheckIn = await post(
      `/api/v1/venues/${venueId}/check-in`,
      rival.cookie
    );
    expect(rivalCheckIn.status).toBe(200);

    const response = await get(
      `/api/v1/active-mode?lat=${latitude + 0.0005}&lng=${longitude}`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      event: {
        eventType: "tournament",
        id: eventId,
        name: "Winter Open",
        nextMatch: {
          courtLabel: "Court 3",
          opponentLabel: "Rival Player",
          round: 1,
        },
        phase: "upcoming",
        viewer: { checkedIn: false, registered: true },
      },
      league: null,
      playersHere: [{ id: rival.id, name: "Rival Player" }],
      playersHereCount: 1,
      venue: { id: venueId, name: "Active Mode Park" },
      viewerHere: false,
    });

    await post(`/api/v1/venues/${venueId}/check-in`, viewer.cookie);
    const afterResponse = await get(
      `/api/v1/active-mode?lat=${latitude}&lng=${longitude}`,
      viewer.cookie
    );
    const after = (await afterResponse.json()) as {
      playersHereCount: number;
      viewerHere: boolean;
    };
    expect(after).toMatchObject({ playersHereCount: 1, viewerHere: true });

    // Checking in at another park moves the rival out of this one.
    const otherVenueId = `venue-active-${crypto.randomUUID()}`;
    await db.insert(venue).values({
      courtCount: 2,
      id: otherVenueId,
      latitude: latitude + 1,
      longitude,
      name: "Other Park",
      venueType: "park",
    });
    const moved = await post(
      `/api/v1/venues/${otherVenueId}/check-in`,
      rival.cookie
    );
    expect(moved.status).toBe(200);
    const movedResponse = await get(
      `/api/v1/active-mode?lat=${latitude}&lng=${longitude}`,
      viewer.cookie
    );
    const afterMove = (await movedResponse.json()) as Record<string, unknown>;
    expect(afterMove).toMatchObject({
      playersHere: [],
      playersHereCount: 0,
      viewerHere: true,
    });
  });
});
