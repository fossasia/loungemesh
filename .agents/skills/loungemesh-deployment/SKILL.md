---
name: loungemesh-deployment
description: >-
  Operational workflows and deployment automation for LoungeMesh, covering scripts/loungemesh.sh,
  Docker Compose orchestration, Prosody patching, JVB IP advertisement, and Prisma migrations.
---

# LoungeMesh Deployment & Operations Skill

This skill documents operations, container orchestration, and server lifecycle workflows for LoungeMesh.

---

## 1. Automation Scripts: `scripts/`

`scripts/loungemesh.sh` is a thin CLI dispatcher that delegates each task to a small focused script in `scripts/`:
- `scripts/lib.sh` — shared helpers (env merging, IP detection, deploy lock, health checks, rollback, WS verification)
- `scripts/jitsi.sh` — Jitsi, Prosody, and Caddy config helpers
- `scripts/dev.sh` — local `.env` setup & LAN IP auto-detection
- `scripts/deploy.sh` — non-breaking deploy (lock, auto-IP, pre-deploy backup, cached build, selective `up`, healthchecks, auto-rollback)
- `scripts/bootstrap.sh` — first-time Linux server setup (Docker, swap, Caddy, backup timer, optional deploy)
- `scripts/fix-jvb.sh` — repair JVB advertised public IP
- `scripts/backup.sh` — gzipped `pg_dump` with integrity check & retention (7 daily, 4 weekly, 5 pre-deploy)
- `scripts/restore.sh` — safe DB restore (safety backup first)
- `scripts/install-backup-timer.sh` — daily systemd backup timer (`03:15 UTC`)

All workflows remain callable via `make <target>` (run `make` to list all shortcuts), `scripts/loungemesh.sh <command>`, or npm aliases. Never write ad-hoc bash scripts for setup or deploys.

### Core CLI Commands

```bash
make                    # list all shortcuts (setup, up, deploy, backup, restore, rollback, status, timer, fix-jvb)
make deploy             # ./scripts/loungemesh.sh deploy
make deploy ARGS="--auto-ip"
make backup TYPE=manual # ./scripts/loungemesh.sh backup --type=manual
make restore FILE=./backups/pre-deploy/<file>.sql.gz
make rollback           # inline in scripts/loungemesh.sh
make status             # git SHA, health, latest backups, timer, WS check
make timer              # daily systemd timer (03:15 UTC)
make fix-jvb            # repair JVB advertised public IP

# First-time server bootstrap (also installs daily backup timer)
./scripts/loungemesh.sh bootstrap \
  --app-host=loungemesh.example.com \
  --email=admin@example.com \
  --deploy
```

### Non-Breaking Deploy Safety
- **Deploy Lock**: `.deploy-lock` prevents concurrent deploys.
- **Selective Recreation**: Builds `loungemesh` and `server` with Docker layer cache (`--no-cache` optional) and runs `docker compose up -d --remove-orphans` without blanket `--force-recreate`, keeping `postgres`, `redis`, and Jitsi running unless Jitsi config/IP/URL changed.
- **Pre-Deploy Backups & Retention**: Local compressed `pg_dump` archives under `./backups/` (`BACKUP_DIR` configurable) with `gzip -t` integrity checks: keeps **7 daily, 4 weekly, 5 pre-deploy**.
- **Healthchecks & Auto-Rollback**: `docker-compose.yml` defines healthchecks for `postgres`, `redis`, `server` (`/api/health?deep=1`), and `loungemesh`. Current images are tagged `:prev` before building; on failed `up` or healthcheck, `loungemesh` and `server` automatically roll back to `:prev` and `.deploy-prev-sha`. The DB is never auto-restored — the exact `restore` command is printed.
- **CI Environments**: `.github/workflows/ci.yml` deploys `main`/`master` to `production` (`DEPLOY_HOST`) and `dev` to `staging` (`STAGING_HOST`), plus manual `workflow_dispatch`.

---

## 2. Jitsi & Prosody Configuration Patching

1. Jitsi containers generate their default configuration on initial startup.
2. In `cmd_deploy`:
   - `wait_for_jitsi_nginx` waits for `meet.conf` (finite 90s deadline).
   - `patch_jitsi_nginx` injects WebSocket headers (`gzip off; Connection: upgrade;`).
   - `wait_for_prosody_config` waits for both `prosody.cfg.lua` and `jitsi-meet.cfg.lua` (finite 90s deadline).
   - `patch_prosody_limits` increases rate limits and stanza buffers.
   - If Prosody is already running, reloads Prosody immediately (`prosodyctl reload || restart`).

---

## 3. Database Schema & Prisma Migrations

- **Development Migration**:
  ```bash
  DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/loungemesh?schema=public" npm --prefix server run prisma:migrate -- --name <migration_name>
  ```
- **Production Migration**:
  ```bash
  DATABASE_URL="postgresql://user:pass@postgres:5432/loungemesh?schema=public" npm --prefix server run prisma:deploy
  ```
- **Prisma Client Generation**:
  ```bash
  npm --prefix server run prisma:generate
  ```

---

## 4. Bridge Troubleshooting (`fix-jvb`)

If browser WebRTC connections fail with ICE disconnection errors:
1. Check the advertised IP: If clients receive `172.18.0.x` (internal Docker bridge IP), run:
   ```bash
   npm run fix:jvb
   ```
2. Verify UDP port 10000 is open in the server firewall / AWS Security Group for WebRTC media packets.
