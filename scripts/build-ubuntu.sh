#!/usr/bin/env bash
# Build & Package DMplan for Ubuntu Linux (MyGo amd64 binary + .deb + .tar.gz)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}/.."

export PATH="${HOME}/.local/go/bin:${HOME}/go/bin:${PATH}"
export CGO_ENABLED=0
export GOPROXY="${GOPROXY:-https://mirrors.aliyun.com/goproxy/,direct}"

echo "[1/4] Installing dependencies with pnpm..."
if ! command -v pnpm >/dev/null 2>&1; then
  corepack enable && corepack prepare pnpm@latest --activate
fi
pnpm install

echo "[2/4] Running frontend and Go unit tests..."
pnpm test -- --run
go test -count=1 ./...

echo "[3/4] Building MyGo Linux amd64 binary, .deb, and .tar.gz..."
pnpm run build:linux

echo "[4/4] Build complete! Artifacts available in ./build/linux-amd64/:"
ls -lh ./build/linux-amd64/
