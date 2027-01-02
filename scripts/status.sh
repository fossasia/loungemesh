#!/usr/bin/env bash
# Show git SHA, container health, latest backups, backup timer, and WebSocket checks.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ensure_docker "$@"
load_env
bkp_root="${BACKUP_DIR:-${ROOT}/backups}"

echo "==> Git"
echo "  current:  $(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
[[ -f "$PREV_SHA_FILE" ]] && echo "  previous: $(cut -c1-7 "$PREV_SHA_FILE")"

echo ""
echo "==> Containers"
docker compose ps

echo ""
echo "==> Latest backups (${bkp_root})"
for bucket in daily weekly pre-deploy manual; do
  latest=$(list_backups_desc "${bkp_root}/${bucket}" | head -1 || true)
  echo "  ${bucket}: ${latest:-none}"
done

if command -v systemctl >/dev/null 2>&1; then
  echo ""
  echo "==> Backup timer"
  systemctl list-timers loungemesh-backup.timer --no-pager 2>/dev/null || echo "  not installed"
fi

echo ""
verify_websockets
