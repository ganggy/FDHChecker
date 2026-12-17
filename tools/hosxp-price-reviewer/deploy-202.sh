#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${1:-/opt/FDHChecker}"
PORT="${REVIEWER_PORT:-4188}"

cd "$APP_DIR"
git pull --ff-only origin main

# Ensure pm2 starts or restarts hosxp-price-reviewer on port 4188
if pm2 describe hosxp-price-reviewer >/dev/null 2>&1; then
  pm2 restart hosxp-price-reviewer --update-env
else
  REVIEWER_PORT="$PORT" pm2 start "npx tsx tools/hosxp-price-reviewer/server.ts" \
    --name hosxp-price-reviewer \
    --cwd "$APP_DIR"
fi

pm2 save

# Allow local Linux firewall if ufw is active
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${PORT}/tcp" comment "HOSxP Price Reviewer" || true
fi

sleep 2
curl -fsS "http://127.0.0.1:${PORT}/api/health"
echo ""
echo "Deploy hosxp-price-reviewer OK on port ${PORT}"
