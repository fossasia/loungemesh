#!/usr/bin/env bash
# Jitsi and Prosody configuration helpers.

validate_docker_host() {
  local mode="$1" ip="${DOCKER_HOST_ADDRESS:-}"
  [[ "$mode" == "dev" ]] && return 0
  [[ -n "$ip" ]] || { echo "ERROR: DOCKER_HOST_ADDRESS is not set in .env."; exit 1; }
  is_private_ip "$ip" && { echo "ERROR: DOCKER_HOST_ADDRESS=${ip} is private. Run: ./scripts/loungemesh.sh fix-jvb"; exit 1; }
  echo "==> DOCKER_HOST_ADDRESS=${ip} (public IP — OK)"
}

reset_jitsi_config() {
  local marker="$1" value="$2" dir="$3"; shift 3
  docker compose stop "$@" 2>/dev/null || true
  $SUDO rm -rf "$dir"
  mkdir -p "$dir"
  [[ "$dir" == */web ]] && mkdir -p "${dir}/crontabs" docker/jitsi-config/transcripts
  echo "$value" > "$marker"
}

sync_jitsi_marker() {
  local marker="$1" value="$2" dir="$3"; shift 3
  [[ ! -f "$marker" || "$(cat "$marker")" != "$value" ]] || return 1
  echo "==> Config changed (${marker##*/}) — resetting ${dir}"
  reset_jitsi_config "$marker" "$value" "$dir" "$@"
}

update_ip_in_env() {
  local new_ip="$1"
  set_env_var DOCKER_HOST_ADDRESS "$new_ip"
  set_env_var JVB_ADVERTISE_IPS "$new_ip"
  reset_jitsi_config docker/jitsi-config/.loungemesh-docker-host "$new_ip" docker/jitsi-config/jvb jvb jicofo
  export DOCKER_HOST_ADDRESS="$new_ip"
}

regenerate_jvb_if_needed() {
  JITSI_DIRTY=0
  [[ "$1" == "dev" || -z "${DOCKER_HOST_ADDRESS:-}" ]] && return 0
  sync_jitsi_marker docker/jitsi-config/.loungemesh-docker-host "$DOCKER_HOST_ADDRESS" docker/jitsi-config/jvb jvb jicofo && JITSI_DIRTY=1 || true
}

regenerate_web_if_needed() {
  WEB_DIRTY=0
  sync_jitsi_marker docker/jitsi-config/.loungemesh-public-url "${PUBLIC_URL:-}" docker/jitsi-config/web jitsi-web && WEB_DIRTY=1 || true
}

wait_for_file() {
  local label="$1"; shift
  echo "==> Waiting for ${label}..."
  for _ in $(seq 1 45); do
    local ok=1
    for f in "$@"; do [[ -f "$f" ]] || ok=0; done
    [[ "$ok" -eq 1 ]] && return 0
    sleep 2
  done
  echo "WARN: ${label} not generated in time — patch skipped" >&2
  return 1
}

patch_jitsi_nginx() {
  local meet_conf="docker/jitsi-config/web/nginx/meet.conf"
  local nginx_conf="docker/jitsi-config/web/nginx/nginx.conf"
  [[ -f "$meet_conf" ]] || return 0
  echo "==> Patching Jitsi nginx for WebSocket"
  $SUDO node -e '
    const fs = require("fs");
    const [nginxConfPath, meetConfPath] = process.argv.slice(1);
    if (fs.existsSync(nginxConfPath)) {
      const c = fs.readFileSync(nginxConfPath, "utf8");
      if (c.includes("gzip on;")) fs.writeFileSync(nginxConfPath, c.replace("gzip on;", "gzip off;"));
    }
    let c = fs.readFileSync(meetConfPath, "utf8");
    for (const pattern of [/(location\s*=\s*\/xmpp-websocket\s*\{)/, /(location\s*~\s*\^\/colibri-ws\/\s*\{)/]) {
      const m = c.match(pattern);
      if (m && !c.slice(m.index, m.index + 200).includes("gzip off;")) {
        c = c.replace(pattern, "$1\n    gzip off;");
      }
    }
    c = c.replace("proxy_set_header Connection $connection_upgrade;", "proxy_set_header Connection \"upgrade\";");
    fs.writeFileSync(meetConfPath, c);
  ' "$nginx_conf" "$meet_conf"
  if is_running jitsi-web; then
    if docker compose exec -T jitsi-web nginx -t >/dev/null 2>&1; then
      docker compose exec -T jitsi-web nginx -s reload
    else
      echo "ERROR: Jitsi nginx config test failed — skipping reload/restart to avoid crash loop." >&2
      return 1
    fi
  fi
}

patch_prosody_limits() {
  local p_conf="docker/jitsi-config/prosody/config/prosody.cfg.lua"
  local j_conf="docker/jitsi-config/prosody/config/conf.d/jitsi-meet.cfg.lua"
  [[ -f "$p_conf" && -f "$j_conf" ]] || return 0
  echo "==> Patching Prosody rate limits and stanza buffer"
  $SUDO node -e '
    const fs = require("fs");
    const [pPath, jPath] = process.argv.slice(1);
    const p = fs.readFileSync(pPath, "utf8");
    if (p.includes("rate = \"10kb/s\";")) fs.writeFileSync(pPath, p.replace(/rate\s*=\s*"10kb\/s";/, "rate = \"128kb/s\";"));
    const j = fs.readFileSync(jPath, "utf8");
    if (j.includes("smacks_max_unacked_stanzas = 5;")) fs.writeFileSync(jPath, j.replace("smacks_max_unacked_stanzas = 5;", "smacks_max_unacked_stanzas = 25;"));
  ' "$p_conf" "$j_conf"
  if is_running prosody; then
    docker compose exec -T prosody prosodyctl reload 2>/dev/null || docker compose restart prosody
  fi
}

sync_jitsi_configs() {
  wait_for_file "Jitsi nginx config" docker/jitsi-config/web/nginx/meet.conf || true
  patch_jitsi_nginx
  wait_for_file "Prosody config" docker/jitsi-config/prosody/config/prosody.cfg.lua docker/jitsi-config/prosody/config/conf.d/jitsi-meet.cfg.lua || true
  patch_prosody_limits
}
