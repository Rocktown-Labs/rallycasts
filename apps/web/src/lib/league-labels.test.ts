import { describe, expect, it } from "vitest";

import { leagueCapacityCopy } from "./league-labels";

describe("leagueCapacityCopy", () => {
  it("labels team formats as teams", () => {
    expect(leagueCapacityCopy({ sessionFormat: "fixed_shuffle" })).toEqual({
      label: "Max teams (4–512)",
      plural: "teams",
      singular: "team",
    });
    expect(leagueCapacityCopy({ sessionFormat: "pool_play" })).toEqual({
      label: "Max teams (4–512)",
      plural: "teams",
      singular: "team",
    });
    expect(
      leagueCapacityCopy({
        matchupType: "team",
        sessionFormat: "social_rotate",
      })
    ).toEqual({
      label: "Max teams (4–512)",
      plural: "teams",
      singular: "team",
    });
  });

  it("labels individual formats as players", () => {
    for (const sessionFormat of [
      "social_rotate",
      "up_down_ladder",
      "singles",
      "doubles",
    ]) {
      expect(leagueCapacityCopy({ sessionFormat })).toEqual({
        label: "Max players (4–512)",
        plural: "players",
        singular: "player",
      });
    }
  });

  it("defaults to players when format metadata is missing", () => {
    expect(leagueCapacityCopy({})).toEqual({
      label: "Max players (4–512)",
      plural: "players",
      singular: "player",
    });
  });
});
