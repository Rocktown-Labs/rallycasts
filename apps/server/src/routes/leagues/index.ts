import { Hono } from "hono";

import type { AppEnv } from "../../lib/types";
import { checkoutRouter } from "./checkout";
import { gameDayRouter } from "./game-day";
import { lifecycleRouter } from "./lifecycle";
import { playerMatchupsRouter } from "./player-matchups";
import { playoffsRouter } from "./playoffs";
import { postsRouter } from "./posts";
import { publicRouter } from "./public";
import { rosterRouter } from "./roster";
import { sessionsRouter } from "./sessions";

export const leaguesRouter = new Hono<AppEnv>()
  // Register player routes before the public `/:id/...` router so
  // `/me/matchups` and `/me/weeks/...` match their static paths first.
  .route("/", playerMatchupsRouter)
  .route("/", postsRouter)
  .route("/", publicRouter)
  .route("/", lifecycleRouter)
  .route("/", rosterRouter)
  .route("/", sessionsRouter)
  .route("/", gameDayRouter)
  .route("/", playoffsRouter)
  .route("/", checkoutRouter);

export type { LeagueSummary, StandingRow } from "./shared";
