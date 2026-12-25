import { Hono } from "hono";

import type { AppEnv } from "../../lib/types";
import { lifecycleRouter } from "./lifecycle";
import { publicRouter } from "./public";
import { rosterRouter } from "./roster";
import { sessionsRouter } from "./sessions";

export const leaguesRouter = new Hono<AppEnv>()
  .route("/", publicRouter)
  .route("/", lifecycleRouter)
  .route("/", rosterRouter)
  .route("/", sessionsRouter);

export type { LeagueSummary, StandingRow } from "./shared";
