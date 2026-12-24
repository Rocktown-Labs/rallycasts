import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import app from "../index";

interface PlayerSummary {
  displayUsername: string | null;
  id: string;
  name: string;
}

interface BracketRow {
  match: {
    id: string;
    playerOneUserId: string | null;
    playerTwoUserId: string | null;
    round: number;
    status: string;
    winnerUserId: string | null;
  };
  playerOne: PlayerSummary | null;
  playerTwo: PlayerSummary | null;
}

const signUp = async (name: string) => {
  const username = `${name.toLowerCase().replaceAll(" ", "")}${crypto.randomUUID().slice(0, 8)}`;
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
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: { id: string } };
  return {
    cookie: response.headers.get("set-cookie") ?? "",
    id: body.user.id,
    username,
  };
};

const request = (
  path: string,
  cookie: string,
  method = "GET",
  body?: Record<string, unknown>
) =>
  app.request(
    path,
    {
      ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method,
    },
    env
  );

const createEvent = async (
  organizerId: string,
  bracketType: "round_robin" | "single_elimination"
) => {
  const eventId = `organizer-${crypto.randomUUID()}`;
  await env.DB.prepare(
    "insert into event (id, name, organizer_user_id, starts_at, status, event_type, bracket_type, court_labels_json) values (?, ?, ?, ?, 'published', 'tournament', ?, ?)"
  )
    .bind(
      eventId,
      `Organizer ${bracketType}`,
      organizerId,
      Date.now() + 86_400_000,
      bracketType,
      JSON.stringify(["Court 1", "Court 2"])
    )
    .run();
  return eventId;
};

/** Adds walk-ins in seed order and pins their seeds so ordering is exact. */
const addSeededWalkIns = async (
  eventId: string,
  cookie: string,
  names: string[]
) => {
  const addWalkIn = async (name: string, seed: number) => {
    const response = await request(
      `/api/v1/events/${eventId}/registrations`,
      cookie,
      "POST",
      { name }
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      player: { id: string };
      registration: { id: string };
    };
    const seedResponse = await request(
      `/api/v1/events/${eventId}/registrations/${body.registration.id}`,
      cookie,
      "PATCH",
      { seed }
    );
    expect(seedResponse.status).toBe(200);
    return body.player.id;
  };
  const ids: string[] = [];
  for (const [index, name] of names.entries()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- seeds must be assigned in order
    ids.push(await addWalkIn(name, index + 1));
  }
  return ids;
};

const getBracket = async (eventId: string, cookie: string) => {
  const response = await request(`/api/v1/events/${eventId}/bracket`, cookie);
  expect(response.status).toBe(200);
  return ((await response.json()) as { matches: BracketRow[] }).matches;
};

const names = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    index === 0 ? "Ava Top Seed" : `Walk In ${index + 1}`
  );

