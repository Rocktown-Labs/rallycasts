import { describe, expect, it } from "vitest";

import { LeagueApiError } from "@/lib/hooks/use-leagues";

import { joinErrorMessage } from "../public/join-league-panel";

const error = (status: number, code: string) =>
  new LeagueApiError("raw", status, code);

describe("joinErrorMessage", () => {
  it("maps server join codes to plain messages", () => {
    expect(joinErrorMessage(error(409, "CAPACITY_REACHED"))).toBe(
      "This league just filled up."
    );
    expect(joinErrorMessage(error(404, "USER_NOT_FOUND"), "pat")).toContain(
      "@pat"
    );
    expect(joinErrorMessage(error(409, "ALREADY_ON_ROSTER"), "pat")).toContain(
      "already on this roster"
    );
    expect(joinErrorMessage(error(409, "LEAGUE_LOCKED"))).toContain(
      "isn't taking new players"
    );
    expect(joinErrorMessage(new LeagueApiError("x", 401, null))).toBe(
      "Sign in to join this league."
    );
    expect(joinErrorMessage(new Error("boom"))).toContain("Try again");
  });
});
