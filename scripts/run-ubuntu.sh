#!/usr/bin/env bash
# Quick-start DMplan directly on Ubuntu Linux (WebKitGTK via MyGo)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}/.."

export PATH="${HOME}/.local/go/bin:${HOME}/go/bin:${PATH}"
export CGO_ENABLED=0
export GOPROXY="${GOPROXY:-https://mirrors.aliyun.com/goproxy/,direct}"

if [ ! -x "./build/linux-amd64/dmplan" ]; then
  if [ ! -d "node_modules" ]; then
    echo "First launch detected — installing dependencies..."
    pnpm install
  fi
  pnpm run build:linux
fi

exec ./build/linux-amd64/dmplan "$@"
