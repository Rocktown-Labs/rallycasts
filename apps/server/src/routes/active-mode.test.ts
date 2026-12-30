import { createDb } from "@rallycaststv/db";
import {
  casterProfile,
  castingJobOffer,
  event,
  eventMatch,
  eventRegistration,
  friendship,
  venue,
} from "@rallycaststv/db/schema/domain";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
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

const postJson = (path: string, cookie: string, body: unknown) =>
  app.request(
    path,
    {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method: "POST",
    },
    env
  );

const createPark = async () => {
  const db = createDb(env.DB);
  const latitude = 10 + Math.random() * 40;
  const longitude = -120 + Math.random() * 40;
  const venueId = `venue-active-${crypto.randomUUID()}`;
  await db.insert(venue).values({
    courtCount: 4,
    id: venueId,
    latitude,
    longitude,
    name: "State Park Courts",
    venueType: "park",
  });
  return {
    at: (cookie: string) =>
      get(`/api/v1/active-mode?lat=${latitude}&lng=${longitude}`, cookie).then(
        // oxlint-disable-next-line typescript/no-explicit-any -- Tests read loose JSON.
        (response) => response.json() as Promise<Record<string, any>>
      ),
    away: { lat: latitude + 0.02, lng: longitude },
    here: { lat: latitude, lng: longitude },
    latitude,
    longitude,
    venueId,
  };
};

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
        viewer: { checkedIn: false, registered: true, state: "registered" },
      },
      league: null,
      // Strangers count toward the total but are not named.
      playersHere: [],
      playersHereCount: 1,
      venue: { id: venueId, name: "Active Mode Park" },
      // Inside the geofence means here, with nothing to tap.
      viewerHere: true,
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

  it("walks a player through check-in, score report and confirmation", async () => {
    const db = createDb(env.DB);
    const park = await createPark();
    const organizer = await signUp("Org Runner");
    const viewer = await signUp("Court Viewer");
    const rival = await signUp("Court Rival");
    const eventId = `event-active-${crypto.randomUUID()}`;
    await db.insert(event).values({
      checkInMinutes: 30,
      eventType: "tournament",
      id: eventId,
      name: "Live Open",
      organizerUserId: organizer.id,
      startsAt: new Date(Date.now() - 10 * 60_000),
      status: "published",
      venueId: park.venueId,
    });
    await db.insert(eventRegistration).values([
      { eventId, id: crypto.randomUUID(), userId: viewer.id },
      { eventId, id: crypto.randomUUID(), userId: rival.id },
    ]);
    const matchId = crypto.randomUUID();
    await db.insert(eventMatch).values({
      courtLabel: "Court 2",
      eventId,
      id: matchId,
      playerOneUserId: viewer.id,
      playerTwoUserId: rival.id,
      round: 1,
    });

    // Away from the park, check-in is open but waits for the player.
    const fromHome = await get(
      `/api/v1/active-mode?lat=${park.away.lat}&lng=${park.away.lng}`,
      viewer.cookie
    );
    await expect(fromHome.json()).resolves.toMatchObject({ venue: null });
    const [waiting] = await db
      .select({ status: eventRegistration.status })
      .from(eventRegistration)
      .where(eq(eventRegistration.userId, viewer.id));
    expect(waiting?.status).toBe("registered");

    // Arriving inside the geofence checks them in.
    const before = await park.at(viewer.cookie);
    expect(before.event).toMatchObject({
      courts: [{ courtLabel: "Court 2", mine: true, sideTwo: "Court Rival" }],
      nextMatch: { courtLabel: "Court 2", viewerSide: "one" },
      phase: "live",
      schedule: [{ id: matchId, opponentLabel: "Court Rival" }],
      viewer: { checkedIn: true, state: "match_ready" },
    });

    const tooFar = await postJson(
      `/api/v1/active-mode/events/${eventId}/check-in`,
      viewer.cookie,
      park.away
    );
    expect(tooFar.status).toBe(403);
    const checkIn = await postJson(
      `/api/v1/active-mode/events/${eventId}/check-in`,
      viewer.cookie,
      park.here
    );
    expect(checkIn.status).toBe(200);
    const again = await postJson(
      `/api/v1/active-mode/events/${eventId}/check-in`,
      viewer.cookie,
      park.here
    );
    expect(again.status).toBe(200);
    const spectator = await signUp("Just Watching");
    const notRegistered = await postJson(
      `/api/v1/active-mode/events/${eventId}/check-in`,
      spectator.cookie,
      park.here
    );
    expect(notRegistered.status).toBe(404);
    const seen1 = await park.at(spectator.cookie);
    expect(seen1.event.viewer.state).toBe("spectating");

    const seen2 = await park.at(viewer.cookie);
    expect(seen2.event.viewer).toMatchObject({
      checkedIn: true,
      state: "match_ready",
    });

    const score = {
      playerOneScore: 11,
      playerTwoScore: 7,
      winnerUserId: viewer.id,
    };
    const sent = await postJson(
      `/api/v1/events/${eventId}/matches/${matchId}/scores`,
      viewer.cookie,
      score
    );
    expect(sent.status).toBe(200);
    const seen3 = await park.at(viewer.cookie);
    expect(seen3.event).toMatchObject({
      nextMatch: { pendingScore: { byViewer: true, playerOneScore: 11 } },
      viewer: { state: "score_sent" },
    });
    const seen4 = await park.at(rival.cookie);
    expect(seen4.event).toMatchObject({
      nextMatch: {
        pendingScore: { byViewer: false, playerTwoScore: 7 },
        viewerSide: "two",
      },
      viewer: { state: "confirm_score" },
    });

    const confirmed = await postJson(
      `/api/v1/events/${eventId}/matches/${matchId}/scores`,
      rival.cookie,
      score
    );
    expect(confirmed.status).toBe(200);
    const after = await park.at(viewer.cookie);
    expect(after.event).toMatchObject({
      lastResult: {
        opponentLabel: "Court Rival",
        score: { playerOne: 11, playerTwo: 7 },
        won: true,
      },
      viewer: { record: { losses: 0, wins: 1 } },
    });
    const seen5 = await park.at(rival.cookie);
    expect(seen5.event.lastResult).toMatchObject({
      won: false,
    });
  });

  it("names friends and players looking for a game, and only counts strangers", async () => {
    const db = createDb(env.DB);
    const park = await createPark();
    const viewer = await signUp("Privacy Viewer");
    const friend = await signUp("Old Friend");
    const stranger = await signUp("Quiet Stranger");
    await db.insert(friendship).values([
      { requesterUserId: friend.id, userId: viewer.id },
      { requesterUserId: viewer.id, userId: friend.id },
    ]);
    for (const player of [viewer, friend, stranger]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- check-ins in order
      await post(`/api/v1/venues/${park.venueId}/check-in`, player.cookie);
    }

    const first = await park.at(viewer.cookie);
    expect(first.playersHereCount).toBe(2);
    expect(first.playersHere).toMatchObject([
      { friend: true, id: friend.id, lookingFor: null },
    ]);

    const away = await postJson(
      "/api/v1/active-mode/looking",
      stranger.cookie,
      {
        ...park.away,
        on: true,
        venueId: park.venueId,
      }
    );
    expect(away.status).toBe(403);
    const looking = await postJson(
      "/api/v1/active-mode/looking",
      stranger.cookie,
      { ...park.here, matchMode: "singles", on: true, venueId: park.venueId }
    );
    expect(looking.status).toBe(200);
    const shown = await park.at(viewer.cookie);
    expect(shown.playersHere).toHaveLength(2);
    expect(
      shown.playersHere.find((row: { id: string }) => row.id === stranger.id)
    ).toMatchObject({ friend: false, lookingFor: "singles" });
    const seen6 = await park.at(stranger.cookie);
    expect(seen6.viewerLookingUntil).toEqual(expect.any(String));

    await postJson("/api/v1/active-mode/looking", stranger.cookie, {
      ...park.here,
      on: false,
      venueId: park.venueId,
    });
    const hidden = await park.at(viewer.cookie);
    expect(hidden.playersHere).toHaveLength(1);
    expect(hidden.playersHereCount).toBe(2);
  });

  it("shows a looking player at the park they are at, after a visit elsewhere", async () => {
    const earlier = await createPark();
    const park = await createPark();
    const viewer = await signUp("Park Hopper");
    const local = await signUp("Local Player");
    await post(`/api/v1/venues/${earlier.venueId}/check-in`, viewer.cookie);
    await post(`/api/v1/venues/${park.venueId}/check-in`, local.cookie);

    const looking = await postJson(
      "/api/v1/active-mode/looking",
      viewer.cookie,
      { ...park.here, matchMode: "doubles", on: true, venueId: park.venueId }
    );
    expect(looking.status).toBe(200);
    const mine = await park.at(viewer.cookie);
    expect(mine).toMatchObject({ viewerHere: true });
    expect(mine.viewerLookingUntil).toEqual(expect.any(String));
    const theirs = await park.at(local.cookie);
    expect(
      theirs.playersHere.find((row: { id: string }) => row.id === viewer.id)
    ).toMatchObject({ lookingFor: "doubles" });
  });

  it("counts players who walk in and drops them when they walk out", async () => {
    const park = await createPark();
    const viewer = await signUp("Walk In");
    const other = await signUp("Walk Around");
    const at = (cookie: string, lat: number, extra = "") =>
      get(
        `/api/v1/active-mode?lat=${lat}&lng=${park.longitude}${extra}`,
        cookie
      ).then(
        // oxlint-disable-next-line typescript/no-explicit-any -- Tests read loose JSON.
        (response) => response.json() as Promise<Record<string, any>>
      );

    await park.at(other.cookie);
    const arrived = await park.at(viewer.cookie);
    expect(arrived).toMatchObject({ playersHereCount: 1, viewerHere: true });
    // Strangers are counted, never named.
    expect(arrived.playersHere).toEqual([]);
    // The visit feeds the busy-hours heat map.
    expect(Math.max(...arrived.place.busyByHour)).toBe(100);

    // Drifting just past the edge does not drop them.
    const edge = await at(other.cookie, park.latitude + 0.0024);
    expect(edge).toMatchObject({
      venue: { id: park.venueId },
      viewerHere: true,
    });

    const left = await at(other.cookie, park.latitude + 0.02);
    expect(left.venue).toBeNull();
    const afterLeaving = await park.at(viewer.cookie);
    expect(afterLeaving.playersHereCount).toBe(0);

    // Coming back counts them again; hiding for today takes them off.
    await park.at(other.cookie);
    const before = await park.at(viewer.cookie);
    expect(before.playersHereCount).toBe(1);
    const ghost = await at(other.cookie, park.latitude, "&ghost=1");
    expect(ghost).toMatchObject({ viewerHere: false });
    const hiddenView = await park.at(viewer.cookie);
    expect(hiddenView.playersHereCount).toBe(0);
  });

  it("lists what is coming up at the park", async () => {
    const db = createDb(env.DB);
    const park = await createPark();
    const viewer = await signUp("Planner");
    const eventId = `event-active-${crypto.randomUUID()}`;
    await db.insert(event).values({
      eventType: "clinic",
      id: eventId,
      name: "Saturday Clinic",
      organizerUserId: viewer.id,
      startsAt: new Date(Date.now() + 5 * 24 * 3_600_000),
      status: "published",
      venueId: park.venueId,
    });
    await post(`/api/v1/venues/${park.venueId}/check-in`, viewer.cookie);
    const body = await park.at(viewer.cookie);
    expect(body.event).toBeNull();
    expect(body.place.upcoming).toMatchObject([
      { id: eventId, name: "Saturday Clinic" },
    ]);
    expect(body.place.leagues).toEqual([]);
    expect(body.place.busyByHour).toHaveLength(24);
    expect(Math.max(...body.place.busyByHour)).toBe(100);
  });

  it("requests a caster in one call and does not double book", async () => {
    const db = createDb(env.DB);
    const park = await createPark();
    const viewer = await signUp("Wants Video");
    const caster = await signUp("Nearby Caster");
    await db.insert(casterProfile).values({
      baseLatitude: park.latitude + 0.05,
      baseLongitude: park.longitude,
      hourlyRateCents: 4000,
      serviceRadiusMiles: 20,
      status: "active",
      userId: caster.id,
    });

    const quote = await park.at(viewer.cookie);
    expect(quote).toMatchObject({
      caster: null,
      casterQuote: { hourlyRateCents: 2500, nearbyCount: 1 },
    });

    const request = {
      ...park.here,
      hours: 2,
      package: "hourly",
      venueId: park.venueId,
    };
    const created = await postJson(
      "/api/v1/active-mode/caster-requests",
      viewer.cookie,
      request
    );
    expect(created.status).toBe(201);
    const { job } = (await created.json()) as {
      job: { id: string; priceCents: number; requestedHours: number };
    };
    // The built-in rate wins over the caster's own profile rate.
    expect(job).toMatchObject({ priceCents: 5000, requestedHours: 2 });
    const offers = await db
      .select()
      .from(castingJobOffer)
      .where(eq(castingJobOffer.jobId, job.id));
    expect(offers).toMatchObject([{ casterUserId: caster.id }]);

    const repeat = await postJson(
      "/api/v1/active-mode/caster-requests",
      viewer.cookie,
      request
    );
    expect(repeat.status).toBe(200);
    await expect(repeat.json()).resolves.toMatchObject({ job: { id: job.id } });
    const block = await postJson(
      "/api/v1/active-mode/caster-requests",
      viewer.cookie,
      { ...request, package: "tournament" }
    );
    // Still the same open job: one request per park at a time.
    expect(block.status).toBe(200);
    // A tournament block works anywhere now: two blocks, court typed in,
    // live stream, with a tip the caster keeps in full.
    const walkUp = await signUp("No Event Here");
    const noEvent = await postJson(
      "/api/v1/active-mode/caster-requests",
      walkUp.cookie,
      {
        ...request,
        courtLabel: "3",
        hours: 8,
        mode: "live",
        package: "tournament",
        tipCents: 3200,
      }
    );
    expect(noEvent.status).toBe(201);
    const { job: blockJob } = (await noEvent.json()) as {
      job: Record<string, unknown>;
    };
    expect(blockJob).toMatchObject({
      courtLabel: "3",
      mode: "live",
      priceCents: 19_200,
      requestedHours: 8,
      tipCents: 3200,
    });
    expect(blockJob.code).toMatch(/^RC-/u);
    expect(blockJob.meetupCode).toMatch(/^\d{4}$/u);
    const seen7 = await park.at(viewer.cookie);
    expect(seen7.caster).toMatchObject({
      id: job.id,
      status: "requested",
    });
  });
});
