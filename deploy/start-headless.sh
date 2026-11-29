#!/usr/bin/env bash
# Headless launcher for Antigravity Mobile Bridge on Linux / macOS servers (no Electron GUI required)
# Usage:
#   ./deploy/start-headless.sh --name "Linux-GPU-01" --port 3789
#   ./deploy/start-headless.sh --name "Linux-GPU-01" --port 3789 --public-url "https://gpu1.example.com" --tunnel-token "<cf-token>"
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 18+ is required. Please install Node.js first." >&2
  exit 1
fi

cd "${REPO_ROOT}"
exec node "${REPO_ROOT}/mobile-bridge.js" "$@"
