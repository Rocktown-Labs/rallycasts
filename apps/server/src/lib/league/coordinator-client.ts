import type { LeagueCoordinatorPassResult } from "../../durable-objects/league-coordinator";
import type { AppEnv } from "../types";

export interface LeagueCoordinatorStub {
  sync: (leagueId: string) => Promise<LeagueCoordinatorPassResult>;
}

export const getLeagueCoordinatorStub = (
  namespace: DurableObjectNamespace,
  leagueId: string
): LeagueCoordinatorStub =>
  namespace.getByName(leagueId) as unknown as LeagueCoordinatorStub;

const runSync = async (
  stub: LeagueCoordinatorStub,
  leagueId: string
): Promise<void> => {
  try {
    await stub.sync(leagueId);
  } catch (error) {
    console.error("League coordinator sync RPC failed:", error);
  }
};

/**
 * Fire-and-forget deadline sync for one autonomous league. The caller should
 * pass the returned promise to `executionCtx.waitUntil`; failures are logged
 * and never fail the player or organizer write that triggered them. The
 * hourly reconciliation sweep self-heals any missed sync.
 */
export const syncLeagueCoordinator = (
  env: Pick<AppEnv["Bindings"], "LEAGUE_COORDINATOR">,
  leagueId: string
): Promise<void> | null => {
  try {
    const stub = getLeagueCoordinatorStub(env.LEAGUE_COORDINATOR, leagueId);
    return runSync(stub, leagueId);
  } catch (error) {
    console.error("League coordinator sync RPC failed:", error);
    return null;
  }
};
