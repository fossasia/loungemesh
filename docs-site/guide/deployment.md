# Deployment

LoungeMesh deployment is unified across local testing and production through a single automation script, `scripts/loungemesh.sh`, and configuration template, `env.example`.

For a step-by-step AWS free-tier walkthrough with HTTPS, see [AWS free-tier deploy](/guide/aws-deployment).

---

## Architecture of the Deployed Stack

The production Docker Compose deployment comprises the following coordinated services:

| Container | Image / Source | Role |
|---|---|---|
| `loungemesh` | Custom Dockerfile | Vue 3 SPA frontend & Express REST API server |
| `postgres` | `postgres:15-alpine` | Relational database (Prisma ORM) |
| `redis` | `redis:7-alpine` | In-memory session cache for whiteboard, notes & polls |
| `jitsi-web` | `jitsi/web` | Jitsi Meet web server & Nginx proxy |
| `prosody` | `jitsi/prosody` | XMPP signaling server with auto-tuned rate limits |
| `jicofo` | `jitsi/jicofo` | Focus component managing conference bridge channels |
| `jvb` | `jitsi/jvb` | Jitsi Videobridge forwarding WebRTC audio/video |

---

## Local / Staging Docker Deployment

```bash
# 1. Generate .env and auto-detect LAN/Docker host IP
npm run setup

# 2. Start all services
npm run docker:up
```

`npm run setup` copies `env.example` to `.env` (generating strong cryptographically secure passwords for Jitsi and database services) and detects `DOCKER_HOST_ADDRESS`.

---

## Production Server Provisioning

### First-Time Bootstrap
On a fresh Linux host (Ubuntu 22.04+ or Debian 12), the bootstrap command installs Docker and Caddy, creates `.env`, provisions Let's Encrypt HTTPS certificates, and deploys the stack:

```bash
./scripts/loungemesh.sh bootstrap \
  --app-host=loungemesh.example.com \
  --email=admin@example.com \
  --deploy
```
*`--public-ip` is auto-detected; pass `--public-ip=1.2.3.4` to override explicitly if behind a NAT.*

### Redeploying After Updates
After pulling the latest code via git:

```bash
npm run deploy         # = ./scripts/loungemesh.sh deploy
```

`deploy` safely re-merges `.env` with `env.example` (**preserving existing database secrets, JWT keys, and passwords**) and runs a non-breaking update:
1. Acquires `.deploy-lock` to prevent concurrent deploys.
2. Re-validates the host address and only marks Jitsi configs dirty when IP/URL actually changed.
3. Ensures the daily `loungemesh-backup.timer` systemd unit is enabled on Linux production hosts.
4. Tags current `loungemesh-app:latest` and `loungemesh-server:latest` images as `:prev` and records the previous git SHA.
5. Takes a pre-deploy compressed `pg_dump` into `./backups/pre-deploy/` (verified with `gzip -t`).
6. Builds `loungemesh` and `server` using Docker layer cache (pass `--no-cache` to force a clean build).
7. Runs `docker compose up -d --remove-orphans` without blanket `--force-recreate` — leaving `postgres`, `redis`, `prosody`, `jvb`, and `jicofo` running when only app code changed.
8. Awaits and patches Jitsi nginx / Prosody configs only if needed.
9. Polls Docker healthchecks for `postgres`, `redis`, `server` (`/api/health?deep=1`), and `loungemesh`, then verifies WebSocket endpoints.
10. If `up` or any healthcheck fails, automatically rolls back `loungemesh` and `server` to `:prev` images and the previous commit, and prints the exact `restore` command for the pre-deploy backup (the DB is never auto-restored).

### Automated Backups, Restore, Rollback & Status

Run `make` at the repo root to see all shortcuts, or use the commands directly:

```bash
make deploy                                        # = ./scripts/loungemesh.sh deploy
make deploy ARGS="--auto-ip"                       # auto-detect public IP first
make backup                                        # daily gzipped pg_dump (or TYPE=manual)
make restore FILE=./backups/pre-deploy/<file>.sql.gz # restores with safety dump first
make rollback                                      # manually revert to :prev images
make status                                        # git SHA, health, backups, timer
make timer                                         # daily systemd timer (03:15 UTC)
make fix-jvb                                       # repair JVB advertised public IP
```

Backups are stored locally in `./backups/` (configurable via `BACKUP_DIR`) with automatic retention: **7 daily**, **4 weekly** (auto-promoted on Sundays), and **5 pre-deploy**.

### Dynamic Public IP Handling
If the host server IP can change (e.g., an AWS EC2 instance without an Elastic IP), pass `--auto-ip`:

```bash
./scripts/loungemesh.sh deploy --auto-ip
```

---

## Upgrading an Existing Server

