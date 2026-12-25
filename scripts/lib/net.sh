#!/usr/bin/env bash
# IP detection, mode detection, and WebSocket health helpers.

detect_public_ip() {
  local ip=""
  ip=$(curl -sf --max-time 2 http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)
  [[ -z "$ip" ]] && ip=$(curl -sf --max-time 4 https://api.ipify.org 2>/dev/null || true)
  [[ -z "$ip" ]] && ip=$(curl -sf --max-time 4 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)
  echo "$ip"
}

detect_lan_ip() {
  local ip="" iface=""
  if [[ "$(uname)" == "Darwin" ]]; then
    iface=$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')
    [[ -n "$iface" ]] && ip=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
    [[ -z "$ip" ]] && ip=$(ipconfig getifaddr en0 2>/dev/null || true)
    [[ -z "$ip" ]] && ip=$(ipconfig getifaddr en1 2>/dev/null || true)
  else
    ip=$(ip route get 1.1.1.1 2>/dev/null | awk '/src/{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1 || true)
    [[ -z "$ip" ]] && ip=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
  fi
  [[ "$ip" =~ ^127\. || "$ip" =~ ^172\.(1[6-9]|2[0-9]|3[0-1])\. ]] && ip=""
  echo "$ip"
}

is_private_ip() {
  local ip="$1"
  [[ "$ip" =~ ^172\.(1[6-9]|2[0-9]|3[0-1])\. || "$ip" =~ ^10\. || "$ip" =~ ^192\.168\. || "$ip" == "127.0.0.1" ]]
}

require_public_ip() {
  local ip="${1:-}"
  if [[ -z "$ip" ]]; then
    ip=$(detect_public_ip)
    [[ -n "$ip" ]] || { echo "ERROR: Could not auto-detect public IP. Pass --public-ip=IP."; exit 1; }
  fi
  is_private_ip "$ip" && { echo "ERROR: ${ip} is a private address. Use the public Elastic IP."; exit 1; }
  echo "$ip"
}

detect_mode() {
  load_env
  local url="${VITE_JITSI_PUBLIC_URL:-${PUBLIC_URL:-}}"
  [[ "$url" == *localhost* || "$url" == *127.0.0.1* ]] && echo "dev" || echo "prod"
}

check_ws() {
  local target="$1" origin="${2:-}" extra=()
  [[ -n "$origin" ]] && extra+=(-H "Origin: $origin")
  (set +o pipefail; curl -si --http1.1 --max-time 5 \
    ${extra[@]+"${extra[@]}"} \
    -H "Connection: Upgrade" -H "Upgrade: websocket" \
    -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Protocol: xmpp" \
    -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
    "$target" 2>/dev/null | head -1)
}

verify_websockets() {
  local http_port="${HTTP_PORT:-8001}" loungemesh_port="${LOUNGEMESH_PORT:-8780}"
  echo "Quick checks:"
  curl -sfI "http://127.0.0.1:${http_port}/" | head -1 || echo "WARN: jitsi-web not responding on :${http_port}"
  curl -sfI "http://127.0.0.1:${loungemesh_port}/" | head -1 || echo "WARN: loungemesh not responding on :${loungemesh_port}"

  local ws_line
  ws_line=$(check_ws "http://127.0.0.1:${http_port}/xmpp-websocket")
  echo "  xmpp-websocket (direct): ${ws_line:-no response}"
  if [[ "$ws_line" != *"101"* ]]; then
    echo "  WARN: WebSocket not 101 — Jitsi may still be starting up"
  fi

  local pub_url="${VITE_JITSI_PUBLIC_URL:-${PUBLIC_URL:-}}"
  if [[ "$pub_url" == *https://* ]]; then
    local pub_line
    pub_line=$(check_ws "https://${pub_url#https://}/xmpp-websocket" "${LOUNGEMESH_PUBLIC_URL:-}")
    echo "  xmpp-websocket (Caddy):  ${pub_line:-no response (is Caddy running?)}"
    if [[ "$pub_line" != *"101"* ]]; then
      echo "  WARN: Run ./scripts/loungemesh.sh bootstrap --update-caddy ..."
    fi
  fi
}
