import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CLOUDFLARE_EMAIL_FROM,
  EMAIL_FROM,
  hasEmailTransport,
  sendTransactionalEmail,
} from "./email";

interface CapturedEmail {
  from: unknown;
  headers?: Record<string, string>;
  html: string;
  replyTo?: string;
  subject: string;
  text: string;
  to: unknown;
}

const makeCloudflareEmail = (messageId = "cf-message-1") => {
  const sent: CapturedEmail[] = [];
  const send = vi.fn((message: CapturedEmail) => {
    sent.push(message);
    return Promise.resolve({ messageId });
  });
  return {
    binding: { send } as unknown as SendEmail,
    send,
    sent,
  };
};

describe("hasEmailTransport", () => {
  it("is true when EMAIL or RESEND_API_KEY is configured", () => {
    expect(hasEmailTransport({ EMAIL: makeCloudflareEmail().binding })).toBe(
      true
    );
    expect(hasEmailTransport({ RESEND_API_KEY: "re_test" })).toBe(true);
    expect(hasEmailTransport({})).toBe(false);
  });
});

describe("sendTransactionalEmail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses Cloudflare Email Service when the EMAIL binding exists", async () => {
    const cf = makeCloudflareEmail("cf-123");
    const result = await sendTransactionalEmail(
      { EMAIL: cf.binding, RESEND_API_KEY: "re_test" },
      {
        headers: { "X-Test": "1" },
        html: "<p>Hello</p>",
        idempotencyKey: "otp/sign-in/a@example.com/123456",
        replyTo: "support@rallycasts.com",
        subject: "Hello",
        text: "Hello",
        to: "player@example.com",
      }
    );

    expect(result).toEqual({ id: "cf-123", provider: "cloudflare" });
    expect(cf.send).toHaveBeenCalledTimes(1);
    expect(cf.sent[0]).toMatchObject({
      from: { email: "noreply@mail.rallycasts.com", name: "RallyCasts" },
      headers: { "X-Test": "1" },
      html: "<p>Hello</p>",
      replyTo: "support@rallycasts.com",
      subject: "Hello",
      text: "Hello",
      to: "player@example.com",
    });
    expect(cf.sent[0]?.from).toEqual(CLOUDFLARE_EMAIL_FROM);
  });

  it("does not fall back to Resend when the EMAIL binding throws", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const send = vi.fn(() =>
      Promise.reject(new Error("email binding failure"))
    );
    const binding = { send } as unknown as SendEmail;

    await expect(
      sendTransactionalEmail(
        { EMAIL: binding, RESEND_API_KEY: "re_test" },
        {
          html: "<p>Hello</p>",
          subject: "Hello",
          text: "Hello",
          to: "player@example.com",
        }
      )
    ).rejects.toThrow("email binding failure");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to Resend when the EMAIL binding is absent", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(Response.json({ id: "re_123" }))
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTransactionalEmail(
      { RESEND_API_KEY: "re_test" },
      {
        html: "<p>Hello</p>",
        idempotencyKey: "password-reset/u1/url",
        subject: "Hello",
        text: "Hello",
        to: "player@example.com",
      }
    );

    expect(result).toEqual({ id: "re_123", provider: "resend" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test");
    expect(headers.get("idempotency-key")).toBe("password-reset/u1/url");
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: EMAIL_FROM,
      html: "<p>Hello</p>",
      subject: "Hello",
      text: "Hello",
      to: "player@example.com",
    });
  });

  it("surfaces Resend errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            {
              message: "domain not verified",
              name: "validation_error",
              statusCode: 422,
            },
            { status: 422, statusText: "Unprocessable Entity" }
          )
        )
      )
    );

    await expect(
      sendTransactionalEmail(
        { RESEND_API_KEY: "re_test" },
        {
          html: "<p>Hello</p>",
          subject: "Hello",
          text: "Hello",
          to: "player@example.com",
        }
      )
    ).rejects.toThrow("Failed to send email: domain not verified");
  });

  it("throws when no transport is configured", async () => {
    await expect(
      sendTransactionalEmail(
        {},
        {
          html: "<p>Hello</p>",
          subject: "Hello",
          text: "Hello",
          to: "player@example.com",
        }
      )
    ).rejects.toThrow("Email service is not configured");
  });
});
