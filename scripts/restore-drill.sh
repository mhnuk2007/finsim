#!/usr/bin/env bash
# Back up a FinSim database, or restore a backup on a clean host and compare the two.
# See docs/deployment-oracle-cloud.md, section 8.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.prod.yml}

usage() { echo "Usage: $0 backup|restore DIRECTORY" >&2; exit 2; }
fail() { echo "$*" >&2; exit 1; }
[[ $# == 2 ]] || usage
action=$1

# Runs in the database container, which knows its own user and database.
database() { docker compose exec -T postgres sh -c "$1"; }
query() { database 'psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }

# One line for each table (rows, and a sum over the content of every row), and for the journal
# of each run and currency. No sequences: they move on outside every snapshot.
inventory() {
  cat <<'SQL'
SET TimeZone = 'UTC';
SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) FROM %I t;',
              'table ' || tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SELECT 'journal ' || simulation_run_id, currency, count(DISTINCT journal_entry_id),
       sum(amount) FILTER (WHERE direction = 'DEBIT'), sum(amount) FILTER (WHERE direction = 'CREDIT')
FROM journal_postings GROUP BY simulation_run_id, currency ORDER BY 1, 2;
SQL
}

backup() {
  mkdir "$1"
  local target
  target=$(cd "$1" && pwd)
  trap "database 'rm -f /tmp/finsim.dump'" EXIT
  # The dump reads the snapshot of the transaction that counts, so both describe one moment
  # although the API goes on writing.
  {
    cat <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
SELECT 'taken ' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
\! umask 077 && pg_dump -Fc --snapshot="$SNAPSHOT" -U "$POSTGRES_USER" -f /tmp/finsim.dump "$POSTGRES_DB"
\if :SHELL_ERROR
  DO $$ BEGIN RAISE EXCEPTION 'pg_dump failed'; END $$;
\endif
SQL
    inventory
    echo 'COMMIT;'
  } | query > "$target/inventory.txt"
  docker compose cp postgres:/tmp/finsim.dump "$target/finsim.dump"
  git rev-parse HEAD > "$target/revision.txt"
  (cd "$target" && sha256sum finsim.dump inventory.txt revision.txt > SHA256SUMS)
  echo "Backup written to $target. Copy the whole directory to another host."
}

restore() {
  local source started taken entries before after
  source=$(cd "$1" && pwd)
  started=$(date +%s)
  (cd "$source" && sha256sum --check --quiet SHA256SUMS) || fail "The backup is damaged."
  [[ $(git rev-parse HEAD) == "$(<"$source/revision.txt")" ]] ||
    echo "Note: the backup was made at revision $(<"$source/revision.txt")." >&2

  docker compose up -d --wait postgres
  [[ $(query <<< "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") == 0 ]] ||
    fail "The database on this host has tables already. Restore into an empty volume."
  database 'pg_restore --exit-on-error --single-transaction --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    < "$source/finsim.dump"

  inventory | query | diff <(tail -n +2 "$source/inventory.txt") - ||
    fail "The restored database differs from the backup (< backup, > restored)."
  entries=$(query <<'SQL'
SELECT count(*) FROM (
  SELECT 1 FROM journal_postings GROUP BY journal_entry_id, currency
  HAVING sum(CASE direction WHEN 'DEBIT' THEN amount ELSE -amount END) <> 0) unbalanced;
SQL
  )
  [[ $entries == 0 ]] || fail "$entries journal entries do not balance."
  echo "The restored database matches the backup, and every journal entry balances."
  echo "Database restored after $(($(date +%s) - started)) s."

  before=$(query <<< 'SELECT active_run_id FROM simulation_state')
  docker compose up -d --build --wait
  after=$(query <<< "SELECT active_run_id FROM simulation_state WHERE lifecycle_status = 'ACTIVE'")
  [[ -n $after && $after != "$before" ]] || fail "The API did not begin a new run."
  taken=$(sed -n '1s/^taken //p' "$source/inventory.txt")
  echo "All services healthy after $(($(date +%s) - started)) s."
  echo "Run $before is history. The API began run $after."
  echo "Age of the backup when the restore began: $((started - $(date -d "$taken" +%s))) s (taken $taken)."
}

case $action in
  backup) backup "$2" ;;
  restore) restore "$2" ;;
  *) usage ;;
esac
