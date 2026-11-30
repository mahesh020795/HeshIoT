#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

release_sha=${1:-}
[[ $# -eq 1 && "$release_sha" =~ ^[0-9a-f]{40}$ ]] ||
  fail "Pass the reviewed full 40-character release commit SHA."

APP_DIR="${APP_DIR:-$HOME/spark-iot}"
cd "$APP_DIR"
[[ -f .env && ! -L .env && -s .env ]] ||
  fail "Provision a production .env before deployment."

export GIT_NO_REPLACE_OBJECTS=1
[[ "$(git rev-parse --show-toplevel)" -ef . ]] ||
  fail "The application directory must be the Git checkout root."
[[ "$(git rev-parse --verify HEAD)" == "$release_sha" ]] ||
  fail "Checkout HEAD does not match the reviewed release SHA."
git check-ignore -q -- .env ||
  fail "The production .env must not be tracked by Git."
checkout_status=$(git status --porcelain --untracked-files=all --ignored=matching -- . ':(exclude,top).env')
[[ -z "$checkout_status" ]] ||
  fail "The release checkout must be clean before deployment."

# Do not source .env as shell code, and do not permit profile or Compose-file
# overrides to enable the demo seed service in production.
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES
compose=(docker compose --env-file .env -f docker-compose.yml -f docker-compose.prod.yml)

# Check the effective configuration, including Compose interpolation, without
# logging its secret values.
compose_json=$("${compose[@]}" config --format json 2>/dev/null) ||
  fail "Compose configuration is invalid; check the production .env and Compose version."
printf '%s\n' "$compose_json" | python3 -c '
import json
import sys

services = json.load(sys.stdin)["services"]
for service in ("api", "worker"):
    env = services[service]["environment"]
    if env.get("ENVIRONMENT") != "production":
        sys.exit(f"{service}: set ENVIRONMENT=production in the production .env.")
    secret = env.get("JWT_SECRET") or ""
    if len(secret) < 32 or secret == "change-this-to-a-long-random-production-secret":
        sys.exit(f"{service}: provision a unique JWT_SECRET of at least 32 characters.")
'
unset compose_json

"${compose[@]}" up -d --build --wait --wait-timeout 300 postgres valkey mosquitto api worker frontend
docker update --restart unless-stopped \
  "$("${compose[@]}" ps -q postgres)" \
  "$("${compose[@]}" ps -q valkey)" \
  "$("${compose[@]}" ps -q mosquitto)" \
  "$("${compose[@]}" ps -q api)" \
  "$("${compose[@]}" ps -q worker)" \
  "$("${compose[@]}" ps -q frontend)" >/dev/null

"${compose[@]}" ps
curl -fsS http://localhost:8000/health/ready >/dev/null
curl -fsS http://localhost/health/frontend >/dev/null
echo "Deploy complete: API and frontend ready"
