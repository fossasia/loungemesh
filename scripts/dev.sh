#!/usr/bin/env bash
# Set up local .env and auto-detect LAN IP.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

FORCE_FLAGS=""
for arg in "$@"; do
  case "$arg" in
    --force|--rotate-passwords) FORCE_FLAGS="$arg" ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

echo "==> LoungeMesh local dev setup"
ensure_node
node scripts/setup-env.mjs development $FORCE_FLAGS

load_env
current_ip="${DOCKER_HOST_ADDRESS:-}"
lan_ip=$(detect_lan_ip)

if [[ -z "$lan_ip" ]]; then
  echo "${current_ip:+==> DOCKER_HOST_ADDRESS retained: ${current_ip}}"
  [[ -z "$current_ip" ]] && echo "WARN: Could not detect LAN IP — set DOCKER_HOST_ADDRESS in .env"
elif [[ "$lan_ip" != "$current_ip" ]]; then
  echo "==> Setting DOCKER_HOST_ADDRESS=${lan_ip}"
  set_env_var DOCKER_HOST_ADDRESS "$lan_ip"
else
  echo "==> DOCKER_HOST_ADDRESS up to date: ${current_ip}"
fi

echo ""
echo "Setup complete."
echo "  npm run dev       → Vite dev server   http://localhost:5173"
echo "  npm run docker:up → Full stack         http://127.0.0.1:8780"
