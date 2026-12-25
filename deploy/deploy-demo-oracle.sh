#!/usr/bin/env bash
# Idempotent deploy script for MDSI Demo (https://mdsi.poolsidelabs.com) on shared Oracle Cloud VM (Nginx + Docker)
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

echo "=== [1/5] Preparing data directory & .env ==="
mkdir -p "$APP_DIR/data/uploads"
# Container runs as non-root `node` (UID 1000)
sudo chown -R 1000:1000 "$APP_DIR/data"

CREATED_ENV=0
if [ ! -f "$APP_DIR/.env" ]; then
  CREATED_ENV=1
  SESSION_SECRET="$(openssl rand -hex 32)"
  ADMIN_PASS="mdsi-$(openssl rand -hex 6)"
  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
PORT=8080
HOST=0.0.0.0
TRUST_PROXY=1
PUBLIC_ORIGIN=https://mdsi.poolsidelabs.com
DATA_DIR=/app/data
ADMIN_USERNAME=admin
ADMIN_PASSWORD=${ADMIN_PASS}
SESSION_SECRET=${SESSION_SECRET}
EOF
  chmod 600 "$APP_DIR/.env"
fi

echo "=== [2/5] Building & starting MDSI Docker container (127.0.0.1:8088) ==="
if docker compose version >/dev/null 2>&1; then
  docker compose -f docker-compose.shared.yml up -d --build
elif command -v docker-compose >/dev/null 2>&1; then
  docker-compose -f docker-compose.shared.yml up -d --build
else
  echo "Docker Compose plugin not found — using native docker build + docker run..."
  docker build -t mdsi-web:latest "$APP_DIR"
  docker rm -f mdsi-web >/dev/null 2>&1 || true
  docker run -d \
    --name mdsi-web \
    --restart unless-stopped \
    --env-file "$APP_DIR/.env" \
    -e NODE_ENV=production \
    -e PORT=8080 \
    -e HOST=0.0.0.0 \
    -e TRUST_PROXY=1 \
    -e DATA_DIR=/app/data \
    -p 127.0.0.1:8088:8080 \
    -v "$APP_DIR/data:/app/data" \
    --memory 512m \
    mdsi-web:latest
fi

echo "=== [3/5] Waiting for MDSI health check ==="
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8088/api/health >/dev/null 2>&1; then
    echo "MDSI container healthy!"
    break
  fi
  sleep 1
done
curl -fsS http://127.0.0.1:8088/api/health && echo ""

echo "=== [4/5] Configuring Nginx reverse proxy for mdsi.poolsidelabs.com ==="
sudo cp "$APP_DIR/deploy/nginx-mdsi-demo.conf" /etc/nginx/sites-available/mdsi.poolsidelabs.com.conf
sudo ln -sf /etc/nginx/sites-available/mdsi.poolsidelabs.com.conf /etc/nginx/sites-enabled/mdsi.poolsidelabs.com.conf
sudo nginx -t
sudo systemctl reload nginx

echo "=== [5/5] Issuing HTTPS certificate with Certbot (if needed) ==="
if command -v certbot >/dev/null 2>&1; then
  if [ ! -d /etc/letsencrypt/live/mdsi.poolsidelabs.com ]; then
    sudo certbot --nginx -d mdsi.poolsidelabs.com --non-interactive --agree-tos --register-unsafely-without-email --redirect \
      || echo "Certbot skipped/failed — run manually: sudo certbot --nginx -d mdsi.poolsidelabs.com"
  else
    echo "HTTPS certificate already present for mdsi.poolsidelabs.com."
  fi
else
  echo "certbot not found; site is live on HTTP. Install certbot or enable Cloudflare Proxy if desired."
fi

echo ""
echo "========================================================"
echo " MDSI Demo Deployed!"
echo " Public Site:  https://mdsi.poolsidelabs.com"
echo " Admin Studio: https://mdsi.poolsidelabs.com/admin"
if [ "$CREATED_ENV" -eq 1 ]; then
  echo " Admin User:   admin"
  echo " Admin Pass:   ${ADMIN_PASS}"
  echo " (Saved in $APP_DIR/.env — change anytime)"
else
  echo " Credentials:  using existing $APP_DIR/.env"
fi
echo "========================================================"
