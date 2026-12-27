#!/usr/bin/env bash
# Install/refresh the daily systemd timer for automated PostgreSQL backups (03:15 UTC).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if ! command -v systemctl >/dev/null 2>&1; then
  echo "WARN: systemctl not found — automated backup timer is only supported on systemd Linux hosts."
  exit 0
fi

RUN_USER="${SUDO_USER:-$USER}"
echo "==> Installing daily PostgreSQL backup timer (03:15 UTC, user=${RUN_USER})"
$SUDO tee /etc/systemd/system/loungemesh-backup.service >/dev/null <<EOF
[Unit]
Description=LoungeMesh PostgreSQL Backup
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=${RUN_USER}
WorkingDirectory=${ROOT}
ExecStart=/usr/bin/env bash ${ROOT}/scripts/backup.sh --type=daily
EOF

$SUDO tee /etc/systemd/system/loungemesh-backup.timer >/dev/null <<EOF
[Unit]
Description=Run LoungeMesh PostgreSQL backup daily

[Timer]
OnCalendar=*-*-* 03:15:00 UTC
RandomizedDelaySec=15m
Persistent=true

[Install]
WantedBy=timers.target
EOF

$SUDO systemctl daemon-reload
$SUDO systemctl enable --now loungemesh-backup.timer
echo "==> Backup timer enabled: loungemesh-backup.timer"
