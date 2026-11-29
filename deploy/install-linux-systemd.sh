#!/usr/bin/env bash
# Install a systemd user service for Antigravity Mobile Bridge on Linux / GPU servers.
# Usage:
#   ./deploy/install-linux-systemd.sh --name "GPU-Node-1" --port 3789 [--public-url "https://gpu1.example.com"] [--tunnel-token "<token>"] [--tunnel]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
NODE_BIN="$(command -v node || true)"

if [ -z "${NODE_BIN}" ]; then
  echo "[ERROR] node not found in PATH" >&2
  exit 1
fi

HOST_NAME="$(hostname)"
PORT="3789"
PUBLIC_URL=""
TUNNEL_TOKEN=""
TUNNEL_FLAG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --name) HOST_NAME="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --public-url) PUBLIC_URL="$2"; shift 2 ;;
    --tunnel-token) TUNNEL_TOKEN="$2"; shift 2 ;;
    --tunnel) TUNNEL_FLAG="--tunnel"; shift 1 ;;
    *) echo "Unknown arg: $1" >&2; exit 1 ;;
  esac
done

SERVICE_NAME="antigravity-mobile-bridge.service"
UNIT_DIR="${HOME}/.config/systemd/user"
mkdir -p "${UNIT_DIR}"

EXEC_ARGS="${REPO_ROOT}/mobile-bridge.js --name \"${HOST_NAME}\" --port ${PORT}"
[ -n "${PUBLIC_URL}" ] && EXEC_ARGS="${EXEC_ARGS} --public-url \"${PUBLIC_URL}\""
[ -n "${TUNNEL_TOKEN}" ] && EXEC_ARGS="${EXEC_ARGS} --tunnel-token \"${TUNNEL_TOKEN}\""
[ -n "${TUNNEL_FLAG}" ] && EXEC_ARGS="${EXEC_ARGS} --tunnel"

cat > "${UNIT_DIR}/${SERVICE_NAME}" <<EOF
[Unit]
Description=Antigravity Mobile Bridge (${HOST_NAME})
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_ROOT}
ExecStart=${NODE_BIN} ${EXEC_ARGS}
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "${SERVICE_NAME}"

echo "[SUCCESS] Installed & started systemd user service: ${SERVICE_NAME}"
echo "Check pairing link & logs with:"
echo "  journalctl --user -u ${SERVICE_NAME} -n 30 --no-pager"
echo "Optional (keep running after SSH logout):"
echo "  sudo loginctl enable-linger ${USER}"
