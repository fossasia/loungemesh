#!/usr/bin/env bash
# Create gzipped PostgreSQL backup with integrity check and retention (7 daily, 4 weekly, 5 pre-deploy).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

BACKUP_TYPE="daily"
ALLOW_MISSING=0
for arg in "$@"; do
  case "$arg" in
    --type=*) BACKUP_TYPE="${arg#*=}" ;;
    --allow-missing) ALLOW_MISSING=1 ;;
    daily|weekly|pre-deploy|manual) BACKUP_TYPE="$arg" ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

case "$BACKUP_TYPE" in
  daily|weekly|pre-deploy|manual) ;;
  *) echo "ERROR: Invalid backup type '${BACKUP_TYPE}' (use daily, weekly, pre-deploy, or manual)"; exit 1 ;;
esac

load_env --require
ensure_docker "$@"

if ! is_running postgres; then
  if [[ "$ALLOW_MISSING" -eq 1 ]]; then
    echo "WARN: postgres container is not running yet — skipping backup"
    exit 0
  fi
  echo "ERROR: postgres container is not running — cannot create backup" >&2
  exit 1
fi

umask 077
bkp_root="${BACKUP_DIR:-${ROOT}/backups}"
target_dir="${bkp_root}/${BACKUP_TYPE}"
mkdir -p "$target_dir"

ts=$(date -u +"%Y%m%d-%H%M%S")
final_file="${target_dir}/loungemesh-${BACKUP_TYPE}-${ts}-$$.sql.gz"
tmp_file=$(mktemp "${target_dir}/.loungemesh-${BACKUP_TYPE}.XXXXXX")
trap 'rm -f "$tmp_file"' EXIT
pg_user="${POSTGRES_USER:-loungemesh}"
pg_db="${POSTGRES_DB:-loungemesh}"

echo "==> Backing up PostgreSQL (${pg_db}) → ${final_file}"
if ! docker compose exec -T postgres pg_dump -U "$pg_user" -d "$pg_db" | gzip -9 > "$tmp_file"; then
  echo "ERROR: pg_dump failed"
  exit 1
fi
if ! gzip -t "$tmp_file"; then
  echo "ERROR: Backup integrity check failed (gzip -t)"
  exit 1
fi

chmod 600 "$tmp_file"
mv "$tmp_file" "$final_file"
echo "$final_file" > "$LAST_BACKUP_FILE"

if [[ "$BACKUP_TYPE" == "daily" && "$(date -u +%u)" -eq 7 ]]; then
  mkdir -p "${bkp_root}/weekly"
  cp "$final_file" "${bkp_root}/weekly/loungemesh-weekly-${ts}.sql.gz"
fi

prune() {
  local dir="$1" keep="$2" count=0 f
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    count=$((count + 1))
    if [[ "$count" -gt "$keep" ]]; then
      rm -f "$f"
    fi
  done < <(list_backups_desc "$dir")
}

prune "${bkp_root}/daily" 7
prune "${bkp_root}/weekly" 4
prune "${bkp_root}/pre-deploy" 5
echo "==> Backup complete: ${final_file}"
