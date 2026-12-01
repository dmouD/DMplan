#!/usr/bin/env bash
# Quick-start DMplan directly on Ubuntu Linux (X11 & Wayland compatible)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}/.."

if [ ! -d "node_modules" ]; then
  echo "First launch detected — installing dependencies..."
  ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}" pnpm install
fi

if [ ! -d "dist" ]; then
  pnpm run build:web
fi

exec pnpm exec electron . --ozone-platform-hint=auto "$@"
