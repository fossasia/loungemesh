#!/usr/bin/env bash
# First-time Linux server setup: system deps, swap, Docker, Caddy, .env, backup timer, optional deploy.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/caddy.sh"

APP_HOST=""
PUBLIC_IP=""
CADDY_EMAIL=""
SKIP_SYSTEM=0
DEPLOY_NOW=0
UPDATE_CADDY=0
FORCE_FLAGS=""

for arg in "$@"; do
  case "$arg" in
    --app-host=*)      APP_HOST="${arg#*=}" ;;
    --public-ip=*)     PUBLIC_IP="${arg#*=}" ;;
    --email=*)         CADDY_EMAIL="${arg#*=}" ;;
    --skip-system)     SKIP_SYSTEM=1 ;;
    --deploy)          DEPLOY_NOW=1 ;;
    --update-caddy)    UPDATE_CADDY=1 ;;
    --force|--rotate-passwords) FORCE_FLAGS="$arg" ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

[[ -n "$APP_HOST" ]] || {
  echo "Usage: ./scripts/loungemesh.sh bootstrap --app-host=... [--public-ip=...] [--email=...] [--deploy]"
  exit 1
}
[[ "$(id -u)" -eq 0 ]] && { echo "Run as a normal user with sudo, not root."; exit 1; }

PUBLIC_IP=$(require_public_ip "$PUBLIC_IP")
echo "==> Using public IP: ${PUBLIC_IP}"

if [[ "$SKIP_SYSTEM" -eq 0 ]]; then
  echo "==> System packages"
  sudo apt-get update -qq
  sudo apt-get install -y git curl ca-certificates gnupg

  echo "==> Swap (2 GB)"
  if ! swapon --show | grep -q '/swapfile'; then
    sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
    grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  fi

  echo "==> Docker"
  if ! command -v docker >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sh
    sudo usermod -aG docker "$USER"
    sudo apt-get install -y docker-compose-plugin
    echo "Docker installed. Log out and back in, then re-run with --skip-system."
    exit 0
  fi
  sudo apt-get install -y docker-compose-plugin
  ensure_caddy
fi

[[ -f package.json ]] || { echo "Run from the loungemesh repo root."; exit 1; }

echo "==> Production .env"
ensure_node
ah=$(strip_proto "$APP_HOST")
node scripts/setup-env.mjs production --app-host="$ah" --public-ip="$PUBLIC_IP" $FORCE_FLAGS

ensure_caddy
if [[ "$UPDATE_CADDY" -eq 1 || ! -f /etc/caddy/Caddyfile || "$DEPLOY_NOW" -eq 1 ]]; then
  echo "==> Writing Caddyfile"
  write_caddyfile "$ah"
else
  sudo systemctl enable --now caddy 2>/dev/null || true
fi

[[ "$SKIP_SYSTEM" -eq 0 ]] && bash "${ROOT}/scripts/install-backup-timer.sh" || true

if [[ "$DEPLOY_NOW" -eq 1 ]]; then
  if ! id -nG "$USER" | grep -qw docker; then
    sudo usermod -aG docker "$USER"
    echo "Added $USER to docker group — SSH out and back in, then run: ./scripts/loungemesh.sh deploy"
    exit 0
  fi
  bash "${ROOT}/scripts/deploy.sh"
fi

echo ""
echo "Bootstrap complete."
echo "  App / Jitsi: https://${ah}"
echo "  Firewall:    TCP 22, 80, 443 and UDP 10000"
