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
ensure_docker

if [[ "$ASSUME_YES" -ne 1 ]]; then
  echo "This will OVERWRITE database '${POSTGRES_DB:-loungemesh}' with: ${BACKUP_FILE}"
  read -r -p "Continue? [y/N] " ans
  [[ "$ans" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }
fi

echo "==> Taking safety backup before restore..."
bash "${ROOT}/scripts/backup.sh" --type=pre-deploy

echo "==> Stopping server briefly during restore..."
docker compose stop server || true

echo "==> Restoring ${BACKUP_FILE}..."
if ! gunzip -c "$BACKUP_FILE" | docker compose exec -T postgres psql -U "${POSTGRES_USER:-loungemesh}" -d "${POSTGRES_DB:-loungemesh}" -v ON_ERROR_STOP=1; then
  echo "ERROR: Restore failed. The server container is currently STOPPED."
  echo "  Inspect the error above, fix or re-restore, then run: docker compose up -d server"
  exit 1
fi

echo "==> Restarting server..."
docker compose up -d server
wait_for_health server 90
echo "==> Restore complete."
