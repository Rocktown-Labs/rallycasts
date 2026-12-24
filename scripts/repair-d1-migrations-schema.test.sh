#!/usr/bin/env bash
# Proves repair-d1-migrations-schema.sh never pre-seeds a migration that is
# present in packages/db/src/migrations but absent from the checked-in
# baseline manifest.
#
# Run from anywhere: bash scripts/repair-d1-migrations-schema.test.sh
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEST_DIR="$(mktemp -d "${TMPDIR:-/tmp}/d1-repair-test.XXXXXX")"
CONFIG="$TEST_DIR/wrangler-test.jsonc"
DB="repair-baseline-test-db"
PASS=0
FAIL=0

cleanup() {
  rm -rf "$TEST_DIR"
  if [ -n "${FIXTURE_FILE:-}" ]; then
    rm -f "$FIXTURE_FILE"
  fi
}
trap cleanup EXIT

cat > "$CONFIG" <<EOF
{
  "name": "repair-baseline-test",
  "compatibility_date": "2026-06-16",
  "d1_databases": [
    { "binding": "DB", "database_name": "$DB", "database_id": "local-test" }
  ]
}
EOF

sq() {
  (cd "$REPO_ROOT/apps/server" && \
    bun x wrangler d1 execute "$DB" --local --config "$CONFIG" --command "$1" --json 2>/dev/null)
}

check() { # $1 label, $2 actual
  if [ "$2" = "1" ]; then
    PASS=$((PASS + 1)); echo "PASS: $1"
  else
    FAIL=$((FAIL + 1)); echo "FAIL: $1 (got '$2')"
  fi
}

BASELINE_STEMS="$(grep -vE '^[[:space:]]*(#|$)' "$REPO_ROOT/scripts/d1-migrations-baseline.txt")"
BASELINE_COUNT="$(printf '%s\n' "$BASELINE_STEMS" | wc -l | tr -d ' ')"

# Every manifest stem must point at a real migration file.
while IFS= read -r stem; do
  if [ ! -f "$REPO_ROOT/packages/db/src/migrations/$stem.sql" ]; then
    echo "FAIL: baseline manifest entry has no migration file: $stem.sql"
    exit 1
  fi
done <<< "$BASELINE_STEMS"

# A migration that exists in the repo but is NOT in the baseline manifest.
# Derived dynamically so the test keeps working once the newest migration is
# verified in production and added to the baseline.
NEW_STEM="$(ls "$REPO_ROOT/packages/db/src/migrations/"*.sql \
  | xargs -n1 basename | sed 's/\.sql$//' \
  | grep -vxF -f <(printf '%s\n' "$BASELINE_STEMS") | tail -n1)"
if [ -z "$NEW_STEM" ]; then
  # Every repo migration is already recorded in the baseline. Materialize a
  # temporary fixture migration so a regression where the repair script starts
  # scanning the migrations directory actually records it and fails the check.
  NEW_STEM="9999_unseeded_test_fixture"
  FIXTURE_FILE="$REPO_ROOT/packages/db/src/migrations/$NEW_STEM.sql"
  printf -- '-- test fixture: must stay unrecorded\nSELECT 1;\n' > "$FIXTURE_FILE"
fi
echo "Unseeded sample migration: $NEW_STEM"

echo "== Corrupted, empty d1_migrations with new migration present in repo =="
sq "CREATE TABLE d1_migrations (id TEXT PRIMARY KEY, name TEXT, applied_at TIMESTAMP);" >/dev/null
if ! (cd "$REPO_ROOT" && WRANGLER_CONFIG="$CONFIG" bash scripts/repair-d1-migrations-schema.sh --local "$DB" >/dev/null 2>&1); then
  echo "FAIL: repair script exited non-zero"
  exit 1
fi

check "seeded exactly the baseline manifest ($BASELINE_COUNT rows)" \
  "$(sq "SELECT COUNT(*) = $BASELINE_COUNT AS ok FROM d1_migrations;" | jq -r '.[0].results[0].ok')"
check "every baseline stem is recorded with .sql" \
  "$(sq "SELECT COUNT(*) = $BASELINE_COUNT AS ok FROM d1_migrations WHERE name IN ($(printf "'%s.sql'," $BASELINE_STEMS | sed 's/,$//'));" | jq -r '.[0].results[0].ok')"
check "new migration $NEW_STEM was NOT marked applied" \
  "$(sq "SELECT COUNT(*) = 0 AS ok FROM d1_migrations WHERE name LIKE '$NEW_STEM%';" | jq -r '.[0].results[0].ok')"
check "backup table was dropped" \
  "$(sq "SELECT COUNT(*) = 0 AS ok FROM sqlite_master WHERE name = 'd1_migrations_backup';" | jq -r '.[0].results[0].ok')"
check "d1_migrations has wrangler-compatible schema" \
  "$(sq "SELECT sql LIKE '%INTEGER PRIMARY KEY AUTOINCREMENT%' AS ok FROM sqlite_master WHERE name = 'd1_migrations';" | jq -r '.[0].results[0].ok')"

echo
echo "Passed: $PASS, Failed: $FAIL"
[ "$FAIL" = "0" ]
