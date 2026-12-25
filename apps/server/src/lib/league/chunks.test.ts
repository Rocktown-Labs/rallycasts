import { eventMatch, eventRegistration } from "@rallycaststv/db/schema/domain";
import {
  leagueCheckIn,
  leagueLadderStepHistory,
  leagueMatchup,
  leaguePayment,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
} from "@rallycaststv/db/schema/leagues";
import { getTableColumns } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";

import { EVENT_MATCH_INSERT_CHUNK_SIZE } from "../event-matches";
import {
  D1_SAFE_BIND_LIMIT,
  EVENT_REGISTRATION_INSERT_CHUNK,
  insertChunked,
  LADDER_HISTORY_INSERT_CHUNK,
  LEAGUE_CHECK_IN_INSERT_CHUNK,
  LEAGUE_PAYMENT_INSERT_CHUNK,
  LEAGUE_SESSION_INSERT_CHUNK,
  LEAGUE_STANDING_INSERT_CHUNK,
  LEGACY_LEAGUE_MATCHUP_INSERT_CHUNK,
  SESSION_MATCHUP_INSERT_CHUNK,
  SESSION_MATCHUP_PLAYER_INSERT_CHUNK,
} from "./chunks";

const columnCount = (table: SQLiteTable) =>
  Object.keys(getTableColumns(table)).length;

const chunkBudgets: {
  chunkSize: number;
  columns: number;
  constant: string;
  table: SQLiteTable;
}[] = [
  {
    chunkSize: LEAGUE_SESSION_INSERT_CHUNK,
    columns: columnCount(leagueSession),
    constant: "LEAGUE_SESSION_INSERT_CHUNK",
    table: leagueSession,
  },
  {
    chunkSize: LEAGUE_CHECK_IN_INSERT_CHUNK,
    columns: columnCount(leagueCheckIn),
    constant: "LEAGUE_CHECK_IN_INSERT_CHUNK",
    table: leagueCheckIn,
  },
  {
    chunkSize: SESSION_MATCHUP_INSERT_CHUNK,
    columns: columnCount(leagueSessionMatchup),
    constant: "SESSION_MATCHUP_INSERT_CHUNK",
    table: leagueSessionMatchup,
  },
  {
    chunkSize: LEAGUE_PAYMENT_INSERT_CHUNK,
    columns: columnCount(leaguePayment),
    constant: "LEAGUE_PAYMENT_INSERT_CHUNK",
    table: leaguePayment,
  },
  {
    chunkSize: SESSION_MATCHUP_PLAYER_INSERT_CHUNK,
    columns: columnCount(leagueSessionMatchupPlayer),
    constant: "SESSION_MATCHUP_PLAYER_INSERT_CHUNK",
    table: leagueSessionMatchupPlayer,
  },
  {
    chunkSize: LEAGUE_STANDING_INSERT_CHUNK,
    columns: columnCount(leagueStanding),
    constant: "LEAGUE_STANDING_INSERT_CHUNK",
    table: leagueStanding,
  },
  {
    chunkSize: LADDER_HISTORY_INSERT_CHUNK,
    columns: columnCount(leagueLadderStepHistory),
    constant: "LADDER_HISTORY_INSERT_CHUNK",
    table: leagueLadderStepHistory,
  },
  {
    chunkSize: EVENT_REGISTRATION_INSERT_CHUNK,
    columns: columnCount(eventRegistration),
    constant: "EVENT_REGISTRATION_INSERT_CHUNK",
    table: eventRegistration,
  },
  {
    chunkSize: LEGACY_LEAGUE_MATCHUP_INSERT_CHUNK,
    columns: columnCount(leagueMatchup),
    constant: "LEGACY_LEAGUE_MATCHUP_INSERT_CHUNK",
    table: leagueMatchup,
  },
  {
    chunkSize: EVENT_MATCH_INSERT_CHUNK_SIZE,
    columns: columnCount(eventMatch),
    constant: "EVENT_MATCH_INSERT_CHUNK_SIZE",
    table: eventMatch,
  },
];

describe("D1 chunk budgets", () => {
  it.each(chunkBudgets)(
    "$constant × $columns columns stays under the D1 bind budget",
    ({ chunkSize, columns }) => {
      expect(chunkSize).toBeGreaterThan(0);
      expect(columns).toBeGreaterThan(0);
      expect(chunkSize * columns).toBeLessThanOrEqual(D1_SAFE_BIND_LIMIT);
    }
  );

  it("matches the full column counts the constants were sized against", () => {
    const counts = Object.fromEntries(
      chunkBudgets.map(({ columns, constant }) => [constant, columns])
    );
    expect(counts).toEqual({
      EVENT_MATCH_INSERT_CHUNK_SIZE: 17,
      EVENT_REGISTRATION_INSERT_CHUNK: 11,
      LADDER_HISTORY_INSERT_CHUNK: 11,
      LEAGUE_CHECK_IN_INSERT_CHUNK: 15,
      LEAGUE_PAYMENT_INSERT_CHUNK: 18,
      LEAGUE_SESSION_INSERT_CHUNK: 21,
      LEAGUE_STANDING_INSERT_CHUNK: 25,
      LEGACY_LEAGUE_MATCHUP_INSERT_CHUNK: 12,
      SESSION_MATCHUP_INSERT_CHUNK: 36,
      SESSION_MATCHUP_PLAYER_INSERT_CHUNK: 9,
    });
  });
});

