#!/usr/bin/env bash
# Restore a gzipped PostgreSQL backup safely (takes a pre-deploy safety backup first).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ASSUME_YES=0
BACKUP_FILE=""
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=1 ;;
    -*) echo "Unknown option: $arg"; exit 1 ;;
    *) BACKUP_FILE="$arg" ;;
  esac
done

[[ -n "$BACKUP_FILE" ]] || { echo "Usage: ./scripts/loungemesh.sh restore <backup.sql.gz> [--yes]"; exit 1; }
[[ -f "$BACKUP_FILE" ]] || { echo "ERROR: Backup file not found: ${BACKUP_FILE}"; exit 1; }
gzip -t "$BACKUP_FILE" || { echo "ERROR: Backup file is corrupted (gzip -t failed): ${BACKUP_FILE}"; exit 1; }
load_env --require
ensure_docker "$@"

if [[ "$ASSUME_YES" -ne 1 ]]; then
  echo "This will OVERWRITE database '${POSTGRES_DB:-loungemesh}' with: ${BACKUP_FILE}"
  read -r -p "Continue? [y/N] " ans
  [[ "$ans" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }
fi

acquire_deploy_lock

echo "==> Protecting selected archive before safety backup..."
protected_archive=$(mktemp "${TMPDIR:-/tmp}/loungemesh-restore.XXXXXX")
chmod 600 "$protected_archive"
cleanup() {
  rm -f "$protected_archive"
  release_deploy_lock
}
trap cleanup EXIT
cp "$BACKUP_FILE" "$protected_archive"

echo "==> Taking safety backup before restore..."
bash "${ROOT}/scripts/backup.sh" --type=pre-deploy

echo "==> Stopping server briefly during restore..."
if ! docker compose stop server; then
  echo "ERROR: Failed to stop server — aborting restore without modifying the database." >&2
  exit 1
fi

pg_user="${POSTGRES_USER:-loungemesh}"
pg_db="${POSTGRES_DB:-loungemesh}"

echo "==> Preparing clean public schema..."
if ! docker compose exec -T postgres psql -U "$pg_user" -d "$pg_db" -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"; then
  echo "ERROR: Failed to reset schema. The server container is currently STOPPED."
  exit 1
fi

echo "==> Restoring ${BACKUP_FILE}..."
if ! gunzip -c "$protected_archive" | docker compose exec -T postgres psql -U "$pg_user" -d "$pg_db" -v ON_ERROR_STOP=1; then
  echo "ERROR: Restore failed. The server container is currently STOPPED."
  echo "  Inspect the error above, fix or re-restore, then run: docker compose up -d server"
  exit 1
fi

echo "==> Restarting server..."
docker compose up -d server
wait_for_health server 90
echo "==> Restore complete."