No manual migration is required when pulling these deployment updates:

```bash
cd /opt/loungemesh
git pull
make deploy ARGS="--auto-ip"
```

On the first deploy, `deploy.sh` automatically:
1. Installs and enables `loungemesh-backup.timer` on production when `/etc/systemd/system/loungemesh-backup.timer` is absent (best-effort; an existing disabled timer is not re-enabled). Confirm it is active with `make status`, or run `make timer` to reinstall/enable it.
2. Tags currently running app images as `:prev` for instant rollback (note: on the very first upgrade before `:prev` tags exist, run `docker compose up -d` only after verifying the pre-deploy backup).
3. Takes a pre-deploy compressed `pg_dump` into `./backups/pre-deploy/`.
4. Performs a cached build and selective `docker compose up -d` (keeping `postgres`, `redis`, and Jitsi running unless their config changed).

Run `make status` anytime to verify git SHA, container health, latest backups, backup timer, and WebSocket checks.

---

## CI / Auto-Deployment

`.github/workflows/ci.yml` runs backend build, frontend type-checking, unit tests with 100% coverage, production builds, docs build, shell syntax checks (`bash -n`), Docker Compose validation, and Playwright e2e tests.

A single `deploy` job targets the right GitHub Environment automatically:
- Pushes (or manual `workflow_dispatch`) on `main`/`master` deploy to `production` when `DEPLOY_HOST` is set.
- Pushes (or manual `workflow_dispatch`) on `dev` deploy to `staging` when `STAGING_HOST` is set.
- Top-level concurrency cancels stale runs only on `pull_request`; branch deploys are never aborted mid-flight and always capture `PREV_SHA` before `git reset --hard`.

### One-Time GitHub Environment Setup

1. Open **Repository Settings → Environments** and create `production` (and optionally `staging`).
2. Add the matching variables and secrets in each environment:

| Environment | Kind | Name | Description |
|---|---|---|---|
| `production` | Variable | `DEPLOY_HOST` | Production server public IP or domain |
| `production` | Variable | `DEPLOY_PATH` | App directory on server (default: `/opt/loungemesh`) |
| `production` | Secret | `DEPLOY_USER` | SSH user (e.g., `ubuntu`) |
| `production` | Secret | `DEPLOY_SSH_PRIVATE_KEY` | Private SSH key for production deploys |
| `staging` | Variable | `STAGING_HOST` | Staging server public IP or domain |
| `staging` | Variable | `STAGING_PATH` | App directory on server (default: `/opt/loungemesh`) |
| `staging` | Secret | `STAGING_USER` | SSH user for staging |
| `staging` | Secret | `STAGING_SSH_PRIVATE_KEY` | Private SSH key for staging deploys |

If a host variable is unset, CI still runs all checks and cleanly skips the deploy step.

### Password Rotation (Manual Only)

Passwords are never rotated automatically on a schedule or during normal deploys. `--rotate-passwords` only replaces placeholder values; existing secrets are preserved.

> [!CAUTION]
> Do **not** run `setup-env.mjs --force-passwords` in production for routine Jitsi rotation — it also overwrites `JWT_SECRET` and `ENCRYPTION_KEY`, which invalidates all active sessions and prevents decrypting stored Google OAuth tokens (breaking Calendar sync). A scoped automated Jitsi rotation command is not yet available. To rotate Jitsi component credentials manually, update only those keys in `.env`, recreate the affected containers so they pick up the new values (`docker compose up -d --force-recreate prosody jicofo jvb jitsi-web`), and verify connectivity with `make status`. Keep `ENCRYPTION_KEY` unchanged unless migrating existing encrypted tokens.

---

## Fixing Bridge IP Advertisement

If client browser logs report `colibri-ws/172.18.0.x` (internal Docker IP) instead of the server's public IP, the bridge is advertising the internal container IP. Fix it in place:

```bash
npm run fix:jvb        # Auto-detects public IP and reconfigures JVB
```

---

## Nginx & Security Headers

The reverse proxy configuration (`nginx/default.conf.template`) includes:
- **Client Real-IP Extraction**: `set_real_ip_from` and `real_ip_header X-Forwarded-For` so rate limits accurately track client origins.
- **Rate Limiting**: `50r/s burst=100` protecting API and media signaling from abuse.
- **CSP Frame Ancestors**: Configured via `NGINX_ALLOW_IFRAME_FROM` to allow embedding within Eventyay portals:
  ```bash
  NGINX_ALLOW_IFRAME_FROM="https://eventyay.com https://*.eventyay.com https://dev.eventyay.com https://wikimedia.eventyay.com"
  ```
- **Static Asset Caching**: 1-year immutable cache headers for hashed Vite chunks and pre-compressed `.br` / `.gz` files.
