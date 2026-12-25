#!/usr/bin/env bash
# Force JVB to advertise the server's public IP (fixes ICE / 172.18.x.x logs).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/jitsi.sh"

PUBLIC_IP=""
EXTRA_DEPLOY_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --public-ip=*) PUBLIC_IP="${arg#*=}" ;;
    --force|--rotate-passwords|--force-passwords) EXTRA_DEPLOY_ARGS+=("$arg") ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

load_env --require
PUBLIC_IP=$(require_public_ip "$PUBLIC_IP")
echo "==> Using public IP: ${PUBLIC_IP}"

app_host=$(strip_proto "${LOUNGEMESH_PUBLIC_URL:-${LOUNGEMESH_APP_HOST:-}}")
[[ -n "$app_host" ]] || { echo "Set LOUNGEMESH_PUBLIC_URL in .env first."; exit 1; }

echo "==> Updating DOCKER_HOST_ADDRESS and JVB_ADVERTISE_IPS to ${PUBLIC_IP}"
ensure_node
node scripts/setup-env.mjs production --app-host="$app_host" --public-ip="$PUBLIC_IP"
update_ip_in_env "$PUBLIC_IP"
set_env_var ENABLE_COLIBRI_WEBSOCKET 0

bash "${ROOT}/scripts/deploy.sh" ${EXTRA_DEPLOY_ARGS[@]+"${EXTRA_DEPLOY_ARGS[@]}"}

echo ""
echo "==> JVB container env:"
docker compose exec -T jvb printenv DOCKER_HOST_ADDRESS 2>/dev/null || echo "WARN: jvb not running yet"
if docker compose exec -T jvb test -f /config/jvb.conf 2>/dev/null; then
  docker compose exec -T jvb grep -E 'static-mappings|local-address|websockets\.enabled|server-id' /config/jvb.conf 2>/dev/null || true
fi
echo "Security group: UDP ${JVB_PORT:-10000} must be open to 0.0.0.0/0"
