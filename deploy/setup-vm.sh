#!/usr/bin/env bash
# MDSI One-Command Free VM Bootstrap (Ubuntu 22.04 / 24.04)
# Tested for both Oracle Cloud Always Free (ARM64 / AMD) & Google Cloud Free Tier (e2-micro)

set -euo pipefail

echo "=== MDSI — Medical Device Security and Integrity VM Setup ==="

# 1. Create a 2 GB swapfile if none exists (critical safety net on 1 GB RAM e2-micro / AMD micro VMs)
if ! swapon --show | grep -q '/swapfile'; then
  echo "[1/5] Creating 2 GB swapfile for low-memory VM stability..."
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
else
  echo "[1/5] Swapfile already configured."
fi

# 2. Install Docker + Compose plugin if missing
if ! command -v docker >/dev/null 2>&1; then
  echo "[2/5] Installing Docker Engine & Compose plugin..."
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
else
  echo "[2/5] Docker already installed."
fi

# 3. Open HTTP/HTTPS ports on Ubuntu iptables (Oracle Cloud Ubuntu images block 80/443 in iptables by default)
echo "[3/5] Ensuring ports 80 and 443 are open in OS firewall..."
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
  sudo ufw allow 443/udp
fi
if sudo iptables -L INPUT -n | grep -q "REJECT.*icmp-host-prohibited"; then
  sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save
  fi
fi

# 4. Generate .env if missing
if [ ! -f .env ]; then
  echo "[4/5] Generating .env configuration..."
  SESSION_SECRET=$(openssl rand -hex 32)
  read -r -p "Domain name [joinmdsi.org]: " SITE_DOMAIN
  SITE_DOMAIN=${SITE_DOMAIN:-joinmdsi.org}
  read -r -p "Admin username [admin]: " ADMIN_USER
  ADMIN_USER=${ADMIN_USER:-admin}
  read -r -s -p "Admin password (min 10 chars): " ADMIN_PASS
  echo ""
  if [ ${#ADMIN_PASS} -lt 10 ]; then
    echo "Error: password must be at least 10 characters." >&2
    exit 1
  fi

  cat > .env <<EOF
NODE_ENV=production
PORT=8080
HOST=0.0.0.0
TRUST_PROXY=1
SITE_DOMAIN=${SITE_DOMAIN}
PUBLIC_ORIGIN=https://${SITE_DOMAIN}
DATA_DIR=/app/data
ADMIN_USERNAME=${ADMIN_USER}
ADMIN_PASSWORD=${ADMIN_PASS}
SESSION_SECRET=${SESSION_SECRET}
EOF
  chmod 600 .env
else
  echo "[4/5] Existing .env found, keeping it."
fi

# 5. Build and launch containers
echo "[5/5] Building and starting MDSI web + Caddy HTTPS..."
sudo docker compose up -d --build

echo ""
echo "Done! Point your DNS A record for joinmdsi.org to this VM's public IP."
echo "Public site:    https://${SITE_DOMAIN:-joinmdsi.org}"
echo "Organizer CMS:  https://${SITE_DOMAIN:-joinmdsi.org}/admin"
