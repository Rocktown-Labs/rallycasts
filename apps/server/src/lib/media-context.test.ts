import {
  castingJob,
  eventMatch,
  liveStream,
  venueTvDisplay,
  video,
} from "@rallycaststv/db/schema/domain";
import {
  leaguePayment,
  leagueSession,
  leagueSessionMatchup,
} from "@rallycaststv/db/schema/leagues";
import { getTableColumns } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";

// The server test pool runs inside workerd, where node:fs cannot read files
// outside apps/server; Vite's ?raw loader inlines the migration artifacts.
// @ts-expect-error -- Vite ?raw import (typed by the vitest transform)
import migrationSql from "../../../../packages/db/src/migrations/0037_video_moat_and_tv_display.sql?raw";
// @ts-expect-error -- Vite ?raw import (typed by the vitest transform)
import previousSnapshotJson from "../../../../packages/db/src/migrations/meta/0036_snapshot.json?raw";
// @ts-expect-error -- Vite ?raw import (typed by the vitest transform)
import snapshotJson from "../../../../packages/db/src/migrations/meta/0037_snapshot.json?raw";
// Live Drizzle tables are compared with the newest snapshot, so later
// additive migrations (0038 casting orders, 0039 casting completions) do not break this suite.
// @ts-expect-error -- Vite ?raw import (typed by the vitest transform)
import headSnapshotJson from "../../../../packages/db/src/migrations/meta/0039_snapshot.json?raw";
// @ts-expect-error -- Vite ?raw import (typed by the vitest transform)
import journalJson from "../../../../packages/db/src/migrations/meta/_journal.json?raw";
import { D1_SAFE_BIND_LIMIT } from "./league/chunks";

const MIGRATION_TAG = "0037_video_moat_and_tv_display";

interface SnapshotColumn {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
}

interface SnapshotIndex {
  name: string;
  columns: string[];
  isUnique: boolean;
}

interface SnapshotForeignKey {
  name: string;
  tableFrom: string;
  tableTo: string;
  columnsFrom: string[];
  columnsTo: string[];
  onDelete: string;
}

interface SnapshotTable {
  name: string;
  columns: Record<string, SnapshotColumn>;
  indexes: Record<string, SnapshotIndex>;
  foreignKeys: Record<string, SnapshotForeignKey>;
}

interface Snapshot {
  version: string;
  dialect: string;
  id: string;
  prevId: string;
  tables: Record<string, SnapshotTable>;
}

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

const snapshot = JSON.parse(snapshotJson as string) as Snapshot;
const headSnapshot = JSON.parse(headSnapshotJson as string) as Snapshot;
const previousSnapshot = JSON.parse(previousSnapshotJson as string) as Snapshot;
const journal = JSON.parse(journalJson as string) as {
  entries: JournalEntry[];
};

const statements = (migrationSql as string)
  .split("--> statement-breakpoint")
  .map((chunk) =>
    chunk
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .trim()
  )
  .filter(Boolean);

const columnCount = (table: SQLiteTable) =>
  Object.keys(getTableColumns(table)).length;

