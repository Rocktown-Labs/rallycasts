import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../index";

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

const mockGooglePlaceDetails = () => {
  mockFetch.mockResolvedValueOnce({
    json: () => ({
      displayName: {
        text: "Club Court",
      },
      formattedAddress: "456 Club Court, Austin, TX 78701",
      id: "organization_event_place",
      location: {
        latitude: 30.2672,
        longitude: -97.7431,
      },
      types: ["sports_complex"],
    }),
    ok: true,
  });
};

const signUp = async (name: string) => {
  const username = `org${crypto.randomUUID().slice(0, 8)}`;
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
  return {
    cookie: response.headers.get("set-cookie") ?? "",
    id: body.user.id,
    username,
  };
};

const jsonRequest = (
  path: string,
  cookie: string,
  body: Record<string, unknown>,
  method = "POST"
) =>
  app.request(
    path,
    {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method,
    },
    env
  );

describe("organizations API", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("keeps player identity separate while owners manage an organization", async () => {
    const owner = await signUp("Organization Owner");
    const editor = await signUp("Organization Editor");
    const slug = `test-club-${crypto.randomUUID().slice(0, 6)}`;
    const createResponse = await jsonRequest(
      "/api/v1/organizations",
      owner.cookie,
      {
        bio: "A competitive community club.",
        city: "Austin",
        name: "Test Pickleball Club",
        slug,
        state: "TX",
      }
    );
    expect(createResponse.status).toBe(201);

    const addResponse = await jsonRequest(
      `/api/v1/organizations/${slug}/members`,
      owner.cookie,
      { role: "editor", username: editor.username }
    );
    expect(addResponse.status).toBe(200);

    const publicResponse = await app.request(
      `/api/v1/organizations/${slug}`,
      {},
      env
    );
    expect(publicResponse.status).toBe(200);
    await expect(publicResponse.json()).resolves.toMatchObject({
      members: expect.arrayContaining([
        expect.objectContaining({ role: "owner" }),
        expect.objectContaining({ role: "editor" }),
      ]),
      organization: { name: "Test Pickleball Club", slug },
    });
  });

  it("includes organization events for managers but not editors", async () => {
    const owner = await signUp("Tournament Owner");
    const editor = await signUp("Tournament Editor");
    const slug = `event-club-${crypto.randomUUID().slice(0, 6)}`;
    await jsonRequest(
      "/api/v1/profile/me",
      owner.cookie,
      { isOrganizer: true },
      "PATCH"
    );
    const createOrganizationResponse = await jsonRequest(
      "/api/v1/organizations",
      owner.cookie,
      {
        city: "Austin",
        name: "Event Host Club",
        slug,
        state: "TX",
      }
    );
    const organizationBody = (await createOrganizationResponse.json()) as {
      organization: { id: string };
    };
    await jsonRequest(`/api/v1/organizations/${slug}/members`, owner.cookie, {
      role: "editor",
      username: editor.username,
    });

    mockGooglePlaceDetails();
    const createEventResponse = await jsonRequest(
      "/api/v1/events",
      owner.cookie,
      {
        eventType: "tournament",
        googlePlaceId: "organization_event_place",
        name: "Member Managed Open",
        organizationId: organizationBody.organization.id,
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        status: "published",
      }
    );
    expect(createEventResponse.status).toBe(201);
    const eventBody = (await createEventResponse.json()) as {
      event: { id: string };
    };

    const ownerMineResponse = await app.request(
      "/api/v1/events/mine",
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(ownerMineResponse.status).toBe(200);
    await expect(ownerMineResponse.json()).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({
          id: eventBody.event.id,
          organizationId: organizationBody.organization.id,
        }),
      ]),
    });

    // Editors post content only; org events stay out of their workspace.
    const editorMineResponse = await app.request(
      "/api/v1/events/mine",
      { headers: { Cookie: editor.cookie } },
      env
    );
    expect(editorMineResponse.status).toBe(200);
    const editorMine = (await editorMineResponse.json()) as {
      events: { id: string }[];
    };
    expect(editorMine.events.map((event) => event.id)).not.toContain(
      eventBody.event.id
    );

    const updateResponse = await jsonRequest(
      `/api/v1/events/${eventBody.event.id}`,
      editor.cookie,
      { status: "draft" },
      "PATCH"
    );
    expect(updateResponse.status).toBe(404);
  });

  it("serves the hosts API via /api/v1/hosts", async () => {
    const owner = await signUp("Host Route User");
    const slug = `host-alias-${crypto.randomUUID().slice(0, 8)}`;

    const createResponse = await jsonRequest("/api/v1/hosts", owner.cookie, {
      city: "Austin",
      name: "Host Route Organization",
      slug,
      state: "TX",
    });
    expect(createResponse.status).toBe(201);

    const listResponse = await app.request("/api/v1/hosts", {}, env);
    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({
      organizations: expect.arrayContaining([
        expect.objectContaining({ slug }),
      ]),
    });
  });

  it("supports joining, leaving, and publishing posts with social metrics", async () => {
    const owner = await signUp("Group Admin");
    const member = await signUp("Community Member");
    const slug = `social-group-${crypto.randomUUID().slice(0, 8)}`;

    const createOrg = await jsonRequest("/api/v1/hosts", owner.cookie, {
      city: "Memphis",
      name: "Memphis Pickleball Group",
      slug,
      state: "TN",
    });
    expect(createOrg.status).toBe(201);

    // Join organization
    const joinRes = await app.request(
      `/api/v1/hosts/${slug}/join`,
      { headers: { Cookie: member.cookie }, method: "POST" },
      env
    );
    expect(joinRes.status).toBe(200);
    await expect(joinRes.json()).resolves.toMatchObject({ joined: true });

    // Member posts an update with photo
    const postRes = await jsonRequest(
      `/api/v1/hosts/${slug}/posts`,
      member.cookie,
      {
        content: "Great matches at the courts today!",
        imageUrl: "https://example.com/court-action.jpg",
      }
    );
    expect(postRes.status).toBe(201);
    const postBody = (await postRes.json()) as { post: { id: string } };

    // Like post
    const likeRes = await app.request(
      `/api/v1/social/posts/${postBody.post.id}/likes`,
      { headers: { Cookie: owner.cookie }, method: "POST" },
      env
    );
    expect(likeRes.status).toBe(200);

    // Comment on post
    const commentRes = await jsonRequest(
      `/api/v1/social/posts/${postBody.post.id}/comments`,
      owner.cookie,
      { content: "Love the photo! See you next Tuesday." }
    );
    expect(commentRes.status).toBe(201);

    // Get public host group page
    const groupRes = await app.request(
      `/api/v1/hosts/${slug}`,
      { headers: { Cookie: member.cookie } },
      env
    );
    expect(groupRes.status).toBe(200);
    await expect(groupRes.json()).resolves.toMatchObject({
      isMember: true,
      posts: expect.arrayContaining([
        expect.objectContaining({
          author: expect.objectContaining({ name: "Community Member" }),
          commentCount: 1,
          id: postBody.post.id,
          likeCount: 1,
        }),
      ]),
    });

    // Leave organization
    const leaveRes = await app.request(
      `/api/v1/hosts/${slug}/leave`,
      { headers: { Cookie: member.cookie }, method: "POST" },
      env
    );
    expect(leaveRes.status).toBe(200);
    await expect(leaveRes.json()).resolves.toMatchObject({ left: true });
  });
});
