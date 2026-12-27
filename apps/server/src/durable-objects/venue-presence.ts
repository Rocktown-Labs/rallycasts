import { DurableObject } from "cloudflare:workers";

interface UserPresence {
  enteredAt: string;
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
    state[userId] = {
      ...state[userId],
      enteredAt: new Date().toISOString(),
      userId,
    };
    await this.ctx.storage.put("users", state);

    const count = Object.keys(state).length;
    return { count };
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
        enteredAt: current?.enteredAt ?? new Date().toISOString(),
        lookingUntil: until,
        matchMode,
        userId,
      };
    } else if (current) {
      state[userId] = { enteredAt: current.enteredAt, userId };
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
