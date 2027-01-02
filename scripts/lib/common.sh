#!/usr/bin/env bash
# Core environment, path, and dependency helpers.

SCRIPT_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 1

SUDO=""
[[ "$(uname)" != "Darwin" ]] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"

strip_proto() { echo "${1#https://}" | sed 's|^http://||' | sed 's|/$||'; }

ensure_node() {
  command -v node >/dev/null 2>&1 && return 0
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get install -y nodejs npm
  else
    echo "ERROR: Node.js is required (https://nodejs.org)"
    exit 1
  fi
}

ensure_docker() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && return 0
  if [[ "${LOUNGEMESH_DOCKER_REEXEC:-}" != 1 ]] && id -nG "$USER" 2>/dev/null | grep -qw docker; then
    local escaped_args=""
    for arg in "$@"; do
      escaped_args+=" $(printf '%q' "$arg")"
    done
    export LOUNGEMESH_DOCKER_REEXEC=1
    exec sg docker -c "cd $(printf '%q' "$ROOT") && LOUNGEMESH_DOCKER_REEXEC=1 bash $(printf '%q' "$SCRIPT_PATH")${escaped_args}"
  fi
  echo "Docker permission denied. Run: sudo usermod -aG docker \$USER && newgrp docker"
  exit 1
}

load_env() {
  if [[ "${1:-}" == "--require" && ! -f .env ]]; then
    echo "Missing .env — run: ./scripts/loungemesh.sh dev (or bootstrap)"
    exit 1
  fi
  [[ -f .env ]] || return 0
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" != *=* ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    key="${key#"${key%%[![:space:]]*}"}"
    key="${key%"${key##*[![:space:]]}"}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" == *" #"* ]]; then
      val="${val%% #*}"
      val="${val%"${val##*[![:space:]]}"}"
    fi
    export "${key}=${val}"
  done < .env
}

set_env_var() {
  local key="$1" val="$2" tmp=".env.tmp.$$"
  umask 077
  if [[ -f .env ]]; then
    awk -v k="$key" '
      {
        s = $0
        sub(/^[[:space:]]*#?[[:space:]]*/, "", s)
        idx = index(s, "=")
        if (idx > 0 && substr(s, 1, idx - 1) == k) next
        print
      }
    ' .env > "$tmp"
  else
    : > "$tmp"
  fi
  printf '%s=%s\n' "$key" "$val" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" .env
}

list_backups_desc() {
  local dir="$1"
  [[ -d "$dir" ]] || return 0
  shopt -s nullglob
  local files=("${dir}"/loungemesh-*.sql.gz)
  shopt -u nullglob
  [[ "${#files[@]}" -gt 0 ]] && printf '%s\n' "${files[@]}" | sort -r || true
}

merge_env() {
  local mode="$1"; shift
  ensure_node
  if [[ "$mode" == "prod" ]]; then
    echo "==> Merging .env from env.example (production, passwords unchanged)"
    local extra=(--from-env "$@")
    [[ -n "${PUBLIC_IP:-}" ]] && extra+=(--public-ip="$PUBLIC_IP")
    [[ -n "${APP_HOST:-}" ]] && extra+=(--app-host="$(strip_proto "$APP_HOST")")
    [[ -n "${FORCE_FLAGS:-}" ]] && extra+=("$FORCE_FLAGS")
    node scripts/setup-env.mjs production "${extra[@]}"
  else
    echo "==> Merging .env from env.example (development)"
    node scripts/setup-env.mjs development "$@"
  fi
}
