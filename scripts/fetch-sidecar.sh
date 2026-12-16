#!/usr/bin/env bash
# ==============================================================================
# fetch-sidecar.sh — download the prldevops release binary for a platform and
# stage it into src-tauri/binaries, where bundle.resources in tauri.conf.json
# picks it up.
#
# Platform mapping (mirrors scripts/fetch-agent-binary.sh in the PLAI-client-app):
#   darwin         -> darwin-amd64 + darwin-arm64, combined with lipo into a
#                     universal "prldevops" (verified with lipo -verify_arch)
#   linux          -> linux-amd64
#   linux-arm64    -> linux-arm64
#   windows        -> windows-amd64 (prldevops.exe)
#   windows-arm64  -> windows-arm64 (prldevops.exe)
#
# Releases publish an md5 sidecar per asset; we verify the downloaded archive
# against it before extracting.
#
# Usage (CI / local):
#   scripts/fetch-sidecar.sh --platform darwin --release-version v1.2.0
#   scripts/fetch-sidecar.sh --platform linux
#   scripts/fetch-sidecar.sh --platform windows --release-version v1.2.0 --dry-run
#   scripts/fetch-sidecar.sh --platform linux --skip
#
# Flags:
#   --platform        darwin | linux | linux-arm64 | windows | windows-arm64
#                     (also accepted: macos/darwin/universal-apple-darwin/
#                      aarch64-apple-darwin/x86_64-apple-darwin,
#                      x86_64-unknown-linux-gnu, aarch64-unknown-linux-gnu,
#                      x86_64-pc-windows-msvc, aarch64-pc-windows-msvc)
#   --release-version Tag to fetch (default: latest release)
#   --staging-dir     Where to stage the binary (default: src-tauri/binaries)
#   --dry-run         Print the resolved plan without network access or files
#   --skip            Exit 0 immediately (offline builds)
#   --if-missing      Skip the download when the target binary is already staged
#   --help
#
# Env:
#   GH_TOKEN          Required to download releases (gh CLI also honors it).
#   SKIP_SIDECAR_FETCH=1 — same as --skip.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

RELEASE_REPO="Parallels/prl-devops-service"
STAGING_DIR_DEFAULT="$ROOT_DIR/src-tauri/binaries"

PLATFORM=""
RELEASE_VERSION=""
STAGING_DIR=""
DRY_RUN=0
SKIP=0
IF_MISSING=0

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

need_value() { [ $# -ge 2 ] || die "$1 requires a value"; }

while [ $# -gt 0 ]; do
  case "$1" in
  --platform) need_value "$@"; PLATFORM="$2"; shift 2 ;;
  --release-version) need_value "$@"; RELEASE_VERSION="$2"; shift 2 ;;
  --staging-dir) need_value "$@"; STAGING_DIR="$2"; shift 2 ;;
  --dry-run) DRY_RUN=1; shift ;;
  --skip) SKIP=1; shift ;;
  --if-missing) IF_MISSING=1; shift ;;
  -h|--help) usage ;;
  *) die "unknown argument: $1 (see --help)" ;;
  esac
done

[ -n "$PLATFORM" ] || { usage; }
if [ -z "$STAGING_DIR" ]; then
  STAGING_DIR="$STAGING_DIR_DEFAULT"
fi

# --- platform normalization ──────────────────────────────────────────────────
normalize_platform() {
  case "$1" in
  darwin|macos|universal-apple-darwin|aarch64-apple-darwin|x86_64-apple-darwin) echo "darwin" ;;
  linux|x86_64-unknown-linux-gnu) echo "linux" ;;
  linux-arm64|aarch64-unknown-linux-gnu) echo "linux-arm64" ;;
  windows|x86_64-pc-windows-msvc) echo "windows" ;;
  windows-arm64|aarch64-pc-windows-msvc) echo "windows-arm64" ;;
  *) die "unsupported --platform: $1 (expected darwin | linux | linux-arm64 | windows | windows-arm64, or a cargo target triple)" ;;
  esac
}

PLATFORM="$(normalize_platform "$PLATFORM")"

FINAL_NAME="prldevops"
case "$PLATFORM" in
windows|windows-arm64) FINAL_NAME="prldevops.exe" ;;
esac

ASSET=""
case "$PLATFORM" in
darwin)
  ASSET="prldevops--darwin-amd64.tar.gz + prldevops--darwin-arm64.tar.gz (universal via lipo)"
  ;;
linux) ASSET="prldevops--linux-amd64.tar.gz" ;;
linux-arm64) ASSET="prldevops--linux-arm64.tar.gz" ;;
windows) ASSET="prldevops--windows-amd64.zip" ;;
windows-arm64) ASSET="prldevops--windows-arm64.zip" ;;
esac

# --- already-staged check (before any network access) ──────────────────────────

if [ "$IF_MISSING" -eq 1 ]; then
  staged="$STAGING_DIR/$FINAL_NAME"
  if [ -f "$staged" ] && [ -s "$staged" ]; then
    echo "=== fetch-sidecar ==="
    echo "  target already present ($staged) — skipping download"
    exit 0
  fi
fi

info() {
  echo "=== fetch-sidecar ==="
  echo "  release repo:      $RELEASE_REPO"
  echo "  release tag:       ${RELEASE_VERSION:-<latest release>}"
  echo "  app platform:      $PLATFORM"
  echo "  asset:             $ASSET"
  echo "  staging dir:       $STAGING_DIR"
  echo "  final name:        $FINAL_NAME"
}

