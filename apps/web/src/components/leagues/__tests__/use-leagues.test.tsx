import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  joinPost: vi.fn(),
  publicGet: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    api: {
      v1: {
        leagues: {
          join: { ":code": { $post: api.joinPost } },
          public: { ":id": { $get: api.publicGet } },
        },
      },
    },
  },
}));

const { LeagueApiError, useJoinLeague, usePublicLeague } =
  await import("@/lib/hooks/use-leagues");

const response = (status: number, body: unknown) => ({
  json: () => Promise.resolve(body),
  ok: status < 400,
  status,
  statusText: "",
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={
      new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    }
  >
    {children}
  </QueryClientProvider>
);

describe("league hooks", () => {
  it("usePublicLeague forwards the invite code and keeps 404 codes", async () => {
    api.publicGet.mockResolvedValue(
      response(404, { code: "LEAGUE_NOT_FOUND", message: "League not found" })
    );
    const { result } = renderHook(() => usePublicLeague("lg-1", "ABC"), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.publicGet).toHaveBeenCalledWith({
      param: { id: "lg-1" },
      query: { code: "ABC" },
    });
    expect(api.publicGet).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeInstanceOf(LeagueApiError);
    expect(
      (result.current.error as InstanceType<typeof LeagueApiError>).code
    ).toBe("LEAGUE_NOT_FOUND");
  });

  it("useJoinLeague posts the partner username without the @", async () => {
    api.joinPost.mockResolvedValue(
      response(201, { member: { paymentStatus: "free" } })
    );
    const { result } = renderHook(() => useJoinLeague("JOIN123"), { wrapper });
    await result.current.mutateAsync({ partnerUsername: " @pat " });
    expect(api.joinPost).toHaveBeenCalledWith({
      json: { partnerUsername: "pat" },
      param: { code: "JOIN123" },
    });
  });

  it("useJoinLeague surfaces CAPACITY_REACHED as a typed error", async () => {
    api.joinPost.mockResolvedValue(
      response(409, { code: "CAPACITY_REACHED", message: "Full" })
    );
    const { result } = renderHook(() => useJoinLeague("JOIN123"), { wrapper });
    await expect(result.current.mutateAsync({})).rejects.toMatchObject({
      code: "CAPACITY_REACHED",
      status: 409,
    });
  });
});
