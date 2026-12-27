.DEFAULT_GOAL := help
.PHONY: help setup dev up down logs deploy backup restore rollback status timer fix-jvb test typecheck docs

help: ## Show available commands
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: ## Generate local .env and auto-detect LAN IP
	@./scripts/loungemesh.sh dev

dev: ## Start Vite dev server
	@npm run dev

up: ## Start full Docker Compose stack
	@docker compose up -d --build

down: ## Stop Docker Compose stack
	@docker compose down

logs: ## Follow container logs (optional: make logs SVC=server)
	@docker compose logs -f $(SVC)

deploy: ## Non-breaking deploy (optional: make deploy ARGS="--auto-ip")
	@./scripts/loungemesh.sh deploy $(ARGS)

backup: ## Create PostgreSQL backup (optional: make backup TYPE=manual)
	@./scripts/loungemesh.sh backup --type=$(or $(TYPE),daily)

restore: ## Restore PostgreSQL backup (required: make restore FILE=./backups/...)
	@test -n "$(FILE)" || (echo "Usage: make restore FILE=./backups/... [YES=1]"; exit 1)
	@./scripts/loungemesh.sh restore "$(FILE)" $(if $(filter 1 true yes,$(YES)),--yes,)

rollback: ## Roll back app to :prev images and previous commit
	@./scripts/loungemesh.sh rollback

status: ## Show git SHA, container health, latest backups, and timer status
	@./scripts/loungemesh.sh status

timer: ## Install/refresh daily systemd backup timer (03:15 UTC)
	@./scripts/loungemesh.sh install-backup-timer

fix-jvb: ## Repair JVB advertised public IP
	@./scripts/loungemesh.sh fix-jvb

test: ## Run frontend unit tests with 100% coverage check
	@npm test

typecheck: ## Run Vue TypeScript typecheck
	@npm run typecheck

docs: ## Build API docs and VitePress documentation site
	@npm run docs:build
