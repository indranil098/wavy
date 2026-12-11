#!/usr/bin/env bash
# Wavy Terminal installer for macOS / Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.sh | bash
#
# Installs to ~/.local/share/wavy-terminal and links `wavy` into ~/.local/bin,
# so you can type `wavy` in any terminal afterwards. Your cache lives in
# ~/.wavy-terminal and survives uninstall (uninstall.sh --purge removes it too).
set -euo pipefail

REPO="indranil098/wavy"
INSTALL_DIR="${WAVY_TERMINAL_DIR:-$HOME/.local/share/wavy-terminal}"
BIN_DIR="$INSTALL_DIR/bin"
OS="$(uname -s)"
ARCH="$(uname -m)"

say()  { printf '\n==> %s\n' "$*"; }
ok()   { printf '    [ok] %s\n' "$*"; }
warn() { printf '    [!]  %s\n' "$*" >&2; }

case "$OS" in
  Darwin) PLATFORM="macos"; YT_ASSET="yt-dlp_macos" ;;
  Linux)  PLATFORM="linux"; YT_ASSET="yt-dlp_linux" ;;
  *) echo "Unsupported OS: $OS (use install.ps1 on Windows)" >&2; exit 1 ;;
esac
case "$ARCH" in
  arm64|aarch64) ARCH_TAG="arm64" ;;
  x86_64|amd64)  ARCH_TAG="x64" ;;
  *) ARCH_TAG="x64" ;;
esac

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# ------------------------------------------------------------ source files
say "Locating Wavy Terminal files"
SRC=""
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo "")"
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/wavy-tui.mjs" ]; then
  SRC="$SCRIPT_DIR"
  echo "    Using the files next to this script."
else
  echo "    Downloading the latest release package from GitHub..."
  URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
    | grep browser_download_url | grep -E "wavy-terminal-.*-${PLATFORM}-${ARCH_TAG}\.zip" | head -n1 \
    | sed -E 's/.*"([^"]+)".*/\1/' || true)"
  if [ -z "$URL" ]; then
    echo "No ${PLATFORM} Wavy Terminal package in the latest GitHub release yet." >&2
    echo "Clone https://github.com/$REPO and run terminal/install.sh from the repo instead." >&2
    exit 1
  fi
  curl -fsSL "$URL" -o "$TMP/pkg.zip"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$TMP/pkg.zip" -d "$TMP/pkg"
  else
    python3 -m zipfile -e "$TMP/pkg.zip" "$TMP/pkg"
  fi
  SRC="$TMP/pkg"
  if [ ! -f "$SRC/wavy-tui.mjs" ]; then
    SRC="$(find "$SRC" -name wavy-tui.mjs -print -quit | xargs dirname)"
  fi
fi

# ------------------------------------------------------------ copy files
say "Installing to $INSTALL_DIR"
mkdir -p "$INSTALL_DIR" "$BIN_DIR"
for f in "$SRC"/*.mjs "$SRC"/VERSION "$SRC"/README.md "$SRC"/wavy.cmd "$SRC"/wavy \
         "$SRC"/install.ps1 "$SRC"/install.sh "$SRC"/uninstall.ps1 "$SRC"/uninstall.sh \
         "$SRC"/package.json; do
  [ -f "$f" ] && cp "$f" "$INSTALL_DIR/"
done
chmod +x "$INSTALL_DIR/wavy" "$INSTALL_DIR/wavy-tui.mjs" 2>/dev/null || true
ok "Player files copied"

# ------------------------------------------------------------ yt-dlp
say "Bundling yt-dlp"
if [ -f "$BIN_DIR/yt-dlp" ]; then
  ok "yt-dlp already bundled (Wavy Terminal updates it automatically)"
elif [ -f "$SRC/bin/yt-dlp" ]; then
  cp "$SRC/bin/yt-dlp" "$BIN_DIR/yt-dlp"; chmod +x "$BIN_DIR/yt-dlp"
  ok "Bundled yt-dlp copied"
else
  if curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YT_ASSET" -o "$BIN_DIR/yt-dlp" 2>/dev/null; then
    chmod +x "$BIN_DIR/yt-dlp"
    ok "Latest yt-dlp downloaded"
  else
    warn "Could not download yt-dlp — Wavy Terminal will fetch it on first run (needs internet)."
  fi
fi

# ------------------------------------------------------------ dependencies
say "Checking dependencies (Node.js, mpv, ffmpeg)"
if ! command -v node >/dev/null 2>&1; then
  warn "Node.js 18+ not found. Install it: https://nodejs.org/ (macOS: brew install node)"
else
  ok "Node $(node --version)"
fi
if ! command -v mpv >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then warn "mpv not found. Install it: brew install mpv"
  else warn "mpv not found. Install it: sudo apt install mpv  (or your distro's package manager)"; fi
else
  ok "mpv found"
fi
if ! command -v ffmpeg >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then warn "ffmpeg not found (album art will be procedural). Install it: brew install ffmpeg"
  else warn "ffmpeg not found (album art will be procedural). Install it: sudo apt install ffmpeg"; fi
else
  ok "ffmpeg found"
fi

# ------------------------------------------------------------ `wavy` command
say "Making 'wavy' available in every terminal"
mkdir -p "$HOME/.local/bin"
ln -sf "$INSTALL_DIR/wavy" "$HOME/.local/bin/wavy"
case ":$PATH:" in
   *":$HOME/.local/bin:"*) ok "~/.local/bin/wavy created (already on your PATH)" ;;
   *) warn "~/.local/bin is not on your PATH yet. Add it (then restart your terminal):"
      echo "      echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.bashrc   # or ~/.zshrc" ;;
esac

# ------------------------------------------------------------ verify
say "Verifying"
if "$HOME/.local/bin/wavy" --version >/dev/null 2>&1; then
  ok "$("$HOME/.local/bin/wavy" --version)"
else
  warn "Could not run the launcher yet — if Node.js was just installed, open a NEW terminal first."
fi

cat <<EOF

============================================================
  Wavy Terminal is installed.
  Open a terminal and type:   wavy
  Then press / to search, Enter to play. Press ? in the app for keys.
  Cache & downloads live in: ~/.wavy-terminal (shown live in the app)
============================================================
EOF