# --- skip / dry-run (before any network access) ───────────────────────────────

if [ "$SKIP" -eq 1 ] || [ "${SKIP_SIDECAR_FETCH:-0}" = "1" ]; then
  echo "=== fetch-sidecar ==="
  echo "  SKIP_SIDECAR_FETCH=1 — skipping sidecar fetch"
  exit 0
fi

if [ "$DRY_RUN" -eq 1 ]; then
  info
  if [ "$PLATFORM" != "darwin" ]; then
    echo "  output:             $FINAL_NAME"
  fi
  echo "--- dry run: no download, no extraction, no staging ---"
  exit 0
fi

# --- release resolution ───────────────────────────────────────────────────────

if [ -z "$RELEASE_VERSION" ]; then
  RELEASE_VERSION="$(gh release view --repo "$RELEASE_REPO" --json tagName --jq '.tagName' 2>/dev/null)" \
    || die "could not resolve the latest release (use --release-version to pin)"
fi
[ -n "$RELEASE_VERSION" ] || die "could not resolve the release tag (use --release-version to pin)"

ASSET_DIR="$(mktemp -d)"
trap 'rm -rf "$ASSET_DIR"' EXIT

info

md5_of() {
  if command -v md5sum >/dev/null 2>&1; then
    md5sum "$1" | awk '{print $1}'
  else
    md5 -q "$1"
  fi
}

download_and_verify() {
  local asset="$1" archive sidecar expected actual
  echo "  downloading        $asset ..."
  gh release download "$RELEASE_VERSION" --repo "$RELEASE_REPO" \
    --pattern "$asset" --pattern "$asset.md5" -D "$ASSET_DIR" \
    || die "failed to download $asset from release $RELEASE_VERSION"
  archive="$ASSET_DIR/$asset"
  sidecar="$ASSET_DIR/$asset.md5"
  [ -f "$archive" ] || die "missing asset $asset in release $RELEASE_VERSION"
  [ -f "$sidecar" ] || die "missing md5 sidecar for $asset"
  expected="$(awk 'NR==1 {print $1}' "$sidecar" | tr 'A-F' 'a-f')"
  actual="$(md5_of "$archive")"
  [ -n "$expected" ] && [ "$expected" = "$actual" ] \
    || die "md5 mismatch for $asset (expected $expected, got $actual)"
  echo "  md5 verified       $actual"
}

# --- main ──────────────────────────────────────────────────────────────────────

mkdir -p "$STAGING_DIR"

if [ "$PLATFORM" = "darwin" ]; then
  INTEL="prldevops--darwin-amd64.tar.gz"
  ARM="prldevops--darwin-arm64.tar.gz"
  download_and_verify "$INTEL"
  download_and_verify "$ARM"
  command -v lipo >/dev/null 2>&1 || die "lipo is required to bundle the macOS sidecar"
  mkdir -p "$ASSET_DIR/intel" "$ASSET_DIR/arm"
  tar -xzf "$ASSET_DIR/$INTEL" -C "$ASSET_DIR/intel"
  tar -xzf "$ASSET_DIR/$ARM" -C "$ASSET_DIR/arm"
  [ -f "$ASSET_DIR/intel/prldevops" ] || die "missing prldevops in $INTEL"
  [ -f "$ASSET_DIR/arm/prldevops" ] || die "missing prldevops in $ARM"
  lipo -create "$ASSET_DIR/intel/prldevops" "$ASSET_DIR/arm/prldevops" -output "$STAGING_DIR/$FINAL_NAME"
  lipo -info "$STAGING_DIR/$FINAL_NAME"
  lipo "$STAGING_DIR/$FINAL_NAME" -verify_arch x86_64
  lipo "$STAGING_DIR/$FINAL_NAME" -verify_arch arm64
  chmod +x "$STAGING_DIR/$FINAL_NAME"
  echo "  lipo verified      universal prldevops (x86_64 + arm64)"
else
  case "$PLATFORM" in
  linux) ASSET_LIST=("prldevops--linux-amd64.tar.gz") ;;
  linux-arm64) ASSET_LIST=("prldevops--linux-arm64.tar.gz") ;;
  windows) ASSET_LIST=("prldevops--windows-amd64.zip") ;;
  windows-arm64) ASSET_LIST=("prldevops--windows-arm64.zip") ;;
  esac
  ARCHIVE="${ASSET_LIST[0]}"
  download_and_verify "$ARCHIVE"
  mkdir -p "$ASSET_DIR/extract"
  case "$PLATFORM" in
  linux|linux-arm64) tar -xzf "$ASSET_DIR/$ARCHIVE" -C "$ASSET_DIR/extract" ;;
  windows|windows-arm64) unzip -o "$ASSET_DIR/$ARCHIVE" -d "$ASSET_DIR/extract" >/dev/null ;;
  esac
  [ -f "$ASSET_DIR/extract/$FINAL_NAME" ] || die "missing $FINAL_NAME in $ARCHIVE"
  mv "$ASSET_DIR/extract/$FINAL_NAME" "$STAGING_DIR/$FINAL_NAME"
  case "$PLATFORM" in
  windows|windows-arm64) ;;
  *) chmod +x "$STAGING_DIR/$FINAL_NAME" ;;
  esac
fi

echo "=== staged ==="
ls -la "$STAGING_DIR"
echo "Done: $FINAL_NAME staged in $STAGING_DIR"
