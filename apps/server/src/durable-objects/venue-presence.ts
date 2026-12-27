import { DurableObject } from "cloudflare:workers";

/** A heartbeat this long after the last one starts a new stay. */
const NEW_STAY_AFTER_MS = 45 * 60_000;
/** Entries nobody has refreshed in this long are dropped on the next write. */
const PRUNE_AFTER_MS = 12 * 60 * 60_000;

interface UserPresence {
  enteredAt: string;
  /** Last time the app reported the player inside the geofence (ISO). */
  lastSeenAt?: string;
  /** "Looking for a game" ends at this time (ISO). Visible to everyone here. */
  lookingUntil?: string;
  matchMode?: "doubles" | "singles";
  userId: string;
}

export class VenuePresence extends DurableObject {
  async getActiveUsers(): Promise<UserPresence[]> {
    const state =
      await this.ctx.storage.get<Record<string, UserPresence>>("users");
    if (!state) {
      return [];
    }

    return Object.values(state);
  }

  async userEntered(userId: string): Promise<{ count: number }> {
    const state =
      (await this.ctx.storage.get<Record<string, UserPresence>>("users")) ?? {};
    const { lastSeenAt: _lastSeen, ...current } = state[userId] ?? {};
    void _lastSeen;
    // A manual or Radar check-in lasts the full presence window.
    state[userId] = {
      ...current,
      enteredAt: new Date().toISOString(),
      userId,
    };
    await this.ctx.storage.put("users", state);

    const count = Object.keys(state).length;
    return { count };
  }

  /**
   * The app saw the player inside the geofence. Keeps their arrival time
   * while they stay, and starts a new stay after a long gap. `entered` is
   * true when this heartbeat is a new arrival.
   */
  async heartbeat(
    userId: string
  ): Promise<{ count: number; entered: boolean }> {
    const stored =
      (await this.ctx.storage.get<Record<string, UserPresence>>("users")) ?? {};
    const now = Date.now();
    const state: Record<string, UserPresence> = {};
    for (const [id, entry] of Object.entries(stored)) {
      const seen = Date.parse(entry.lastSeenAt ?? entry.enteredAt);
      if (Number.isFinite(seen) && now - seen <= PRUNE_AFTER_MS) {
        state[id] = entry;
      }
    }
    const current = state[userId];
    const lastSeen = current
      ? Date.parse(current.lastSeenAt ?? current.enteredAt)
      : Number.NaN;
    const entered = !(
      Number.isFinite(lastSeen) && now - lastSeen <= NEW_STAY_AFTER_MS
    );
    const stamp = new Date(now).toISOString();
    state[userId] = entered
      ? { enteredAt: stamp, lastSeenAt: stamp, userId }
      : {
          ...current,
          enteredAt: current?.enteredAt ?? stamp,
          lastSeenAt: stamp,
          userId,
        };
    await this.ctx.storage.put("users", state);
    return { count: Object.keys(state).length, entered };
  }

  /**
   * Turns "Looking for a game" on (with an end time) or off (null). Checks the
   * player in when needed. `started` is true only when it was off before, so
   * callers ping players nearby once rather than on every tap.
   */
  async setLooking(
    userId: string,
    until: string | null,
    matchMode: "doubles" | "singles" = "doubles"
  ): Promise<{ started: boolean }> {
    const state =
      (await this.ctx.storage.get<Record<string, UserPresence>>("users")) ?? {};
    const current = state[userId];
    const wasLooking = Boolean(
      current?.lookingUntil && Date.parse(current.lookingUntil) > Date.now()
    );
    if (until) {
      state[userId] = {
        ...current,
        enteredAt: current?.enteredAt ?? new Date().toISOString(),
        lookingUntil: until,
        matchMode,
        userId,
      };
    } else if (current) {
      const { lookingUntil: _until, matchMode: _mode, ...rest } = current;
      void _until;
      void _mode;
      state[userId] = rest;
    }
    await this.ctx.storage.put("users", state);
    return { started: Boolean(until) && !wasLooking };
  }

  async userExited(userId: string): Promise<{ count: number }> {
    const state =
      (await this.ctx.storage.get<Record<string, UserPresence>>("users")) ?? {};
    const { [userId]: _removed, ...rest } = state;
    void _removed;
    await this.ctx.storage.put("users", rest);

    const count = Object.keys(rest).length;
    return { count };
  }

  async getActiveCount(): Promise<number> {
    const state =
      await this.ctx.storage.get<Record<string, UserPresence>>("users");
    if (!state) {
      return 0;
    }

    return Object.keys(state).length;
  }
}
