#!/usr/bin/env bash
# Uninstalls Wavy Terminal for this user.
# Removes ~/.local/share/wavy-terminal and the ~/.local/bin/wavy symlink.
# Your cache in ~/.wavy-terminal is KEPT unless you pass --purge.
set -euo pipefail

INSTALL_DIR="${WAVY_TERMINAL_DIR:-$HOME/.local/share/wavy-terminal}"

if [ -d "$INSTALL_DIR" ]; then
  rm -rf "$INSTALL_DIR"
  echo "[ok] Removed $INSTALL_DIR"
else
  echo "[!] $INSTALL_DIR not found (already uninstalled?)"
fi

if [ -L "$HOME/.local/bin/wavy" ]; then
  rm -f "$HOME/.local/bin/wavy"
  echo "[ok] Removed ~/.local/bin/wavy"
fi

if [ "${1:-}" = "--purge" ]; then
  rm -rf "$HOME/.wavy-terminal"
  echo "[ok] Deleted cache: ~/.wavy-terminal"
else
  echo "Kept your cache and downloads in ~/.wavy-terminal"
  echo "Re-run with --purge to delete those too."
fi

echo
echo "Wavy Terminal uninstalled."
