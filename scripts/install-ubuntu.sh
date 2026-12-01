#!/usr/bin/env bash
# Register DMplan in Ubuntu GNOME / Desktop Application Launcher
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

chmod +x "${PROJECT_ROOT}/scripts/run-ubuntu.sh" "${PROJECT_ROOT}/scripts/build-ubuntu.sh"
if [ -f "${PROJECT_ROOT}/build/linux-amd64/dmplan" ]; then
  chmod +x "${PROJECT_ROOT}/build/linux-amd64/dmplan"
fi

APP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
mkdir -p "${APP_DIR}" "${ICON_DIR}"

cp "${PROJECT_ROOT}/build/icons/512x512.png" "${ICON_DIR}/dmplan.png"

sed \
  -e "s|__DMPLAN_EXEC__|${PROJECT_ROOT}/scripts/run-ubuntu.sh|g" \
  -e "s|__DMPLAN_ICON__|${ICON_DIR}/dmplan.png|g" \
  "${PROJECT_ROOT}/packaging/linux/dmplan.desktop" > "${APP_DIR}/dmplan.desktop"

chmod +x "${APP_DIR}/dmplan.desktop"
echo "Installed DMplan desktop entry at ${APP_DIR}/dmplan.desktop"