describe("organizer mode on D1", () => {
  it("generates a 9-player single-elimination bracket (15 matches) and keeps Seed #1's name", async () => {
    const organizer = await signUp("Bracket Host");
    const eventId = await createEvent(organizer.id, "single_elimination");
    const playerIds = await addSeededWalkIns(
      eventId,
      organizer.cookie,
      names(9)
    );

    const response = await request(
      `/api/v1/events/${eventId}/bracket/generate`,
      organizer.cookie,
      "POST",
      {}
    );
    expect(response.status).toBe(201);

    const matches = await getBracket(eventId, organizer.cookie);
    // 16-slot bracket: 8 + 4 + 2 + 1 rows, more than one D1 statement holds.
    expect(matches).toHaveLength(15);
    expect(
      matches.map(({ match }) => match.round).filter((round) => round === 1)
    ).toHaveLength(8);

    // Walk-ins have no username or displayUsername; Seed #1 must still show
    // its real name on its bye and in the round-2 slot it advanced into.
    const [firstMatch] = matches;
    expect(firstMatch?.match).toMatchObject({
      playerOneUserId: playerIds[0],
      round: 1,
      status: "completed",
      winnerUserId: playerIds[0],
    });
    expect(firstMatch?.playerOne).toMatchObject({
      displayUsername: null,
      id: playerIds[0],
      name: "Ava Top Seed",
    });
    const roundTwoWithSeedOne = matches.find(
      ({ match }) => match.round === 2 && match.playerOneUserId === playerIds[0]
    );
    expect(roundTwoWithSeedOne?.playerOne?.name).toBe("Ava Top Seed");
  });

  it("generates a 6-player round robin (15 matches) with no player twice in a round", async () => {
    const organizer = await signUp("Round Robin Host");
    const eventId = await createEvent(organizer.id, "round_robin");
    await addSeededWalkIns(eventId, organizer.cookie, names(6));

    const response = await request(
      `/api/v1/events/${eventId}/bracket/generate`,
      organizer.cookie,
      "POST",
      {}
    );
    expect(response.status).toBe(201);

    const matches = await getBracket(eventId, organizer.cookie);
    expect(matches).toHaveLength(15);
    const byRound = new Map<number, string[]>();
    for (const { match } of matches) {
      const players = byRound.get(match.round) ?? [];
      players.push(match.playerOneUserId ?? "", match.playerTwoUserId ?? "");
      byRound.set(match.round, players);
    }
    expect(byRound.size).toBe(5);
    for (const players of byRound.values()) {
      expect(new Set(players).size).toBe(players.length);
    }
  });

  it("adds walk-ins and re-checks in an existing registration through the upsert", async () => {
    const organizer = await signUp("Walk In Host");
    const player = await signUp("Existing Player");
    const eventId = await createEvent(organizer.id, "single_elimination");
    const path = `/api/v1/events/${eventId}/registrations`;

    const guest = await request(path, organizer.cookie, "POST", {
      name: "Guest Walk In",
    });
    expect(guest.status).toBe(201);
    await expect(guest.json()).resolves.toMatchObject({
      player: { name: "Guest Walk In" },
      registration: { eventId, status: "checked_in" },
    });

    const first = await request(path, organizer.cookie, "POST", {
      username: `@${player.username}`,
    });
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as {
      player: { id: string };
      registration: { checkedInAt: string | null; id: string };
    };
    expect(firstBody.player.id).toBe(player.id);
    expect(firstBody.registration.checkedInAt).toBeTruthy();

    const again = await request(path, organizer.cookie, "POST", {
      username: player.username,
    });
    expect(again.status).toBe(201);
    await expect(again.json()).resolves.toMatchObject({
      registration: {
        id: firstBody.registration.id,
        status: "checked_in",
        userId: player.id,
      },
    });
    const count = await env.DB.prepare(
      "select count(*) as total from event_registration where event_id = ?"
    )
      .bind(eventId)
      .first<{ total: number }>();
    expect(count?.total).toBe(2);

    const outsider = await signUp("Not The Host");
    const forbidden = await request(path, outsider.cookie, "POST", {
      name: "Sneaky",
    });
    expect(forbidden.status).toBe(404);
  });

  it("advances a single confirmed winner immediately and calls court for that match's players", async () => {
    const organizer = await signUp("Advance Host");
    const eventId = await createEvent(organizer.id, "single_elimination");
    const playerIds = await addSeededWalkIns(
      eventId,
      organizer.cookie,
      names(4)
    );
    const generated = await request(
      `/api/v1/events/${eventId}/bracket/generate`,
      organizer.cookie,
      "POST",
      {}
    );
    expect(generated.status).toBe(201);

    const before = await getBracket(eventId, organizer.cookie);
    const [semiOne, semiTwo, final] = before.map(({ match }) => match);
    expect(final).toMatchObject({
      playerOneUserId: null,
      playerTwoUserId: null,
      round: 2,
    });
    // Standard seeding: 1 v 4 and 2 v 3, so seeds 1 and 2 only meet in the final.
    expect(semiOne).toMatchObject({
      playerOneUserId: playerIds[0],
      playerTwoUserId: playerIds[3],
    });

    const callCourt = await request(
      `/api/v1/events/${eventId}/test-notification`,
      organizer.cookie,
      "POST",
      { matchId: semiOne?.id }
    );
    expect(callCourt.status).toBe(200);
    const notified = await env.DB.prepare(
      "select user_id from notification where entity_id = ? order by user_id"
    )
      .bind(eventId)
      .all<{ user_id: string }>();
    expect(notified.results.map((row) => row.user_id).toSorted()).toEqual(
      [playerIds[0], playerIds[3]].toSorted()
    );

    const score = await request(
      `/api/v1/events/${eventId}/matches/${semiOne?.id}/scores`,
      organizer.cookie,
      "POST",
      {
        playerOneScore: 11,
        playerTwoScore: 6,
        winnerUserId: playerIds[0],
      }
    );
    expect(score.status).toBe(200);
    await expect(score.json()).resolves.toMatchObject({ status: "confirmed" });

    const after = await getBracket(eventId, organizer.cookie);
    const finalAfter = after.find(({ match }) => match.id === final?.id);
    const semiTwoAfter = after.find(({ match }) => match.id === semiTwo?.id);
    // The other semifinal is still open, yet the winner is already placed.
    expect(semiTwoAfter?.match.status).toBe("scheduled");
    expect(finalAfter?.match.playerOneUserId).toBe(playerIds[0]);
    expect(finalAfter?.match.playerTwoUserId).toBeNull();
    expect(finalAfter?.playerOne?.name).toBe("Ava Top Seed");

    // A confirmed match is closed: a second score must not overwrite it.
    const rescore = await request(
      `/api/v1/events/${eventId}/matches/${semiOne?.id}/scores`,
      organizer.cookie,
      "POST",
      {
        playerOneScore: 0,
        playerTwoScore: 11,
        winnerUserId: playerIds[3],
      }
    );
    expect(rescore.status).toBe(409);
    const unchanged = await getBracket(eventId, organizer.cookie);
    expect(
      unchanged.find(({ match }) => match.id === semiOne?.id)?.match
        .winnerUserId
    ).toBe(playerIds[0]);
  });

  it("keeps the existing bracket when a forced regeneration lacks players", async () => {
    const organizer = await signUp("Regen Host");
    const eventId = await createEvent(organizer.id, "single_elimination");
    await addSeededWalkIns(eventId, organizer.cookie, names(2));
    const path = `/api/v1/events/${eventId}/bracket/generate`;
    const generated = await request(path, organizer.cookie, "POST", {});
    expect(generated.status).toBe(201);

    const registrations = await env.DB.prepare(
      "select id from event_registration where event_id = ?"
    )
      .bind(eventId)
      .all<{ id: string }>();
    const cancelled = await request(
      `/api/v1/events/${eventId}/registrations/${registrations.results[0]?.id}`,
      organizer.cookie,
      "PATCH",
      { status: "cancelled" }
    );
    expect(cancelled.status).toBe(200);

    const forced = await request(path, organizer.cookie, "POST", {
      force: true,
    });
    expect(forced.status).toBe(400);
    expect(await getBracket(eventId, organizer.cookie)).toHaveLength(1);
  });

  it("clears stale payment state when a cancelled paid player walks back in", async () => {
    const organizer = await signUp("Revive Host");
    const player = await signUp("Refunded Player");
    const eventId = await createEvent(organizer.id, "single_elimination");
    await env.DB.prepare(
      "insert into event_registration (id, event_id, user_id, status, payment_status, paid_amount_cents) values (?, ?, ?, 'cancelled', 'refunded', 2500)"
    )
      .bind(`refunded-${crypto.randomUUID()}`, eventId, player.id)
      .run();

    const path = `/api/v1/events/${eventId}/registrations`;
    const revived = await request(path, organizer.cookie, "POST", {
      username: player.username,
    });
    expect(revived.status).toBe(201);
    await expect(revived.json()).resolves.toMatchObject({
      registration: {
        paidAmountCents: 0,
        paymentStatus: "not_required",
        status: "checked_in",
      },
    });

    await env.DB.prepare("update event set status = 'completed' where id = ?")
      .bind(eventId)
      .run();
    const closed = await request(path, organizer.cookie, "POST", {
      name: "Too Late",
    });
    expect(closed.status).toBe(409);
  });

  it("refuses a plain leave for a paid registration and asks for a refund", async () => {
    const organizer = await signUp("Paid Host");
    const player = await signUp("Paid Player");
    const eventId = await createEvent(organizer.id, "single_elimination");
    await env.DB.prepare(
      "insert into event_registration (id, event_id, user_id, status, payment_status, paid_amount_cents) values (?, ?, ?, 'registered', 'paid', 2500)"
    )
      .bind(`paid-${crypto.randomUUID()}`, eventId, player.id)
      .run();

    const response = await request(
      `/api/v1/events/${eventId}/join`,
      player.cookie,
      "DELETE"
    );
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      refundRequired: true,
    });
    const registration = await env.DB.prepare(
      "select status from event_registration where event_id = ? and user_id = ?"
    )
      .bind(eventId, player.id)
      .first<{ status: string }>();
    expect(registration).toEqual({ status: "registered" });
  });
});
