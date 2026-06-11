#!/bin/bash
# One-shot bootstrap script for Oracle Cloud Ubuntu 22.04 VMs.
# Installs Docker, opens firewall ports, and starts the stack.
# Run as the default `ubuntu` user — the script sudos as needed.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE_DIR="$REPO_ROOT/deploy/oracle"
ENV_FILE="$COMPOSE_DIR/.env"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$EUID" -ne 0 ] || die "Run this as a regular user (e.g. ubuntu), not root. It will sudo as needed."

# --- 1. Install Docker if missing -------------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker…"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
  NEED_RELOGIN=1
else
  say "Docker already installed: $(docker --version)"
fi

# Docker Compose v2 plugin check
if ! docker compose version >/dev/null 2>&1; then
  say "Installing docker-compose-plugin…"
  sudo apt-get update -y
  sudo apt-get install -y docker-compose-plugin
fi

# --- 2. Open firewall ports -------------------------------------------------
# Oracle Ubuntu images ship with iptables blocking everything except 22.
say "Opening ports 80 and 443 in iptables…"
sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || \
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || \
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT

# Persist iptables rules across reboot
if ! dpkg -l | grep -q iptables-persistent; then
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent || true
fi
sudo mkdir -p /etc/iptables
sudo sh -c 'iptables-save > /etc/iptables/rules.v4'
say "Firewall updated."

# --- 3. .env check ----------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
  say "No .env found."
  if [ -f "$COMPOSE_DIR/.env.example" ]; then
    cp "$COMPOSE_DIR/.env.example" "$ENV_FILE"
    echo "Created $ENV_FILE from template."
    echo "Edit it now with your real values:"
    echo
    echo "  nano $ENV_FILE"
    echo
    echo "Then re-run this script."
    exit 0
  fi
  die "$ENV_FILE missing and no template found"
fi

# Sanity check the .env
if grep -q 'PICK_A_STRONG_PASSWORD\|yoursubdomain' "$ENV_FILE"; then
  die "It looks like $ENV_FILE still has placeholder values. Edit it first: nano $ENV_FILE"
fi

# --- 4. Build and start -----------------------------------------------------
say "Building and starting the stack (first build takes a few minutes)…"
cd "$COMPOSE_DIR"
sudo docker compose pull || true
sudo docker compose up -d --build

say "Stack is up. Current status:"
sudo docker compose ps

say "Tail logs with:    sudo docker compose -f $COMPOSE_DIR/docker-compose.yml logs -f"
say "Restart with:      sudo docker compose -f $COMPOSE_DIR/docker-compose.yml restart"
say "Stop with:         sudo docker compose -f $COMPOSE_DIR/docker-compose.yml down"

DOMAIN=$(grep '^DOMAIN=' "$ENV_FILE" | cut -d= -f2- | tr -d '"')
say "Dashboard URL:     https://$DOMAIN  (may take ~1 min for Caddy to fetch TLS cert)"

if [ "${NEED_RELOGIN:-0}" = "1" ]; then
  say "Note: you were added to the docker group. Log out and back in to run docker without sudo."
fi
