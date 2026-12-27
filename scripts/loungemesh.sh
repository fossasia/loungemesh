#!/usr/bin/env bash
# LoungeMesh CLI dispatcher — delegates each task to a small focused script in scripts/.
#
# COMMANDS
#   dev                  Set up local .env (auto-detects LAN IP)        -> scripts/dev.sh
#   deploy               Non-breaking deploy with backup & rollback     -> scripts/deploy.sh
#   bootstrap            First-time Linux server setup                  -> scripts/bootstrap.sh
#   fix-jvb              Repair JVB advertised public IP                -> scripts/fix-jvb.sh
#   backup               Create gzipped PostgreSQL backup               -> scripts/backup.sh
#   restore <file>       Restore a PostgreSQL backup safely             -> scripts/restore.sh
#   rollback             Roll back app to :prev images & git commit     -> (inline)
#   status               Show git SHA, health, backups, timer status    -> scripts/status.sh
#   install-backup-timer Install daily systemd backup timer (03:15 UTC) -> scripts/install-backup-timer.sh
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMMAND="${1:-dev}"
shift || true

case "$COMMAND" in
  dev)                  exec bash "${DIR}/dev.sh" "$@" ;;
  deploy)               exec bash "${DIR}/deploy.sh" "$@" ;;
  bootstrap)            exec bash "${DIR}/bootstrap.sh" "$@" ;;
  fix-jvb)              exec bash "${DIR}/fix-jvb.sh" "$@" ;;
  backup)               exec bash "${DIR}/backup.sh" "$@" ;;
  restore)              exec bash "${DIR}/restore.sh" "$@" ;;
  rollback)             source "${DIR}/lib.sh"; ensure_docker rollback; acquire_deploy_lock; rollback_app ;;
  status)               exec bash "${DIR}/status.sh" "$@" ;;
  install-backup-timer) exec bash "${DIR}/install-backup-timer.sh" "$@" ;;
  help|-h|--help)       sed -n '2,13p' "${BASH_SOURCE[0]}" ;;
  *)
    echo "Unknown command: ${COMMAND}"
    echo "Run: ./scripts/loungemesh.sh help"
    exit 1
    ;;
esac