interface InsertStatement {
  rows: readonly unknown[];
  table: unknown;
}

const makePlainDb = () => {
  const batches: InsertStatement[][] = [];
  const statements: InsertStatement[] = [];
  const db = {
    batch: (items: InsertStatement[]) => {
      batches.push(items);
      return Promise.resolve(items.map(() => ({ success: true })));
    },
    insert: (table: unknown) => ({
      values: (rows: readonly unknown[]) => {
        const statement = { rows, table };
        statements.push(statement);
        return statement;
      },
    }),
  };
  return { batches, db, statements };
};

const makeReturningDb = () => {
  const batches: unknown[][] = [];
  const chunks: (readonly unknown[])[] = [];
  const db = {
    batch: (items: { returned: unknown[] }[]) => {
      batches.push(items);
      return Promise.resolve(items.map((item) => item.returned));
    },
    insert: () => ({
      values: (rows: readonly unknown[]) => {
        chunks.push(rows);
        const returned = rows.map((row) => ({ ...(row as object) }));
        return {
          returning: () =>
            Object.assign(Promise.resolve(returned), { returned }),
        };
      },
    }),
  };
  return { batches, chunks, db };
};

describe("insertChunked", () => {
  it("does nothing for an empty row list", async () => {
    const mock = makePlainDb();
    await insertChunked(
      mock.db as never,
      leagueCheckIn,
      [],
      LEAGUE_CHECK_IN_INSERT_CHUNK
    );
    expect(mock.statements).toHaveLength(0);
    expect(mock.batches).toHaveLength(0);
  });

  it("issues a direct insert for a single chunk without batching", async () => {
    const mock = makePlainDb();
    const rows = [{ id: "a" }, { id: "b" }];
    await insertChunked(
      mock.db as never,
      leagueCheckIn,
      rows as never,
      LEAGUE_CHECK_IN_INSERT_CHUNK
    );
    expect(mock.statements).toHaveLength(1);
    expect(mock.statements[0]?.rows).toEqual(rows);
    expect(mock.statements[0]?.table).toBe(leagueCheckIn);
    expect(mock.batches).toHaveLength(0);
  });

  it("issues one insert per chunk inside a single batch in order", async () => {
    const mock = makePlainDb();
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: `row-${index}`,
    }));
    await insertChunked(
      mock.db as never,
      leagueCheckIn,
      rows as never,
      LEAGUE_CHECK_IN_INSERT_CHUNK
    );

    expect(mock.batches).toHaveLength(1);
    const [batch] = mock.batches;
    expect(batch?.map((statement) => statement.rows.length)).toEqual([5, 2]);
    expect(batch?.flatMap((statement) => statement.rows)).toEqual(rows);
    expect(batch?.every((statement) => statement.table === leagueCheckIn)).toBe(
      true
    );
  });

  it("flattens returning rows from each chunk in order", async () => {
    const mock = makeReturningDb();
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: `row-${index}`,
    }));
    const result = await insertChunked(
      mock.db as never,
      leagueCheckIn,
      rows as never,
      LEAGUE_CHECK_IN_INSERT_CHUNK,
      { returning: true }
    );

    expect(mock.chunks.map((chunk) => chunk.length)).toEqual([5, 2]);
    expect(mock.batches).toHaveLength(1);
    expect(result).toEqual(rows);
  });

  it("returns rows from a single returning chunk", async () => {
    const mock = makeReturningDb();
    const rows = [{ id: "a" }, { id: "b" }];
    const result = await insertChunked(
      mock.db as never,
      leagueCheckIn,
      rows as never,
      LEAGUE_CHECK_IN_INSERT_CHUNK,
      { returning: true }
    );
    expect(result).toEqual(rows);
    expect(mock.batches).toHaveLength(0);
  });

  it("rejects a non-positive or fractional chunk size", async () => {
    const mock = makePlainDb();
    await expect(
      insertChunked(mock.db as never, leagueCheckIn, [{ id: "a" }] as never, 0)
    ).rejects.toThrow("positive integer chunkSize");
    await expect(
      insertChunked(
        mock.db as never,
        leagueCheckIn,
        [{ id: "a" }] as never,
        1.5
      )
    ).rejects.toThrow("positive integer chunkSize");
  });
});
