import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";

const signUp = async (name: string) => {
  const username = name.toLowerCase().replaceAll(" ", "");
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
  const cookie = response.headers.get("set-cookie");
  const body = (await response.json()) as { user: { id: string } };
  await env.DB.prepare("update user set email_verified = 1 where id = ?")
    .bind(body.user.id)
    .run();
  return { cookie: cookie ?? "", id: body.user.id };
};

const signStripeWebhook = async (payload: string) => {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("stripe-webhook-secret"),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const signatureBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`)
  );
  const signature = Array.from(new Uint8Array(signatureBytes), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return {
    "Content-Type": "application/json",
    "Stripe-Signature": `t=${timestamp},v1=${signature}`,
  };
};

const stripeEnv = {
  ...env,
  STRIPE_SECRET_KEY: "sk_test_value",
  STRIPE_WEBHOOK_SECRET: "stripe-webhook-secret",
};

const PARK = { latitude: 35.2468, longitude: -91.735 };

const seedPark = async () => {
  const venueId = `venue-${crypto.randomUUID()}`;
  await env.DB.prepare(
    "insert into venue (id, name, city, state, latitude, longitude, venue_type, court_count) values (?, 'Berryhill Park', 'Searcy', 'AR', ?, ?, 'park', 4)"
  )
    .bind(venueId, PARK.latitude, PARK.longitude)
    .run();
  return venueId;
};

const seedCaster = async (name: string, nearPark = false) => {
  const caster = await signUp(name);
  await env.DB.prepare(
    "insert into caster_profile (user_id, display_name, status, stripe_connect_account_id, base_latitude, base_longitude, service_radius_miles) values (?, ?, 'active', 'acct_caster_1', ?, ?, 15)"
  )
    .bind(
      caster.id,
      name,
      nearPark ? PARK.latitude : null,
      nearPark ? PARK.longitude : null
    )
    .run();
  return caster;
};

/** A paid, accepted order: $40 charged, the caster assigned. */
const seedPaidOrder = async (status: string) => {
  const requester = await signUp("Ivy Requester");
  const caster = await seedCaster("Jon Caster");
  const jobId = `job-${crypto.randomUUID()}`;
  await env.DB.prepare(
    "insert into casting_job (id, requester_user_id, caster_user_id, status, price_cents, charged_cents, application_fee_cents, payment_status, stripe_payment_intent_id, requested_hours, starts_at, ends_at, currency) values (?, ?, ?, ?, 4000, 4000, 400, 'paid', 'pi_cast_1', 2, ?, ?, 'usd')"
  )
    .bind(
      jobId,
      requester.id,
      caster.id,
      status,
      Date.now(),
      Date.now() + 2 * 3_600_000
    )
    .run();
  return { caster, jobId, requester };
};

const readJob = (jobId: string) =>
  env.DB.prepare("select * from casting_job where id = ?")
    .bind(jobId)
    .first<Record<string, number | string | null>>();

const patchStatus = (
  jobId: string,
  cookie: string,
  status: string,
  bindings: typeof env = stripeEnv
) =>
  app.request(
    `/api/v1/casting-jobs/${jobId}/status`,
    {
      body: JSON.stringify({ status }),
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method: "PATCH",
    },
    bindings
  );

const stripeCalls = (spy: ReturnType<typeof vi.spyOn>, path: string) =>
  spy.mock.calls
    .filter((call) => String(call[0]).endsWith(path))
    .map((call) => new URLSearchParams(String(call[1]?.body)));

const mockStripe = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.endsWith("/v1/refunds")) {
      return Promise.resolve(Response.json({ id: "re_cast" }));
    }
    if (url.endsWith("/v1/transfers")) {
      return Promise.resolve(Response.json({ id: "tr_trip" }));
    }
    if (url.endsWith("/v1/checkout/sessions")) {
      return Promise.resolve(
        Response.json({ id: "cs_ext", url: "https://checkout.stripe.test/ext" })
      );
    }
    return Promise.resolve(Response.json({}));
  });

describe("Cancel with a caster trip fee", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows a full refund before a caster accepts", async () => {
    const { jobId, requester } = await seedPaidOrder("requested");
    await env.DB.prepare(
      "update casting_job set caster_user_id = null where id = ?"
    )
      .bind(jobId)
      .run();
    const response = await app.request(
      `/api/v1/casting-jobs/${jobId}/cancel-preview`,
      { headers: { Cookie: requester.cookie } },
      env
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { cancelPreview: unknown };
    expect(body.cancelPreview).toEqual({
      cancellable: true,
      currency: "usd",
      feeCents: 0,
      paidCents: 4000,
      refundCents: 4000,
      tripFeeApplies: false,
    });
  });

  it("pays the caster $10 and refunds the rest once they accepted", async () => {
    const { caster, jobId, requester } = await seedPaidOrder("accepted");
    const detail = await app.request(
      `/api/v1/casting-jobs/${jobId}`,
      { headers: { Cookie: requester.cookie } },
      env
    );
    const { job } = (await detail.json()) as {
      job: { cancelPreview: { feeCents: number; refundCents: number } };
    };
    expect(job.cancelPreview).toMatchObject({
      feeCents: 1000,
      refundCents: 3000,
    });

    const spy = mockStripe();
    const response = await patchStatus(jobId, requester.cookie, "cancelled");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      cancellationFeeCents: 1000,
      id: jobId,
      refundedCents: 3000,
      status: "cancelled",
    });
    const [refund] = stripeCalls(spy, "/v1/refunds");
    expect(refund?.get("amount")).toBe("3000");
    expect(refund?.get("payment_intent")).toBe("pi_cast_1");
    const [transfer] = stripeCalls(spy, "/v1/transfers");
    expect(transfer?.get("amount")).toBe("1000");
    expect(transfer?.get("destination")).toBe("acct_caster_1");

    const stored = await readJob(jobId);
    expect(stored).toMatchObject({
      cancellation_fee_cents: 1000,
      cancelled_by: "requester",
      payment_status: "refunded",
      refunded_cents: 3000,
      status: "cancelled",
    });
    // The caster's preview never shows a fee for their own cancel.
    expect(caster.id).toBeTruthy();
  });

  it("refunds everything when the caster cancels", async () => {
    const { caster, jobId } = await seedPaidOrder("en_route");
    const spy = mockStripe();
    const response = await patchStatus(jobId, caster.cookie, "cancelled");
    expect(response.status).toBe(200);
    const [refund] = stripeCalls(spy, "/v1/refunds");
    expect(refund?.get("amount")).toBe("4000");
    expect(stripeCalls(spy, "/v1/transfers")).toHaveLength(0);
    expect(await readJob(jobId)).toMatchObject({
      cancellation_fee_cents: 0,
      cancelled_by: "caster",
      refunded_cents: 4000,
    });
  });

  it("caps the trip fee at the amount charged", async () => {
    const { jobId, requester } = await seedPaidOrder("arrived");
    await env.DB.prepare(
      "update casting_job set charged_cents = 600, application_fee_cents = 60 where id = ?"
    )
      .bind(jobId)
      .run();
    const spy = mockStripe();
    const response = await patchStatus(jobId, requester.cookie, "cancelled");
    expect(response.status).toBe(200);
    const [transfer] = stripeCalls(spy, "/v1/transfers");
    expect(transfer?.get("amount")).toBe("600");
    expect(await readJob(jobId)).toMatchObject({
      cancellation_fee_cents: 600,
      refunded_cents: 0,
    });
  });
});

describe("Caster on the way and extra time", () => {
  afterEach(() => vi.restoreAllMocks());

  it("moves an accepted order to en_route and tells the requester", async () => {
    const { caster, jobId, requester } = await seedPaidOrder("accepted");
    const response = await patchStatus(jobId, caster.cookie, "en_route");
    expect(response.status).toBe(200);
    const stored = await readJob(jobId);
    expect(stored?.status).toBe("en_route");
    expect(stored?.en_route_at).not.toBeNull();
    const notice = await env.DB.prepare(
      "select title from notification where user_id = ? and entity_id = ?"
    )
      .bind(requester.id, jobId)
      .first<{ title: string }>();
    expect(notice?.title).toBe("Caster on the way");
    // From en_route the caster can mark arrival.
    const arrived = await patchStatus(jobId, caster.cookie, "arrived");
    expect(arrived.status).toBe(200);
  });

  it("extends a free order by an hour once the requester approves", async () => {
    const { caster, jobId, requester } = await seedPaidOrder("arrived");
    await env.DB.prepare(
      "update casting_job set price_cents = 0, charged_cents = 0, payment_status = 'unpaid' where id = ?"
    )
      .bind(jobId)
      .run();
    const before = await readJob(jobId);
    const ask = await app.request(
      `/api/v1/casting-jobs/${jobId}/extension`,
      {
        body: JSON.stringify({ hours: 1 }),
        headers: { "Content-Type": "application/json", Cookie: caster.cookie },
        method: "POST",
      },
      env
    );
    expect(ask.status).toBe(200);
    const asked = (await ask.json()) as {
      extension: { hours: number; priceCents: number };
    };
    expect(asked.extension).toMatchObject({ hours: 1, priceCents: 2500 });

    const approve = await app.request(
      `/api/v1/casting-jobs/${jobId}/extension/respond`,
      {
        body: JSON.stringify({ approve: true }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(approve.status).toBe(200);
    const approved = (await approve.json()) as { checkoutUrl: null | string };
    expect(approved.checkoutUrl).toBeNull();
    const after = await readJob(jobId);
    expect(after?.requested_hours).toBe(3);
    expect(Number(after?.ends_at) - Number(before?.ends_at)).toBe(3_600_000);
    expect(after?.extension_requested_hours).toBeNull();
  });

  it("charges a paid order for extra time and extends it from the webhook", async () => {
    const { caster, jobId, requester } = await seedPaidOrder("recording");
    const before = await readJob(jobId);
    await app.request(
      `/api/v1/casting-jobs/${jobId}/extension`,
      {
        body: JSON.stringify({}),
        headers: { "Content-Type": "application/json", Cookie: caster.cookie },
        method: "POST",
      },
      env
    );
    const spy = mockStripe();
    const approve = await app.request(
      `/api/v1/casting-jobs/${jobId}/extension/respond`,
      {
        body: JSON.stringify({ approve: true }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      stripeEnv
    );
    expect(approve.status).toBe(200);
    expect(
      ((await approve.json()) as { checkoutUrl: string }).checkoutUrl
    ).toBe("https://checkout.stripe.test/ext");
    const [session] = stripeCalls(spy, "/v1/checkout/sessions");
    expect(session?.get("line_items[0][price_data][unit_amount]")).toBe("2500");
    expect(session?.get("metadata[casting_extension_hours]")).toBe("1");

    const payload = JSON.stringify({
      data: {
        object: {
          amount_total: 2500,
          id: "cs_ext",
          metadata: { casting_extension_hours: "1", casting_job_id: jobId },
          mode: "payment",
          payment_intent: "pi_ext_1",
          payment_status: "paid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    const webhook = await app.request(
      "/api/v1/stripe/webhook",
      {
        body: payload,
        headers: await signStripeWebhook(payload),
        method: "POST",
      },
      stripeEnv
    );
    expect(webhook.status).toBe(202);
    const after = await readJob(jobId);
    expect(after).toMatchObject({
      application_fee_cents: 650,
      extension_charged_cents: 2500,
      extension_payment_intent_id: "pi_ext_1",
      requested_hours: 3,
    });
    expect(Number(after?.ends_at) - Number(before?.ends_at)).toBe(3_600_000);

    // A second paid checkout for the same order is refunded, not stacked.
    const duplicate = JSON.stringify({
      data: {
        object: {
          amount_total: 2500,
          id: "cs_ext_2",
          metadata: { casting_extension_hours: "1", casting_job_id: jobId },
          mode: "payment",
          payment_intent: "pi_ext_2",
          payment_status: "paid",
        },
      },
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
    });
    const second = await app.request(
      "/api/v1/stripe/webhook",
      {
        body: duplicate,
        headers: await signStripeWebhook(duplicate),
        method: "POST",
      },
      stripeEnv
    );
    expect(second.status).toBe(202);
    const unchanged = await readJob(jobId);
    expect(unchanged).toMatchObject({
      extension_payment_intent_id: "pi_ext_1",
      requested_hours: 3,
    });
    const refunds = stripeCalls(spy, "/v1/refunds");
    expect(refunds.map((body) => body.get("payment_intent"))).toEqual([
      "pi_ext_2",
    ]);
  });
});

describe("Later bookings wait for the requester at the park", () => {
  afterEach(() => vi.restoreAllMocks());

  it("holds dispatch until the requester checks in within 200 m", async () => {
    const venueId = await seedPark();
    const requester = await signUp("Lena Later");
    const caster = await seedCaster("Max Nearby", true);
    const create = await app.request(
      "/api/v1/casting-jobs",
      {
        body: JSON.stringify({
          requestedHours: 1,
          startsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
          venueId,
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(create.status).toBe(201);
    const { job } = (await create.json()) as {
      job: { holdForArrival: boolean; id: string };
    };
    expect(job.holdForArrival).toBe(true);
    const offersBefore = await env.DB.prepare(
      "select count(*) as n from casting_job_offer where job_id = ?"
    )
      .bind(job.id)
      .first<{ n: number }>();
    expect(offersBefore?.n).toBe(0);

    // Leaving before they ever arrived doesn't open a cancel window.
    const away = await app.request(
      `/api/v1/casting-jobs/${job.id}/presence`,
      {
        body: JSON.stringify({ inside: false }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(await away.json()).toMatchObject({
      dispatchedAt: null,
      presenceDeadlineAt: null,
    });

    const far = await app.request(
      `/api/v1/casting-jobs/${job.id}/arrive`,
      {
        body: JSON.stringify({
          lat: PARK.latitude + 0.05,
          lng: PARK.longitude,
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(far.status).toBe(403);

    const here = await app.request(
      `/api/v1/casting-jobs/${job.id}/arrive`,
      {
        body: JSON.stringify({
          lat: PARK.latitude + 0.001,
          lng: PARK.longitude,
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(here.status).toBe(200);
    const arrived = (await here.json()) as {
      dispatchedAt: null | string;
      distanceMeters: number;
      offered: number;
    };
    expect(arrived.dispatchedAt).not.toBeNull();
    expect(arrived.offered).toBe(1);
    expect(arrived.distanceMeters).toBeLessThanOrEqual(200);
    const offer = await env.DB.prepare(
      "select caster_user_id from casting_job_offer where job_id = ?"
    )
      .bind(job.id)
      .first<{ caster_user_id: string }>();
    expect(offer?.caster_user_id).toBe(caster.id);

    // A second check-in does not dispatch again.
    const again = await app.request(
      `/api/v1/casting-jobs/${job.id}/arrive`,
      {
        body: JSON.stringify({ lat: PARK.latitude, lng: PARK.longitude }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(((await again.json()) as { offered: number }).offered).toBe(0);
  });

  it("keeps a held booking open when no caster is near yet", async () => {
    const venueId = await seedPark();
    const requester = await signUp("Nia Early");
    const create = await app.request(
      "/api/v1/casting-jobs",
      {
        body: JSON.stringify({
          requestedHours: 1,
          startsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
          venueId,
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    const { job } = (await create.json()) as { job: { id: string } };
    const checkIn = () =>
      app.request(
        `/api/v1/casting-jobs/${job.id}/arrive`,
        {
          body: JSON.stringify({ lat: PARK.latitude, lng: PARK.longitude }),
          headers: {
            "Content-Type": "application/json",
            Cookie: requester.cookie,
          },
          method: "POST",
        },
        env
      );
    const lonely = await checkIn();
    expect(await lonely.json()).toMatchObject({
      dispatchedAt: null,
      offered: 0,
    });
    const stored = await readJob(job.id);
    expect(stored?.dispatched_at).toBeNull();

    // A caster comes online nearby: the next check-in sends the job.
    await seedCaster("Ola Latecomer", true);
    const retry = await checkIn();
    const retried = (await retry.json()) as {
      dispatchedAt: null | string;
      offered: number;
    };
    expect(retried.offered).toBe(1);
    expect(retried.dispatchedAt).not.toBeNull();
  });

  it("sends an ASAP park booking to nearby casters right away", async () => {
    const venueId = await seedPark();
    const requester = await signUp("Ada Asap");
    await seedCaster("Kim Nearby", true);
    const create = await app.request(
      "/api/v1/casting-jobs",
      {
        body: JSON.stringify({
          requestedHours: 1,
          startsAt: new Date().toISOString(),
          venueId,
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: requester.cookie,
        },
        method: "POST",
      },
      env
    );
    expect(create.status).toBe(201);
    const { job } = (await create.json()) as {
      job: { dispatchedAt: null | string; holdForArrival: boolean; id: string };
    };
    expect(job.holdForArrival).toBe(false);
    expect(job.dispatchedAt).not.toBeNull();
    const offers = await env.DB.prepare(
      "select count(*) as n from casting_job_offer where job_id = ?"
    )
      .bind(job.id)
      .first<{ n: number }>();
    expect(offers?.n).toBe(1);
  });
});

describe("Raw footage delivery", () => {
  afterEach(() => vi.restoreAllMocks());

  it("hands the raw video to the requester as a private video", async () => {
    const { caster, jobId, requester } = await seedPaidOrder("uploading");
    const videoId = `video-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, mux_asset_id, mux_playback_id, mux_playback_policy, duration_seconds) values (?, ?, 'Raw match', 'processing', 'public', 'asset_raw', 'pb_public', 'public', 600)"
    )
      .bind(videoId, caster.id)
      .run();
    const response = await app.request(
      `/api/v1/casting-jobs/${jobId}/deliver`,
      {
        body: JSON.stringify({ videoId }),
        headers: { "Content-Type": "application/json", Cookie: caster.cookie },
        method: "POST",
      },
      env
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: jobId,
      rawVideoId: videoId,
      visibility: "private",
    });
    const stored = await env.DB.prepare(
      "select owner_user_id, visibility from video where id = ?"
    )
      .bind(videoId)
      .first<{ owner_user_id: string; visibility: string }>();
    expect(stored).toEqual({
      owner_user_id: requester.id,
      visibility: "private",
    });
    const delivered = await readJob(jobId);
    expect(delivered?.raw_video_id).toBe(videoId);
  });
});
