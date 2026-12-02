#!/usr/bin/env bash
# NestUp backend setup for Amazon Linux 2023 (arm64 on t4g.* or x86_64 on t3.*).
# Idempotent: safe to re-run for every redeploy (pulls latest code, rebuilds,
# migrates, reloads PM2).
#
# Run as ec2-user (NOT root):
#   curl -fsSL https://raw.githubusercontent.com/weiowo/NestUp/main/scripts/ec2-setup.sh -o ec2-setup.sh
#   bash ec2-setup.sh            # normal deploy
#   RUN_SEED=1 bash ec2-setup.sh # also load demo data (DELETES all existing rows!)
#
# Optional env vars: REPO_URL, BRANCH (default main), APP_DIR (default ~/NestUp),
# NODE_MAJOR (default 22), RUN_SEED (default 0).
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/weiowo/NestUp.git}"
BRANCH="${BRANCH:-main}"
APP_DIR="${APP_DIR:-$HOME/NestUp}"
NODE_MAJOR="${NODE_MAJOR:-22}"
RUN_SEED="${RUN_SEED:-0}"
SERVER_DIR="$APP_DIR/server"

log() { printf '\n==> %s\n' "$*"; }

if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as ec2-user, not root (e.g. 'sudo su - ec2-user' first)." >&2
  exit 1
fi

if ! grep -q 'Amazon Linux' /etc/os-release 2>/dev/null; then
  echo "Warning: this script targets Amazon Linux 2023; continuing anyway." >&2
fi

# 1 GB RAM instances can run out of memory during npm ci / tsc: add 1 GB swap once.
if ! swapon --show | grep -q .; then
  log "Adding 1 GB swap file"
  if [ ! -f /swapfile ]; then
    sudo dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile >/dev/null
  fi
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

log "Installing git"
command -v git >/dev/null || sudo dnf install -y git

current_major="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || true)"
if [ "${current_major:-0}" != "$NODE_MAJOR" ]; then
  log "Installing Node.js $NODE_MAJOR (NodeSource)"
  curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | sudo bash -
  sudo dnf install -y nodejs
fi
echo "node $(node -v), npm $(npm -v)"

if ! command -v pm2 >/dev/null; then
  log "Installing PM2"
  sudo npm install -g pm2
fi

if [ -d "$APP_DIR/.git" ]; then
  log "Updating $APP_DIR ($BRANCH)"
  git -C "$APP_DIR" fetch --prune origin
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
else
  log "Cloning $REPO_URL into $APP_DIR"
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

if [ ! -f "$SERVER_DIR/.env" ]; then
  cp "$SERVER_DIR/.env.example" "$SERVER_DIR/.env"
  chmod 600 "$SERVER_DIR/.env"
  echo
  echo "Created $SERVER_DIR/.env from .env.example."
  echo "Edit it (nano $SERVER_DIR/.env) with DATABASE_URL, S3_BUCKET_NAME,"
  echo "COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID, then re-run this script."
  exit 1
fi
if grep -q 'USER:PASSWORD@localhost' "$SERVER_DIR/.env"; then
  echo "DATABASE_URL in $SERVER_DIR/.env still has the placeholder value; edit it and re-run." >&2
  exit 1
fi

cd "$SERVER_DIR"

log "Installing dependencies"
npm ci --no-audit --no-fund

log "Generating Prisma client"
npx prisma generate

log "Building TypeScript"
npm run build

log "Applying database migrations"
npx prisma migrate deploy

if [ "$RUN_SEED" = "1" ]; then
  log "Seeding demo data (wipes existing rows)"
  npm run seed
fi

log "Starting API with PM2"
pm2 startOrReload ecosystem.config.js --update-env
pm2 save

log "Enabling PM2 on boot"
sudo env PATH="$PATH:/usr/bin" "$(command -v pm2)" startup systemd -u "$USER" --hp "$HOME" >/dev/null
pm2 save

PORT_VALUE="$(grep -E '^PORT=' .env | tail -1 | cut -d= -f2 | tr -d '"' || true)"
PORT_VALUE="${PORT_VALUE:-3002}"
sleep 3
if curl -fsS "http://localhost:${PORT_VALUE}/" >/dev/null; then
  log "OK: API is answering on port ${PORT_VALUE}"
else
  echo "API did not answer on port ${PORT_VALUE}; check 'pm2 logs nestup-api'." >&2
  exit 1
fi
pm2 status
