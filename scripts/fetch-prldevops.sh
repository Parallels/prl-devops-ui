#!/usr/bin/env bash
# ==============================================================================
# fetch-prldevops.sh — download the prldevops CLI release binary for the
# current platform and stage it into src-tauri/binaries, where the
# `bundle.resources` glob in tauri.conf.json picks it up.
#
# Platforms: linux | macos | windows (+ -arm64 variants). The macOS universal
# build downloads the darwin-amd64/darwin-arm64 assets and combines them with
# lipo, exactly like the client-app's agent fetch.
#
# The staged file is always named "prldevops" ("prldevops.exe" on Windows),
# in Git's eyes ignored under src-tauri/binaries/.
#
# Usage (CI):
#   GH_TOKEN=$TOKEN scripts/fetch-prldevops.sh --platform macos
#   scripts/fetch-prldevops.sh --platform linux --tag v1.1.9
#
# Offline dry run:
#   scripts/fetch-prldevops.sh --platform macos --release-version 1.1.9 --dry-run
# ==============================================================================
set -euo pipefail

PLATFORM=""
RELEASE_VERSION=""
TAG=""
REPO="Parallels/prl-devops-service"
STAGING_DIR="src-tauri/binaries"
DRY_RUN=0

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

need_value() {
  [ $# -ge 2 ] || die "$1 requires a value"
}

while [ $# -gt 0 ]; do
  case "$1" in
  --platform) need_value "$@"; PLATFORM="$2"; shift 2 ;;
  --release-version) need_value "$@"; RELEASE_VERSION="$2"; shift 2 ;;
  --tag) need_value "$@"; TAG="$2"; shift 2 ;;
  --repo) need_value "$@"; REPO="$2"; shift 2 ;;
  --staging-dir) need_value "$@"; STAGING_DIR="$2"; shift 2 ;;
  --dry-run) DRY_RUN=1; shift ;;
  -h|--help) usage ;;
  *) die "unknown argument: $1 (see --help)" ;;
  esac
done

[ -n "$PLATFORM" ] || { usage; }

case "$PLATFORM" in
linux|macos|windows|linux-arm64|windows-arm64) ;;
*) die "unsupported platform: $PLATFORM (expected linux | macos | windows | linux-arm64 | windows-arm64)" ;;
esac

# --- platform → release asset -------------------------------------------------

case "$PLATFORM" in
linux)        ASSET="prldevops--linux-amd64.tar.gz" ;;
linux-arm64)  ASSET="prldevops--linux-arm64.tar.gz" ;;
# macOS uses lipo: the two darwin-amd64/darwin-arm64 assets below, never ASSET.
macos)        ASSET="" ;;
windows)      ASSET="prldevops--windows-amd64.zip" ;;
windows-arm64) ASSET="prldevops--windows-arm64.zip" ;;
*) die "unsupported platform: $PLATFORM" ;;
esac

# --- macOS universal: two lipo inputs ------------------------------------------

if [ "$PLATFORM" = "macos" ]; then
  MAC_INTEL_ASSET="prldevops--darwin-amd64.tar.gz"
  MAC_ARM_ASSET="prldevops--darwin-arm64.tar.gz"
fi

FINAL_NAME="prldevops"
case "$PLATFORM" in
windows|windows-arm64) FINAL_NAME="prldevops.exe" ;;
esac

echo "=== fetch-prldevops ==="
echo "  repo:         $REPO"
echo "  platform:     $PLATFORM"
echo "  target:       $STAGING_DIR/$FINAL_NAME"

# --- resolve the release tag ---------------------------------------------------

if [ -n "$TAG" ]; then
  RELEASE_TAG="$TAG"
elif [ -n "$RELEASE_VERSION" ]; then
  # Accept a bare version (1.1.9) or a full tag (v1.1.9).
  if [[ "$RELEASE_VERSION" == v* ]]; then
    RELEASE_TAG="$RELEASE_VERSION"
  else
    RELEASE_TAG="v$RELEASE_VERSION"
  fi
else
  if [ "$DRY_RUN" -eq 1 ]; then
    RELEASE_TAG="<resolved at run time: latest stable release>"
  else
    [ -n "${GH_TOKEN:-}" ] || die "GH_TOKEN is required to resolve the latest release (or pass --tag/--release-version)"
    RELEASE_TAG="$(gh release view --repo "$REPO" --json tagName --jq '.tagName')"
  fi
fi

echo "  release tag:  $RELEASE_TAG"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "--- dry run: no network, no files touched ---"
  exit 0
fi

[ -n "${GH_TOKEN:-}" ] || die "GH_TOKEN is required to download the release"
command -v gh >/dev/null 2>&1 || die "gh CLI is required"

mkdir -p "$STAGING_DIR"

