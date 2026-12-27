#!/usr/bin/env bash
# Deploy lock, Docker health polling, :prev image tagging, and rollback helpers.

LOCK_DIR="${ROOT}/.deploy-lock"
LOCK_FILE="${ROOT}/.deploy-lock.flock"
PREV_SHA_FILE="${ROOT}/.deploy-prev-sha"
LAST_BACKUP_FILE="${ROOT}/.deploy-last-backup"
LOCK_HELD=0

release_deploy_lock() {
  if [[ "$LOCK_HELD" -eq 1 ]]; then
    if [[ -d "$LOCK_DIR" && "$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)" == "$$" ]]; then
      rm -f "${LOCK_DIR}/pid" 2>/dev/null || true
      rmdir "$LOCK_DIR" 2>/dev/null || true
    fi
    LOCK_HELD=0
  fi
}

acquire_deploy_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$LOCK_FILE"
    if ! flock -n 9; then
      echo "ERROR: Another deploy is already running (${LOCK_FILE})."
      exit 1
    fi
    LOCK_HELD=1
    trap release_deploy_lock EXIT
    return 0
  fi
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "${LOCK_DIR}/pid"
    LOCK_HELD=1
    trap release_deploy_lock EXIT
  else
    echo "ERROR: Another deploy is already running (${LOCK_DIR})."
    echo "  If stale after a crash, remove it with: rm -rf ${LOCK_DIR}"
    exit 1
  fi
}

is_running() {
  docker compose ps --status running "$1" 2>/dev/null | grep -q "$1"
}

wait_for_health() {
  local service="$1" timeout="${2:-90}" elapsed=0 cid status
  echo "==> Waiting for ${service} (${timeout}s)..."
  while [[ "$elapsed" -lt "$timeout" ]]; do
    cid=$(docker compose ps -q "$service" 2>/dev/null || true)
    if [[ -n "$cid" ]]; then
      status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || echo "missing")
      if [[ "$status" == "healthy" ]]; then
        echo "  ${service}: healthy"; return 0
      fi
      if [[ "$status" == "running" ]] && ! docker inspect --format '{{if .State.Health}}yes{{end}}' "$cid" 2>/dev/null | grep -q yes; then
        echo "  ${service}: running"; return 0
      fi
      [[ "$status" == "exited" || "$status" == "dead" ]] && { echo "ERROR: ${service} ${status}"; return 1; }
    fi
    sleep 3
    elapsed=$((elapsed + 3))
  done
  echo "ERROR: Timed out waiting for ${service}"
  return 1
}

tag_prev_images() {
  local svc img cid running_img
  for pair in "loungemesh:loungemesh-app" "server:loungemesh-server"; do
    svc="${pair%%:*}"
    img="${pair#*:}"
    cid=$(docker compose ps -q "$svc" 2>/dev/null || true)
    running_img=""
    [[ -n "$cid" ]] && running_img=$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null || true)
    if [[ -n "$running_img" ]]; then
      docker tag "$running_img" "${img}:prev"
    elif docker image inspect "${img}:latest" >/dev/null 2>&1; then
      docker tag "${img}:latest" "${img}:prev"
    fi
  done
}

rollback_app() {
  echo "==> Rolling back loungemesh and server..."
  local restored=0
  for img in loungemesh-app loungemesh-server; do
    if docker image inspect "${img}:prev" >/dev/null 2>&1; then
      docker tag "${img}:prev" "${img}:latest"
      restored=1
    fi
  done

  if [[ -f "$PREV_SHA_FILE" ]]; then
    local prev_sha
    prev_sha=$(cat "$PREV_SHA_FILE")
    if [[ -n "$prev_sha" ]] && git cat-file -e "${prev_sha}^{commit}" 2>/dev/null; then
      if [[ "${ROLLBACK_FORCE:-0}" -eq 1 || -z "$(git status --porcelain)" ]]; then
        echo "==> Reverting working tree to ${prev_sha}"
        git reset --hard "$prev_sha"
      else
        echo "WARN: Working tree has uncommitted changes — skipping git reset to ${prev_sha}."
        echo "  Re-run with ROLLBACK_FORCE=1 to force."
      fi
    fi
  fi

  local rc=0
  if [[ "$restored" -eq 1 ]]; then
    docker compose up -d --no-build loungemesh server || rc=1
    wait_for_health server 90 || rc=1
    wait_for_health loungemesh 60 || rc=1
  else
    echo "WARN: No :prev images found to restore."
    rc=1
  fi

  if [[ -f "$LAST_BACKUP_FILE" ]]; then
    local bkp
    bkp=$(cat "$LAST_BACKUP_FILE")
    if [[ -n "$bkp" && -f "$bkp" ]]; then
      echo "DB was NOT auto-restored. To restore manually:"
      echo "  ./scripts/loungemesh.sh restore ${bkp}"
    fi
  fi
  return "$rc"
}
