#!/usr/bin/env bash
# Build & Package DMplan for Ubuntu Linux (AppImage + .deb)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}/.."

export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
export ELECTRON_BUILDER_BINARIES_MIRROR="${ELECTRON_BUILDER_BINARIES_MIRROR:-https://npmmirror.com/mirrors/electron-builder-binaries/}"

echo "[1/4] Installing dependencies with pnpm..."
if ! command -v pnpm >/dev/null 2>&1; then
  corepack enable && corepack prepare pnpm@latest --activate
fi
pnpm install

echo "[2/4] Running unit tests and building production frontend..."
pnpm test
pnpm run build:web

echo "[3/4] Packaging Ubuntu Linux AppImage and Debian (.deb) installer..."
pnpm exec electron-builder --linux AppImage deb --x64

echo "[4/4] Build complete! Artifacts available in ./dist-release/:"
ls -lh ./dist-release/*.AppImage ./dist-release/*.deb 2>/dev/null || ls -lh ./dist-release/