# --- checksum helpers ----------------------------------------------------------

md5_of() {
  if command -v md5sum >/dev/null 2>&1; then
    md5sum "$1" | awk '{print $1}'
  else
    md5 -q "$1" 2>/dev/null || md5 -r "$1" | tr -d ' '
  fi
}

verify_asset() {
  local asset="$1"
  local expected actual
  expected="$(awk 'NR==1 {print $1}' "$STAGING_DIR/$asset.md5" | tr 'A-F' 'a-f')"
  actual="$(md5_of "$STAGING_DIR/$asset")"
  [ -n "$expected" ] && [ "$expected" = "$actual" ] || die "checksum mismatch for $asset (expected $expected, got $actual)"
  echo "  md5 verified: $actual"
}

download_verified_asset() {
  local asset="$1"
  rm -f "$STAGING_DIR/$asset" "$STAGING_DIR/$asset.md5"
  echo "Downloading $asset from $REPO@$RELEASE_TAG ..."
  gh release download "$RELEASE_TAG" --repo "$REPO" \
    --pattern "$asset" --pattern "$asset.md5" -D "$STAGING_DIR"
  [ -f "$STAGING_DIR/$asset" ] || die "missing asset $asset in release $RELEASE_TAG"
  [ -f "$STAGING_DIR/$asset.md5" ] || die "missing checksum for $asset"
  verify_asset "$asset"
}

# --- download + stage ----------------------------------------------------------

if [ "$PLATFORM" = "macos" ]; then
  # Universal binary: same release's darwin-amd64 + darwin-arm64 combined with
  # lipo (mirrors the client-app's agent bundling).
  command -v lipo >/dev/null 2>&1 || die "lipo is required to bundle the macOS sidecar"
  download_verified_asset "$MAC_INTEL_ASSET"
  download_verified_asset "$MAC_ARM_ASSET"
  mkdir -p "$STAGING_DIR/.lipo-work"
  tar -xzf "$STAGING_DIR/$MAC_INTEL_ASSET" -C "$STAGING_DIR/.lipo-work"
  cp "$STAGING_DIR/.lipo-work/prldevops" "$STAGING_DIR/.prldevops-amd64"
  rm -rf "$STAGING_DIR/.lipo-work"
  mkdir -p "$STAGING_DIR/.lipo-work"
  tar -xzf "$STAGING_DIR/$MAC_ARM_ASSET" -C "$STAGING_DIR/.lipo-work"
  cp "$STAGING_DIR/.lipo-work/prldevops" "$STAGING_DIR/.prldevops-arm64"
  rm -rf "$STAGING_DIR/.lipo-work"
  lipo -create "$STAGING_DIR/.prldevops-amd64" "$STAGING_DIR/.prldevops-arm64" -output "$STAGING_DIR/$FINAL_NAME"
  lipo "$STAGING_DIR/$FINAL_NAME" -info | grep -q "x86_64" || die "universal binary missing x86_64"
  lipo "$STAGING_DIR/$FINAL_NAME" -info | grep -q "arm64" || die "universal binary missing arm64"
  rm -f "$STAGING_DIR/.prldevops-amd64" "$STAGING_DIR/.prldevops-arm64"
  rm -f "$STAGING_DIR/$MAC_INTEL_ASSET" "$STAGING_DIR/$MAC_INTEL_ASSET.md5" \
    "$STAGING_DIR/$MAC_ARM_ASSET" "$STAGING_DIR/$MAC_ARM_ASSET.md5"
else
  download_verified_asset "$ASSET"
  case "$ASSET" in
  *.tar.gz)
    mkdir -p "$STAGING_DIR/.extract"
    tar -xzf "$STAGING_DIR/$ASSET" -C "$STAGING_DIR/.extract"
    cp "$STAGING_DIR/.extract/prldevops" "$STAGING_DIR/$FINAL_NAME"
    rm -rf "$STAGING_DIR/.extract"
    ;;
  *.zip)
    mkdir -p "$STAGING_DIR/.extract"
    unzip -q "$STAGING_DIR/$ASSET" -d "$STAGING_DIR/.extract"
    cp "$STAGING_DIR/.extract/prldevops.exe" "$STAGING_DIR/$FINAL_NAME"
    rm -rf "$STAGING_DIR/.extract"
    ;;
  esac
  rm -f "$STAGING_DIR/$ASSET" "$STAGING_DIR/$ASSET.md5"
fi

case "$PLATFORM" in
windows|windows-arm64) ;;
*) chmod +x "$STAGING_DIR/$FINAL_NAME" ;;
esac

echo "=== staged ==="
ls -la "$STAGING_DIR"
echo "Done: prldevops $RELEASE_TAG staged in $STAGING_DIR/$FINAL_NAME"
