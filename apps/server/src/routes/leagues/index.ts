import { Hono } from "hono";

import type { AppEnv } from "../../lib/types";
import { lifecycleRouter } from "./lifecycle";
import { publicRouter } from "./public";

export const leaguesRouter = new Hono<AppEnv>()
  .route("/", publicRouter)
  .route("/", lifecycleRouter);

export type { LeagueSummary, StandingRow } from "./shared";
