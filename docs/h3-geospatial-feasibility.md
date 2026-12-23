# H3 geospatial feasibility for caster and player search

**Status:** research / not implemented **Date:** 2026-10-29 **Scope:** Evaluate [Uber H3](https://github.com/uber/h3) as a geospatial index for RallyCasts caster discovery and player search on Cloudflare Workers + D1.

## Recommendation

**Technically feasible, but not worth adopting today.**

H3 runs directly in the Workers runtime through the official pure-JavaScript binding `h3-js` (no native addon, no WASM, ~64 KB gzip). It would give RallyCasts a clean way to do radius search, variable caster service areas, map clustering, and antimeridian-safe geometry. However:

1. The product does not have location-based caster or player search yet. The caster directory is a marketing page, the players page groups by state, and global search hard-codes `casters: []`.
2. The codebase already has a working bounding-box + haversine pattern with indexes on `user_profile(home_latitude, home_longitude)` and `caster_profile(base_latitude, base_longitude)`.
3. In local D1 benchmarks at 250,000 and 1,000,000 rows, H3 read 3-15x fewer rows but never produced a consistent latency win; at 25 miles it was roughly 1.1-1.8x slower at both sizes. H3 is a rows-read/cost optimization, not a latency win.
4. D1's 100-bound-parameter limit constrains how many H3 cells a query can pass. Resolutions 3 and 4 are the practical choices; a 250-mile res-3 ring is already 91 cells plus 6 distance parameters (97 of 100).

The sensible sequence is: ship location search with the existing bounding-box + haversine helpers first, then add H3 only when the feature is real and the data or coverage requirements justify a derived index. If location discovery is already scheduled, adding the two derived cell columns at that time is cheap; the expensive part (coverage table, backfill, recompute) should wait for real caster volume.

## What was tested

| Area | Result |
| --- | --- |
| Runtime compatibility | `h3-js@4.5.0` imports and runs in `workerd` (Cloudflare's runtime) via `@cloudflare/vitest-pool-workers` and a direct `workerd` binary |
| Binding type | Pure JavaScript transpiled from the C core with Emscripten; no `.wasm`, no native Node addon, no `nodejs_compat` requirement |
| Bundle cost | +221.55 KB minified / +63.75 KB gzip for a minimal Worker importing `h3-js` |
| License / maintenance | Apache-2.0; 4.5.0 published 2026-07-01; ~1.9M weekly npm downloads |
| D1 compatibility | Works as a normal indexed `TEXT` column; 100-parameter limit confirmed |
| Correctness | H3 res-4 prefilter returned the exact same result set as the bounding-box query for 25- and 100-mile searches in all five test cities |
| Edge cases | Antimeridian cells resolve correctly; pentagon disks return fewer cells as expected |
| Scale | Benchmarked at 250,000 and 1,000,000 synthetic caster rows in local D1 |

`h3-js` is Apache-2.0; retain its NOTICE/license in distributed builds.

## Current RallyCasts state

### Schema

- `user_profile` stores `home_latitude`, `home_longitude`, `home_city`, `home_state`, and has `user_profile_home_location_idx` on the lat/lng pair.
- `caster_profile` stores `base_latitude`, `base_longitude`, `service_radius_miles` (1-250), and has `caster_profile_location_idx` on the lat/lng pair.
- `venue` stores `latitude`, `longitude`, city/state, and has `venue_location_idx` and `venue_city_state_idx`.
- `event` and `caster_availability` also carry optional coordinates.

### Existing geo code

`apps/server/src/lib/geo.ts` already provides:

- `haversineDistance`
- `getBoundingBox`
- `locationBounds` (lat/lng range predicates)
- `byDistance`, `withinRadius`

`apps/server/src/routes/venues.ts` uses an inline SQL haversine expression and `apps/server/src/routes/trending.ts` uses bounding boxes plus haversine. The pattern is established and tested. The same trade-offs apply to nearby venues, events, and trending content, not just casters and players.

### Product gaps

- `GET /api/v1/casters` returns up to 50 active casters with no location filter and does not return the caster's coordinates.
- `GET /api/v1/players` searches name, username, and `home_city` as text; it accepts no lat/lng or radius.
- The players web page's "Near You" section is filtered by **state**, not distance.
- `GET /api/v1/search` returns `casters: []` unconditionally.

So H3 would not replace an existing search implementation. It would be new infrastructure for a feature that still needs product definition.

### What H3 does not solve

- **Text relevance:** name, username, bio, and skill-level matching still need `LIKE`, FTS5, or embeddings. H3 only narrows by location.
- **Semantic similarity:** an H3 cell is a filter, not an embedding. It can sit alongside Vectorize metadata, but it does not rank by meaning.
- **Availability and time:** `caster_availability` is a time-window problem; H3 is orthogonal.
- **Ranking:** cell membership is not a score. Distance, price, rating, availability, and quality still need application logic.
- **Privacy:** res-3/4 cells are coarse, but they are still location data. Keep precise home coordinates out of searchable text and vector metadata, consistent with `docs/AI_SEARCH_AND_FEEDS.md`.

### Casters vs players

- **Casters:** location is intrinsic to the product (a 1-250 mile service radius). H3's coverage-table pattern is the strongest fit here, but only once location-based booking/discovery exists.
- **Players:** location is a filter on top of text, skill, and semantic search. H3 does not improve relevance; a bounding-box + haversine "near me" filter is enough for the first version.

## Cloudflare compatibility

### Runtime

`h3-js` is the official JavaScript binding. Its `dist/h3-js.es.js` is a single Emscripten-generated JavaScript module; it contains no `WebAssembly` references and no Node built-ins. It loaded and executed in `workerd` without flags.

The C library is not directly usable in Workers; the supported path is the official JavaScript binding, which exposes the same API surface (cell indexing, `gridDisk`, `polygonToCells`, `cellToBoundary`, hierarchy functions, etc.). Native Node bindings and the Rust `h3o` crate are not usable without a custom WASM build, and there is no official Workers-specific binding. `h3-js` is the practical Cloudflare path. Use the v4 API; the `h3-js/legacy` wrapper exists only for v3 migrations.

Measured inside `workerd`: about 1.05 million `latLngToCell` conversions per second (~1 µs each) and ~58 µs for a 271-cell `gridDisk` (res 6, k=9). Per-request CPU cost is negligible compared with D1 I/O and well inside Workers CPU limits.

The same package is browser-compatible, so map clustering or client-side cell display could reuse it in the web/Expo apps, at the same ~64 KB gzip cost per client bundle.

### Bundle and startup

A minimal Worker with `import { latLngToCell, gridDisk } from "h3-js"` bundled to:

```
221.55 KB minified
 63.75 KB gzip
```

(The package's unminified ESM file is ~538 KB / ~97 KB gzip. The Worker limit is 64 MiB uncompressed, so either form is fine; the minified number is the realistic production impact.)

That is well within Workers limits (64 MiB uncompressed worker size, 1 second startup). For comparison, the same baseline Worker without H3 was 69 bytes. The dependency is a single module, so it is not tree-shaken down to the few functions used. A Worker that already bundles Hono, Drizzle, Zod, and auth will see a smaller relative increase, but the absolute ~64 KB gzip is the relevant number.

### Operational surface

- No new Cloudflare product or binding.
- No separate service to deploy.
- No C toolchain, native build, or container.
- No additional Cloudflare spend; the costs are bundle size, implementation time, and maintaining derived cell/coverage data.
- Data can be backfilled and recomputed entirely in the Worker.

## D1 integration constraints

### Bound parameters

D1 allows **100 bound parameters per query**. A k-ring is passed as an `IN` list, so the number of cells plus any distance/filter parameters must stay under 100. The local D1 error is explicit:

```
D1_ERROR: too many SQL variables at offset 249: SQLITE_ERROR
```

for a 169-cell res-5 disk (50-mile search).

### Practical resolutions

Cell counts below are the minimum `gridDisk` radius that covers the full circle at five US latitudes including Anchorage (conservative, not the theoretical minimum):

| H3 res | Avg edge | Avg area   | 25 mi         | 100 mi       | 250 mi       |
| ------ | -------- | ---------- | ------------- | ------------ | ------------ |
| 2      | 182.5 km | 86,802 km² | 7 cells (k=1) | 7 (k=1)      | 19 (k=2)     |
| 3      | 69.0 km  | 12,393 km² | 7 (k=1)       | 19 (k=2)     | 91 (k=5)     |
| 4      | 26.1 km  | 1,770 km²  | 19 (k=2)      | 91 (k=5)     | 469 (k=12)   |
| 5      | 9.9 km   | 253 km²    | 61 (k=4)      | 469 (k=12)   | 2,977 (k=31) |
| 6      | 3.7 km   | 36 km²     | 271 (k=9)     | 3,169 (k=32) | too many     |

The usable envelope for a single `IN` query is therefore:

- **Res 4** for radii up to ~100 miles (91 cells).
- **Res 3** for radii up to 250 miles (91 cells, 97 total parameters with the haversine expression).
- Res 5 only for short radii (25 miles = 61 cells); res 6+ exceeds the limit.

A 250-mile res-3 query has only 3 parameters of headroom. Adding more than three status/skill/name filter parameters would exceed 100. This is the strongest argument for a precomputed coverage table if caster service-radius search becomes a core feature.

### Storing the cell

H3 indexes are 64-bit values. JavaScript numbers lose precision above 2^53 and the D1 Worker API does not support `BigInt`, so the cell must be stored as **`TEXT`** (the 15-character hex string returned by `h3-js`). Do not store it as `INTEGER` or a JavaScript `number`.

The lat/lng columns remain the source of truth. The H3 cell is a derived, index-only value and must never be the final distance decision; always refine with haversine. Encode the resolution in the column name (`h3_r3`, `h3_r4`) and pin the `h3-js` version so a future upgrade or resolution change is explicit. `h3-js` returns variable-length hex strings (leading zeroes are not padded), so equality/`IN` queries are safe but lexicographic range queries would need fixed-width padding.

### Two query patterns

**A. Ring query (fixed radius)**

```ts
const cells = gridDisk(latLngToCell(lat, lng, 4), 2); // 25 mi, 19 cells
const placeholders = cells.map(() => "?").join(",");

await db
  .prepare(
    `
  SELECT id FROM caster
  WHERE h3_r4 IN (${placeholders})
    AND /* inline haversine expression from lib/geo.ts */ <= ?
`
  )
  .bind(...cells, lat, lng, radiusMiles)
  .all();
```

**B. Precomputed coverage table (variable service radius)**

For each caster, store every res-3 cell touched by their service circle:

```
caster_coverage(caster_user_id TEXT, h3_r3 TEXT)
INDEX caster_coverage_cell_idx ON caster_coverage(h3_r3)
```

Then a query is a single-cell lookup:

```sql
SELECT caster_user_id
FROM caster_coverage
WHERE h3_r3 = ?
```

and the exact distance is applied afterward. At res 3, a 5-250 mile service circle averages ~13.3 cells (sampled over 200 radii). At 250,000 casters that is roughly **3.3 million coverage rows** — manageable in D1 storage, but a real write/backfill cost and a recompute whenever a caster changes location or radius. At res 4 it would be ~23.4 million rows; at res 5, ~164 million. Res 3 is the only practical coverage resolution at this scale.

The coverage table is the design that makes H3 genuinely attractive for casters: it turns variable-radius matching into one indexed lookup with one bound parameter, avoiding both the 100-parameter ceiling and the false-positive cost of a max-radius ring. The lookup is one index probe, but a dense res-3 cell can still contain many coverage rows; the exact distance filter and result limit remain necessary.

## Benchmark: 250,000 rows

**Setup:** local D1 through `workerd`/Miniflare, 250,000 synthetic casters distributed uniformly over the contiguous US, 25 warm runs per query, five city centers (San Francisco, Denver, Miami, Seattle, Chicago). `rowsRead` is the D1 `meta.rows_read` value, which is the metric D1 bills.

| Query | Bounding box + haversine | H3 ring + haversine | Rows read (bbox → H3) |
| --- | --- | --- | --- |
| 25 mi, San Francisco | 0.56 ms / 85 matches | 0.80 ms / 85 matches (19 cells) | 7,513 → 693 |
| 25 mi, Denver | 0.56 ms / 119 | 0.84 ms / 119 (19) | 7,631 → 755 |
| 25 mi, Miami | 0.52 ms / 82 | 0.68 ms / 82 (19) | 7,531 → 553 |
| 25 mi, Seattle | 0.56 ms / 95 | 0.76 ms / 95 (19) | 7,601 → 658 |
| 25 mi, Chicago | 0.52 ms / 84 | 0.92 ms / 84 (19) | 7,541 → 663 |
| 100 mi, San Francisco | 3.76 ms / 1,451 | 4.24 ms / 1,451 (91) | 30,026 → 2,930 |
| 100 mi, Denver | 3.92 ms / 1,569 | 4.80 ms / 1,569 (91) | 30,359 → 3,530 |
| 100 mi, Miami | 2.96 ms / 1,160 | 2.68 ms / 1,160 (91) | 23,287 → 2,096 |
| 100 mi, Seattle | 3.96 ms / 1,598 | 3.56 ms / 1,598 (91) | 29,508 → 2,559 |
| 100 mi, Chicago | 4.72 ms / 1,508 | 4.44 ms / 1,508 (91) | 30,109 → 3,340 |
| 250 mi, San Francisco | 15.24 ms / 6,898 | 20.08 ms / 6,898 (91 res-3) | 75,544 → 15,304 |
| 250 mi, Denver | 20.04 ms / 9,665 | 30.56 ms / 9,665 (91) | 75,315 → 23,489 |
| 250 mi, Miami | 11.28 ms / 5,430 | 14.44 ms / 5,430 (91) | 46,005 → 10,419 |
| 250 mi, Seattle | 11.80 ms / 5,581 | 13.32 ms / 5,581 (91) | 52,162 → 8,988 |
| 250 mi, Chicago | 20.92 ms / 10,075 | 29.76 ms / 10,075 (91) | 75,342 → 22,716 |

**Variable caster service radius** (max 250 mi, then `distance <= service_radius_miles`):

| Strategy                | Time     | Matches | Rows read |
| ----------------------- | -------- | ------- | --------- |
| Bounding box 250 mi     | 14.28 ms | 2,558   | 75,544    |
| H3 res-3 ring, 91 cells | 18.56 ms | 2,558   | 15,304    |

**Combined geo + name filter** (25 mi, `display_name LIKE '%Smith%'`):

| Strategy      | Time    | Matches | Rows read |
| ------------- | ------- | ------- | --------- |
| Bounding box  | 0.52 ms | 10      | 7,513     |
| H3 res-4 ring | 0.72 ms | 10      | 693       |

### Interpretation

- H3 reduces rows read by roughly **5-11x at 25/100 miles and 3-5x at 250 miles**, which matters for D1 billing and for very large tables.
- At 250,000 rows it does **not** reduce latency. The bounding-box query scans a contiguous slice of the `(base_lat, base_lng)` index, which is cheap; the H3 `IN` list does 19-91 separate index lookups and random row accesses. The haversine evaluation on the smaller candidate set does not make up the difference. `EXPLAIN QUERY PLAN` confirms the shapes: `SEARCH caster USING INDEX caster_bbox_idx (base_lat>? AND base_lat<?)` versus `SEARCH caster USING INDEX caster_h3_r4_idx (h3_r4=?)`.
- The 100-mile results are mixed (some cities favor H3, others the bounding box), which is consistent with noise plus data-density variation. There is no reliable latency win at this scale. Sub-millisecond timings are near the local timer resolution; the 1M results below are the more reliable latency comparison.
- H3 is therefore a **cost/scalability** optimization, not a faster search at RallyCasts' current size.

## Benchmark: 1,000,000 rows

The same harness at 1,000,000 rows, run twice (seeding took 168-180 seconds locally; a clean rerun with a 300-second timeout passed). The goal was to find whether a latency crossover exists once the bounding-box scan becomes large enough for the haversine cost to dominate.

| Radius | Bounding box (two runs) | H3 ring (two runs) | H3 / bbox | Rows read reduction |
| --- | --- | --- | --- | --- |
| 25 mi | 2.1-3.6 ms | 2.6-4.2 ms | 1.14-1.83x slower | 10.5-15.2x |
| 100 mi | 12.2-18.7 ms | 11.7-21.2 ms | 0.91-1.19x (mixed) | 8.8-12.4x |
| 250 mi | 46.8-132.7 ms | 57.1-144.2 ms | 0.71-1.60x (mixed) | 3.2-5.8x |

Run-to-run variance is significant at 250 miles. San Francisco's bounding-box query measured 132.7 ms in one run and 65.0 ms in the next, while its H3 query measured 93.6 ms and 90.1 ms. The city-level ordering is not stable, so the defensible conclusion is not "H3 wins in city X"; it is that H3 does not consistently beat the bounding box, while it consistently reads fewer rows.

### Interpretation at 1M rows

- H3 still reduces rows read by 3-15x, so the billing benefit grows with table size.
- There is still no consistent latency win. H3 is slower for every 25-mile query, mixed at 100 miles, and noisy/mixed at 250 miles.
- The reason is structural: the bounding-box query scans a contiguous lat slice, while the H3 `IN` list performs 19-91 separate index lookups and random row accesses. At large radii the H3 candidate set is still tens of thousands of rows, so the lookup overhead does not disappear.
- Conclusion: H3 is a **rows-read/cost optimization**, not a latency optimization, even at 1M rows. It becomes interesting when D1 rows-read billing is material (millions of location searches per month) or when the coverage-table pattern turns caster search into a single-cell lookup.

## Correctness and edge cases

- **Exact set equality:** for 25- and 100-mile searches in all five cities, the res-4 H3 prefilter plus haversine returned exactly the same IDs as the bounding-box plus haversine query (85/119/82/95/84 at 25 mi; 1,451/1,569/1,160/1,598/1,508 at 100 mi).
- **Pentagons:** `getPentagons(3)` returns 12 cells; a res-3 pentagon disk with `k=2` returns 16 cells instead of the usual 19. Code that assumes a full ring must not rely on `gridDisk(...).length === 1 + 3k(k+1)`.
- **Antimeridian:** `latLngToCell(0, 179.999, 3)` and `latLngToCell(0, -179.999, 3)` resolve to the same cell (`837eb5fffffffff`), and `gridDisk(..., 1)` returns 7 cells for both. H3 handles the wrap; a naive longitude bounding box does not.
- **High latitudes:** the 25/100/250-mile cell counts above were validated at 61°N (Anchorage) as well as the lower-48 cities. H3 avoids the longitude-wrap and `cos(lat)` scaling problems of a naive lat/lng box, though cell area is not constant.

## Cost analysis

D1 Workers Paid includes 25 billion rows read per month, then $0.001 per million rows. Using the 1,000,000-row measurements (the more forward-looking case):

| Workload (1M-row table) | Bounding box rows/month | H3 rows/month | Approx. overage difference |
| --- | --- | --- | --- |
| 1M 25-mi searches | 30.3B | 2.7B | ~$5/month saved |
| 10M 25-mi searches | 303B | 27B | ~$276/month saved |
| 1M 250-mi searches | 300B | 60B | ~$240/month saved |
| 10M 250-mi searches | 3.0T | 600B | ~$2,400/month saved |

At 250,000 rows the savings are roughly one quarter of these numbers. They only become meaningful at millions of location searches per month, which is far beyond the current product stage. At 0 users, the cost argument is irrelevant.

## Alternatives considered

| Option | Assessment |
| --- | --- |
| **Keep bounding box + haversine** | Simplest; already implemented and indexed; adequate at 250k and 1M rows in this benchmark. Recommended for the first location-search release. |
| **Geohash** | Smaller dependency and string-prefix queries, but radius/neighbor logic is more error-prone and cells are less uniform. H3 is the better fit if a geo index is added. |
| **SQLite R\*Tree** | Not available in D1. D1 documents FTS5, JSON, and math extensions; R\*Tree is not among the supported virtual tables. |
| **Vectorize metadata filter** | Viable complement for semantic + geo search: store `h3_r3` as vector metadata and filter with `$in`. Vectorize filters must be <2,048 bytes; 91 res-3 cells serialize to ~1,657 bytes and fit, while 469 res-4 cells (~8,461 bytes) do not. Metadata indexes must exist before vectors are inserted. |
| **Postgres/PostGIS via Hyperdrive** | Correct long-term geospatial database, but a much larger architectural change than this feature warrants. |

### If the app moves to Postgres

If Postgres is the production target, use **PostGIS** as the primary geo index and skip H3 for caster/player search:

- Store `geography(Point, 4326)` on profiles, casters, and venues, with GiST indexes.
- Variable caster service radii become a spatial join: `ST_DWithin(caster.base_geog, :point, caster.service_radius_miles * 1609.34)`. No coverage table, no 100-parameter ceiling, no `h3-js` bundle.
- `ST_Distance` handles ordering and `ST_Buffer` handles service-area polygons.
- H3 remains optional for hex binning, map tiles, or analytics. `h3-pg` exists (now under the PostGIS umbrella) but is an extension, so managed-provider support varies; PostGIS is the safer default.

Decide the database before building location search. Building the D1/H3 path and then migrating to PostGIS would throw away the geo work.

## If/when to revisit

Adopt H3 when at least two of these become true:

1. Location-based discovery is a shipped, core flow (not a state-level section).
2. Caster service-radius matching is a real requirement and the max-radius ring plus haversine is insufficient or too parameter-constrained.
3. Location-filtered tables reach several million rows and D1 rows-read costs become material (millions of searches/month), or variable caster service radii require the single-cell coverage-table lookup.
4. The product needs map clustering, multi-resolution tiles, or global coverage including the antimeridian and high latitudes.
5. Semantic search needs a geo prefilter in Vectorize (H3 cell as metadata).

If those hold, the low-risk implementation is:

1. Add `h3_r3` and `h3_r4` `TEXT` columns to the location-bearing tables, with indexes. Keep lat/lng as the source of truth.
2. Compute cells in the application on create/update; add a one-time backfill job (no SQL trigger can call `h3-js`).
3. Use res 4 for fixed radii up to ~100 miles and res 3 for up to 250 miles.
4. For casters, prefer the `caster_coverage` table at res 3 over max-radius rings once variable service areas are core. Generate coverage rows in a queue/backfill job, not synchronously on every profile save.
5. Always refine with haversine and test exact set equality against the existing bounding-box query, plus pentagon, antimeridian, and high-latitude cases.
6. Keep the total bound parameters under 100, including distance and filter parameters.

## Appendix: methodology and caveats

- **Runtime:** local `workerd` via `@cloudflare/vitest-pool-workers@0.22.0` and `vitest@4.1.11`; direct `workerd` binary for the import smoke test.
- **Library:** `h3-js@4.5.0` (H3 core 4.5.0), installed in an isolated temp directory; no RallyCasts application code or dependencies were modified.
- **Dataset:** synthetic casters distributed uniformly over the contiguous US (lat 25-49, lng -124 to -67), deterministic PRNG. This under-represents dense metro clustering; a dense cluster makes H3's rows-read advantage smaller because the result set itself dominates.
- **Timing:** 25 warm runs per query at 250k rows and 10 at 1M rows; `performance.now()` around sequential D1 calls; reported as average. Local SQLite timings are not remote D1 latency, but `meta.rows_read` is the same metric D1 bills. The 1M benchmark was run twice: the first run exceeded the default 120-second test timeout during seeding but completed, and a clean rerun with a 300-second timeout passed. The ranges in the 1M table span both runs.
- **Math functions:** local D1 rejected `POWER()`, so the benchmark haversine uses multiplication instead of `POWER(x, 2)`. This does not affect the H3 comparison.
- **Coverage estimate:** 200 radii sampled from 5-250 miles around San Francisco; actual coverage rows depend on the radius distribution and location.
- **Bundle size:** Bun bundler, `--minify --target=browser`, minimal Worker entry; gzip via `gzip -c`.
