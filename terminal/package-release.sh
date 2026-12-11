#!/usr/bin/env bash
# Builds the downloadable Wavy Terminal package for macOS/Linux:
#   release-dist/wavy-terminal-<version>-<platform>-<arch>.zip (+ .sha256)
#
# Stages the terminal/ folder at the zip root, bundles the latest yt-dlp
# binary in bin/, syncs package.json's version from VERSION, and zips it up.
# CI runs this automatically (see the `terminal` job in
# .github/workflows/release.yml). Locally:
#   gh release upload v<version> release-dist/* --clobber
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
VERSION="$(tr -d '[:space:]' < "$SCRIPT_DIR/VERSION")"
[ -n "$VERSION" ] || { echo "terminal/VERSION is empty" >&2; exit 1; }

OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS" in
  Darwin) PLATFORM="macos"; YT_ASSET="yt-dlp_macos" ;;
  Linux)  PLATFORM="linux"; YT_ASSET="yt-dlp_linux" ;;
  *) echo "Unsupported OS: $OS (use package-release.ps1 on Windows)" >&2; exit 1 ;;
esac
case "$ARCH" in
  arm64|aarch64) ARCH_TAG="arm64" ;;
  x86_64|amd64)  ARCH_TAG="x64" ;;
  *) ARCH_TAG="x64" ;;
esac

NAME="wavy-terminal-$VERSION-$PLATFORM-$ARCH_TAG"
STAGE="$(mktemp -d)"
ROOT="$STAGE/$NAME"
mkdir -p "$ROOT/bin" release-dist
trap 'rm -rf "$STAGE"' EXIT

echo "Packaging $NAME ..."
for f in "$SCRIPT_DIR"/*.mjs "$SCRIPT_DIR"/VERSION "$SCRIPT_DIR"/README.md \
         "$SCRIPT_DIR"/wavy.cmd "$SCRIPT_DIR"/wavy \
         "$SCRIPT_DIR"/install.ps1 "$SCRIPT_DIR"/install.sh \
         "$SCRIPT_DIR"/uninstall.ps1 "$SCRIPT_DIR"/uninstall.sh \
         "$SCRIPT_DIR"/package.json; do
  [ -f "$f" ] && cp "$f" "$ROOT/"
done
chmod +x "$ROOT/wavy" "$ROOT/wavy-tui.mjs" 2>/dev/null || true

# Keep the npm manifest version in step with VERSION.
if [ -f "$ROOT/package.json" ] && command -v node >/dev/null 2>&1; then
  node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));p.version=process.argv[2];fs.writeFileSync(process.argv[1],JSON.stringify(p,null,2)+'\n')" "$ROOT/package.json" "$VERSION"
fi

echo "Downloading latest $YT_ASSET ..."
curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YT_ASSET" -o "$ROOT/bin/yt-dlp"
chmod +x "$ROOT/bin/yt-dlp"

ZIP="release-dist/$NAME.zip"
rm -f "$ZIP"
if command -v zip >/dev/null 2>&1; then
  (cd "$STAGE" && zip -qr "$OLDPWD/$ZIP" "$NAME")
elif command -v python3 >/dev/null 2>&1; then
  python3 - "$STAGE" "$NAME" "$ZIP" <<'PY'
import os, sys, zipfile
stage, name, out = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for dirpath, _, files in os.walk(os.path.join(stage, name)):
        for f in files:
            full = os.path.join(dirpath, f)
            z.write(full, os.path.relpath(full, stage))
PY
else
  echo "Need zip or python3 to build the package" >&2; exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  (cd release-dist && sha256sum "$NAME.zip" > "$NAME.zip.sha256")
else
  HASH="$(shasum -a 256 "release-dist/$NAME.zip" | awk '{print $1}')"
  echo "$HASH  $NAME.zip" > "$ZIP.sha256"
fi

echo
echo "[ok] $ZIP"
echo "[ok] $ZIP.sha256"
python3 -m zipfile -l "$ZIP" 2>/dev/null || true
echo
echo "Upload with:  gh release upload v$VERSION release-dist/$NAME.zip $ZIP.sha256 --clobber"
