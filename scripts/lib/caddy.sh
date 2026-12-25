#!/usr/bin/env bash
# Caddy installation and Caddyfile generation.

ensure_caddy() {
  if command -v caddy >/dev/null 2>&1; then
    sudo mkdir -p /etc/caddy
    return 0
  fi
  echo "==> Installing Caddy"
  sudo apt-get update -qq
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    | sudo tee /etc/apt/sources.list.d/caddy-stable.list
  sudo apt-get update -qq
  sudo apt-get install -y caddy
  sudo mkdir -p /etc/caddy
}

write_caddyfile() {
  local app_host="$1" email_line="" redir_block=""
  [[ -n "${CADDY_EMAIL:-}" ]] && email_line=$'\temail '"$CADDY_EMAIL"

  if [[ "$app_host" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ || "$app_host" == "localhost" ]]; then
    :
  elif [[ "$app_host" == www.* ]]; then
    redir_block=$'\n'"${app_host#www.} {
	redir https://${app_host}{uri}
}"
  else
    redir_block=$'\n'"www.${app_host} {
	redir https://${app_host}{uri}
}"
  fi

  sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
{
${email_line}
}
${redir_block}

${app_host} {
	route {
		handle /xmpp-websocket* {
			reverse_proxy 127.0.0.1:8001 {
				transport http {
					versions 1.1
				}
				stream_timeout 24h
			}
		}
		handle /http-bind* {
			reverse_proxy 127.0.0.1:8001
		}
		handle /colibri-ws* {
			reverse_proxy 127.0.0.1:8001 {
				transport http {
					versions 1.1
				}
				stream_timeout 24h
			}
		}
		handle {
			encode gzip zstd
			reverse_proxy 127.0.0.1:8780
		}
	}
}
EOF
  sudo systemctl enable --now caddy
  sudo systemctl reload caddy || sudo systemctl restart caddy
}