const drizzleColumns = (table: SQLiteTable) => {
  const columns = Object.values(getTableColumns(table)) as SQLiteColumn[];
  return Object.fromEntries(
    columns
      .map((column) => [
        column.name,
        {
          name: column.name,
          notNull: column.notNull,
          // Drizzle 0.45 stores the PK flag as `primary` on built columns.
          primaryKey: Boolean(
            (column as SQLiteColumn & { primary?: boolean }).primary ??
            column.primaryKey
          ),
          type: column.getSQLType(),
        },
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
  );
};

const snapshotColumns = (table: string) =>
  Object.fromEntries(
    Object.values(headSnapshot.tables[table]?.columns ?? {})
      .map((column) => [
        column.name,
        {
          name: column.name,
          notNull: column.notNull,
          primaryKey: column.primaryKey,
          type: column.type,
        },
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
  );

const drizzleIndexes = (table: SQLiteTable) =>
  Object.fromEntries(
    getTableConfig(table)
      .indexes.map((tableIndex) => [
        tableIndex.config.name,
        {
          columns: tableIndex.config.columns.map((column) =>
            "name" in column ? column.name : String(column)
          ),
          isUnique: tableIndex.config.unique,
          name: tableIndex.config.name,
        },
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
  );

const snapshotIndexes = (table: string) =>
  Object.fromEntries(
    Object.values(headSnapshot.tables[table]?.indexes ?? {})
      .map((tableIndex) => [
        tableIndex.name,
        {
          columns: tableIndex.columns,
          isUnique: tableIndex.isUnique,
          name: tableIndex.name,
        },
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
  );

const drizzleForeignKeys = (table: SQLiteTable) =>
  Object.fromEntries(
    getTableConfig(table)
      .foreignKeys.map((foreignKey) => {
        const reference = foreignKey.reference();
        return [
          foreignKey.getName(),
          {
            columnsFrom: reference.columns.map((column) => column.name),
            columnsTo: reference.foreignColumns.map((column) => column.name),
            name: foreignKey.getName(),
            onDelete: foreignKey.onDelete ?? "no action",
            tableFrom: getTableConfig(table).name,
            tableTo: getTableConfig(reference.foreignTable).name,
          },
        ];
      })
      .toSorted(([a], [b]) => a.localeCompare(b))
  );

const snapshotForeignKeys = (table: string) =>
  Object.fromEntries(
    Object.values(headSnapshot.tables[table]?.foreignKeys ?? {})
      .map((foreignKey) => [
        foreignKey.name,
        {
          columnsFrom: foreignKey.columnsFrom,
          columnsTo: foreignKey.columnsTo,
          name: foreignKey.name,
          onDelete: foreignKey.onDelete,
          tableFrom: foreignKey.tableFrom,
          tableTo: foreignKey.tableTo,
        },
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
  );

const PHASE3_TABLES: { table: SQLiteTable; name: string }[] = [
  { name: "live_stream", table: liveStream },
  { name: "video", table: video },
  { name: "casting_job", table: castingJob },
  { name: "venue_tv_display", table: venueTvDisplay },
];

const ALTER_COLUMN_PATTERN =
  /^ALTER TABLE `(?<table>[a-z_]+)` ADD `(?<column>[a-z_]+)` (?<type>text|real|integer)(?: REFERENCES `(?<refTable>[a-z_]+)`\(`(?<refColumn>[a-z_]+)`\) ON DELETE (?<onDelete>set null|cascade))?;$/u;
const CREATE_INDEX_PATTERN =
  /^CREATE (?<unique>UNIQUE )?INDEX IF NOT EXISTS `(?<name>[a-z_]+)` ON `(?<table>[a-z_]+)` \((?<columns>`[a-z_]+`(?:, `[a-z_]+`)*)\);$/u;

const parsedAlterColumns = statements
  .map((statement) => ALTER_COLUMN_PATTERN.exec(statement)?.groups)
  .filter((groups): groups is Record<string, string> => Boolean(groups))
  .map((groups) => ({
    column: groups.column,
    onDelete: groups.onDelete ?? null,
    refColumn: groups.refColumn ?? null,
    refTable: groups.refTable ?? null,
    table: groups.table,
    type: groups.type,
  }));

const parsedCreateIndexes = statements
  .map((statement) => CREATE_INDEX_PATTERN.exec(statement)?.groups)
  .filter((groups): groups is Record<string, string> => Boolean(groups))
  .map((groups) => ({
    columns: [...(groups.columns ?? "").matchAll(/`(?<col>[a-z_]+)`/gu)].map(
      (match) => match.groups?.col as string
    ),
    isUnique: Boolean(groups.unique),
    name: groups.name,
    table: groups.table,
  }));

describe("0037_video_moat_and_tv_display migration SQL", () => {
  it("is strictly additive and contains no rewrite or bound-parameter statements", () => {
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement).toMatch(
        /^(?:ALTER TABLE `[a-z_]+` ADD |CREATE (?:UNIQUE )?INDEX IF NOT EXISTS |CREATE TABLE IF NOT EXISTS `venue_tv_display`)/u
      );
    }
    expect(migrationSql as string).not.toMatch(
      /__new_|\bDROP\b|DELETE FROM|\bRENAME\b|\?/u
    );
    expect(statements.join("\n")).not.toMatch(/\bINSERT\b|\bTRUNCATE\b/u);

    // Existing tables receive nullable columns only; no defaults or NOT NULL.
    for (const statement of statements) {
      if (!statement.startsWith("ALTER TABLE")) {
        continue;
      }
      expect(statement).not.toMatch(/\bNOT NULL\b|\bDEFAULT\b/u);
    }
    expect(
      [...new Set(parsedAlterColumns.map(({ table }) => table))].toSorted()
    ).toEqual(["casting_job", "live_stream", "video"]);
    expect(parsedAlterColumns).toHaveLength(21);
    expect(parsedCreateIndexes).toHaveLength(20);
    expect(statements.filter((s) => s.startsWith("CREATE TABLE"))).toHaveLength(
      1
    );
  });

  it("keeps Drizzle columns, indexes and foreign keys in exact snapshot parity", () => {
    for (const { table, name } of PHASE3_TABLES) {
      expect(drizzleColumns(table)).toEqual(snapshotColumns(name));
      expect(drizzleIndexes(table)).toEqual(snapshotIndexes(name));
      expect(drizzleForeignKeys(table)).toEqual(snapshotForeignKeys(name));
    }
  });

  it("matches every added column, FK and index to the Drizzle schema and snapshot", () => {
    const drizzleTables = new Map(
      PHASE3_TABLES.map(({ table, name }) => [
        name,
        {
          columns: Object.fromEntries(
            (Object.values(getTableColumns(table)) as SQLiteColumn[]).map(
              (column) => [column.name, column]
            )
          ),
          foreignKeys: drizzleForeignKeys(table),
          table,
        },
      ])
    );

    for (const added of parsedAlterColumns) {
      const drizzleTable = drizzleTables.get(added.table);
      expect(drizzleTable, `unexpected table ${added.table}`).toBeDefined();
      const column = drizzleTable?.columns[added.column];
      expect(
        column,
        `${added.table}.${added.column} missing in Drizzle`
      ).toBeDefined();
      expect(column?.getSQLType()).toBe(added.type);
      expect(column?.notNull).toBe(false);
      expect(snapshot.tables[added.table]?.columns[added.column]).toMatchObject(
        {
          name: added.column,
          notNull: false,
          primaryKey: false,
          type: added.type,
        }
      );

      if (added.refTable) {
        const matchingForeignKey = Object.values(
          snapshot.tables[added.table]?.foreignKeys ?? {}
        ).find(
          (foreignKey) =>
            foreignKey.columnsFrom.length === 1 &&
            foreignKey.columnsFrom[0] === added.column &&
            foreignKey.tableTo === added.refTable
        );
        expect(
          matchingForeignKey,
          `${added.table}.${added.column} FK missing in snapshot`
        ).toMatchObject({
          columnsFrom: [added.column],
          columnsTo: [added.refColumn],
          onDelete: added.onDelete,
          tableTo: added.refTable,
        });
        expect(
          matchingForeignKey?.name,
          `${added.table}.${added.column} FK missing in Drizzle`
        ).toBeDefined();
        expect(
          drizzleTable?.foreignKeys[matchingForeignKey?.name ?? ""]
        ).toMatchObject({
          columnsFrom: [added.column],
          columnsTo: [added.refColumn],
          onDelete: added.onDelete,
          tableTo: added.refTable,
        });
      }
    }

    for (const created of parsedCreateIndexes) {
      expect(snapshot.tables[created.table]?.indexes[created.name]).toEqual({
        columns: created.columns,
        isUnique: created.isUnique,
        name: created.name,
      });
      const drizzleTable = drizzleTables.get(created.table);
      expect(
        drizzleTable?.foreignKeys,
        `unexpected index table ${created.table}`
      ).toBeDefined();
      expect(
        drizzleIndexes(drizzleTable?.table as SQLiteTable)[created.name]
      ).toEqual({
        columns: created.columns,
        isUnique: created.isUnique,
        name: created.name,
      });
    }

    // Every Phase 3 Drizzle index is present in the hand-authored SQL set, and
    // the SQL adds no index that the previous snapshot already had.
    const sqlIndexNames = new Set(parsedCreateIndexes.map(({ name }) => name));
    expect(sqlIndexNames.size).toBe(parsedCreateIndexes.length);
    for (const { table } of PHASE3_TABLES) {
      const tableName = getTableConfig(table).name;
      const addedIndexes = Object.keys(drizzleIndexes(table))
        .filter(
          (name) =>
            previousSnapshot.tables[tableName]?.indexes[name] === undefined &&
            // Indexes from later migrations (0038+) are not 0037's job.
            snapshot.tables[tableName]?.indexes[name] !== undefined
        )
        .toSorted();
      expect(addedIndexes).toEqual(
        parsedCreateIndexes
          .filter(({ table: indexTable }) => indexTable === tableName)
          .map(({ name }) => name)
          .toSorted()
      );
    }
  });

  it("keeps the new table SQL in step with the Drizzle table definition", () => {
    const createTable = statements.find((statement) =>
      statement.startsWith("CREATE TABLE")
    );
    expect(createTable).toBeDefined();
    const body = createTable?.slice(
      createTable.indexOf("(") + 1,
      createTable.lastIndexOf(")")
    );
    const sqlColumns = (body ?? "")
      .split("\n")
      .map((line) => line.trim().replace(/,$/u, ""))
      .filter((line) => line.startsWith("`"))
      .map((line) => {
        const match =
          /^`(?<name>[a-z_]+)` (?<type>text|real|integer)(?<rest>.*)$/u.exec(
            line
          );
        return {
          name: match?.groups?.name ?? "",
          notNull: /\bNOT NULL\b/u.test(line),
          primaryKey: /\bPRIMARY KEY\b/u.test(line),
          references:
            /REFERENCES `(?<refTable>[a-z_]+)`\(`(?<refColumn>[a-z_]+)`\) ON DELETE (?<onDelete>set null|cascade)/u.exec(
              line
            )?.groups ?? null,
          type: match?.groups?.type ?? "",
        };
      });
    expect(sqlColumns).toHaveLength(15);
    for (const column of sqlColumns) {
      expect(
        snapshot.tables.venue_tv_display?.columns[column.name]
      ).toMatchObject({
        name: column.name,
        notNull: column.notNull,
        primaryKey: column.primaryKey,
        type: column.type,
      });
      expect(drizzleColumns(venueTvDisplay)[column.name]).toMatchObject({
        name: column.name,
        notNull: column.notNull,
        primaryKey: column.primaryKey,
        type: column.type,
      });
      if (column.references) {
        const fk = Object.values(
          snapshot.tables.venue_tv_display?.foreignKeys ?? {}
        ).find(
          (foreignKey) =>
            foreignKey.columnsFrom.length === 1 &&
            foreignKey.columnsFrom[0] === column.name
        );
        expect(fk).toMatchObject({
          columnsTo: [column.references.refColumn],
          onDelete: column.references.onDelete,
          tableTo: column.references.refTable,
        });
      }
    }
    const sqlForeignKeys = sqlColumns.filter((column) => column.references);
    expect(sqlForeignKeys.map(({ name }) => name).toSorted()).toEqual([
      "created_by_user_id",
      "event_id",
      "league_id",
      "organization_id",
    ]);
    expect(
      Object.values(snapshot.tables.venue_tv_display?.foreignKeys ?? {})
        .map(({ columnsFrom }) => columnsFrom[0])
        .toSorted()
    ).toEqual([
      "created_by_user_id",
      "event_id",
      "league_id",
      "organization_id",
    ]);
  });

  it("publishes a journal entry and snapshot chained to 0036", () => {
    const entry = journal.entries.find(({ tag }) => tag === MIGRATION_TAG);
    expect(entry).toMatchObject({
      breakpoints: true,
      idx: 37,
      tag: MIGRATION_TAG,
      version: "6",
    });
    expect(typeof entry?.when).toBe("number");
    expect(
      journal.entries.filter(({ tag }) => tag === MIGRATION_TAG)
    ).toHaveLength(1);
    expect(snapshot.prevId).toBe(previousSnapshot.id);
    expect(snapshot.tables.venue_tv_display).toBeDefined();
    expect(previousSnapshot.tables.venue_tv_display).toBeUndefined();
  });

  it("changes only the four Phase 3 tables and never rewrites existing schema", () => {
    const changedTables: string[] = [];
    for (const [tableName, previousTable] of Object.entries(
      previousSnapshot.tables
    )) {
      const currentTable = snapshot.tables[tableName];
      expect(currentTable, `table ${tableName} disappeared`).toBeDefined();
      if (!currentTable) {
        continue;
      }
      if (JSON.stringify(currentTable) !== JSON.stringify(previousTable)) {
        changedTables.push(tableName);
      }
      for (const [columnName, column] of Object.entries(
        previousTable.columns
      )) {
        expect(
          currentTable.columns[columnName],
          `${tableName}.${columnName} was rewritten`
        ).toEqual(column);
      }
      for (const [indexName, tableIndex] of Object.entries(
        previousTable.indexes
      )) {
        expect(
          currentTable.indexes[indexName],
          `${tableName} index ${indexName} was rewritten`
        ).toEqual(tableIndex);
      }
      for (const [fkName, foreignKey] of Object.entries(
        previousTable.foreignKeys
      )) {
        expect(
          currentTable.foreignKeys[fkName],
          `${tableName} FK ${fkName} was rewritten`
        ).toEqual(foreignKey);
      }
    }
    const addedTables = Object.keys(snapshot.tables).filter(
      (tableName) => previousSnapshot.tables[tableName] === undefined
    );
    expect(addedTables).toEqual(["venue_tv_display"]);
    expect(Object.keys(snapshot.tables).toSorted()).toEqual(
      [...Object.keys(previousSnapshot.tables), ...addedTables].toSorted()
    );
    expect([...changedTables, ...addedTables].toSorted()).toEqual([
      "casting_job",
      "live_stream",
      "venue_tv_display",
      "video",
    ]);
  });
});

describe("0037 D1 bind budget", () => {
  // P3-0 is schema-only: apps/server/src/lib/media-context.ts (and its
  // MEDIA_ENRICHMENT_ID_CHUNK export) arrives in P3-1. Keep the spec value local
  // for now; P3-1 replaces this with `import { MEDIA_ENRICHMENT_ID_CHUNK }`
  // so this test also guards the exported chunk constant against the D1 budget.
  const MEDIA_ENRICHMENT_ID_CHUNK = 25;

  it("keeps single-row media inserts and enrichment chunks under the D1 budget", () => {
    expect(D1_SAFE_BIND_LIMIT).toBe(90);
    const counts = {
      castingJob: columnCount(castingJob),
      liveStream: columnCount(liveStream),
      venueTvDisplay: columnCount(venueTvDisplay),
      video: columnCount(video),
    };
    expect(counts).toEqual({
      // 0038 adds code, meetup_code, met_at, mode, presence_deadline_at,
      // raw_video_id and tip_cents. 0039 adds the cancel, trip fee,
      // dispatch hold, reminder and extension columns, plus
      // video.clip_suggestions_status.
      castingJob: 46,
      liveStream: 22,
      venueTvDisplay: 15,
      video: 37,
    });
    for (const columns of Object.values(counts)) {
      expect(columns).toBeLessThanOrEqual(D1_SAFE_BIND_LIMIT);
    }

    // Match-id enrichment: 25 ids + up to 5 status/literal filters.
    expect(MEDIA_ENRICHMENT_ID_CHUNK + 5).toBeLessThanOrEqual(
      D1_SAFE_BIND_LIMIT
    );
    // A future multi-row video insert may batch at most floor(90 / 37) = 2 rows.
    expect(Math.floor(D1_SAFE_BIND_LIMIT / counts.video)).toBe(2);
  });

  it("leaves the tables behind existing chunk constants untouched", () => {
    const counts = {
      eventMatch: columnCount(eventMatch),
      leaguePayment: columnCount(leaguePayment),
      leagueSession: columnCount(leagueSession),
      leagueSessionMatchup: columnCount(leagueSessionMatchup),
    };
    expect(counts).toEqual({
      eventMatch: 17,
      leaguePayment: 18,
      leagueSession: 21,
      leagueSessionMatchup: 36,
    });
  });
});
