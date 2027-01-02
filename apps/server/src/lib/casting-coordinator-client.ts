import type { CastingOrderPassResult } from "../durable-objects/casting-order-coordinator";

export interface CastingOrderCoordinatorStub {
  sync: (jobId: string) => Promise<CastingOrderPassResult>;
}

const runSync = async (stub: CastingOrderCoordinatorStub, jobId: string) => {
  try {
    await stub.sync(jobId);
  } catch (error) {
    console.error("Casting coordinator sync RPC failed:", error);
  }
};

/**
 * Fire-and-forget: re-arm the order's alarm after a deadline moved. Pass
 * the promise to `executionCtx.waitUntil`. Failures are logged; the lazy
 * presence check on reads still cancels an expired order.
 */
export const syncCastingCoordinator = (
  env: { CASTING_ORDER_COORDINATOR?: DurableObjectNamespace },
  jobId: string
): Promise<void> | null => {
  if (!env.CASTING_ORDER_COORDINATOR) {
    return null;
  }
  try {
    const stub = env.CASTING_ORDER_COORDINATOR.getByName(
      jobId
    ) as unknown as CastingOrderCoordinatorStub;
    return runSync(stub, jobId);
  } catch (error) {
    console.error("Casting coordinator sync RPC failed:", error);
    return null;
  }
};
