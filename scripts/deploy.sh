#!/usr/bin/env bash
# Non-breaking deploy: lock, auto-IP, pre-deploy backup, cached build, selective up, healthchecks, auto-rollback.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/jitsi.sh"

AUTO_IP=0
NO_CACHE=0
SKIP_BACKUP=0
TARGET_REF=""
FORCE_FLAGS=""

for arg in "$@"; do
  case "$arg" in
    --auto-ip)         AUTO_IP=1 ;;
    --no-cache)        NO_CACHE=1 ;;
    --skip-backup)     SKIP_BACKUP=1 ;;
    --ref=*)           TARGET_REF="${arg#*=}" ;;
    --force|--rotate-passwords|--force-passwords) FORCE_FLAGS="$arg" ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

load_env --require
ensure_docker "$@"
acquire_deploy_lock

mode=$(detect_mode)

if [[ -n "${PREV_SHA:-}" ]]; then
  echo "$PREV_SHA" > "$PREV_SHA_FILE"
elif [[ -n "$(git rev-parse HEAD 2>/dev/null || true)" ]]; then
  git rev-parse HEAD > "$PREV_SHA_FILE"
fi
[[ -n "$TARGET_REF" ]] && echo "==> Deploying ref ${TARGET_REF} (previous: $(cat "$PREV_SHA_FILE" 2>/dev/null || echo 'none'))"

if [[ "$AUTO_IP" -eq 1 && "$mode" == "prod" ]]; then
  echo "==> Auto-detecting server public IP..."
  detected_ip=$(detect_public_ip)
  current_ip="${DOCKER_HOST_ADDRESS:-}"
  if [[ -z "$detected_ip" ]]; then
    echo "WARN: Could not detect public IP. Using existing DOCKER_HOST_ADDRESS=${current_ip}"
  elif [[ "$detected_ip" != "$current_ip" ]]; then
    echo "==> IP changed: ${current_ip:-unset} → ${detected_ip}"
    update_ip_in_env "$detected_ip"
    load_env
  else
    echo "==> Public IP unchanged: ${detected_ip}"
  fi
fi

merge_env "$mode"
load_env
validate_docker_host "$mode"

JITSI_DIRTY=0
WEB_DIRTY=0
regenerate_jvb_if_needed "$mode"
regenerate_web_if_needed

if [[ "$mode" == "prod" ]] && command -v systemctl >/dev/null 2>&1 && [[ ! -f /etc/systemd/system/loungemesh-backup.timer ]]; then
  bash "${ROOT}/scripts/install-backup-timer.sh" || true
fi

tag_prev_images

if [[ "$SKIP_BACKUP" -ne 1 ]]; then
  bash "${ROOT}/scripts/backup.sh" --type=pre-deploy --allow-missing
fi

build_flags=(--pull)
[[ "$NO_CACHE" -eq 1 ]] && build_flags+=(--no-cache)

echo "==> Building LoungeMesh SPA and backend server"
if ! docker compose build "${build_flags[@]}" loungemesh server; then
  echo "ERROR: Docker build failed — keeping existing containers running."
  exit 1
fi

echo "==> Applying service updates (non-breaking)"
if ! docker compose up -d --remove-orphans; then
  echo "ERROR: docker compose up failed."
  rollback_app
  exit 1
fi

if [[ "$JITSI_DIRTY" -eq 1 || "$WEB_DIRTY" -eq 1 ]]; then
  echo "==> Recreating Jitsi services due to config change"
  docker compose up -d --force-recreate jitsi-web jvb jicofo
fi

sync_jitsi_configs

if ! wait_for_health postgres 60 || \
   ! wait_for_health redis 60 || \
   ! wait_for_health server 90 || \
   ! wait_for_health loungemesh 60; then
  echo "ERROR: Post-deploy healthcheck failed."
  rollback_app
  exit 1
fi

echo ""
docker compose ps
echo ""
verify_websockets
