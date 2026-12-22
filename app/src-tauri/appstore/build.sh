#!/bin/bash
# Builds the Mac App Store package: appstore/OpenGene.pkg
# Needs, once: the "Apple Distribution" and "3rd Party Mac Developer Installer"
# (shown as "Mac Installer Distribution") certificates in the login keychain,
# the Mac App Store provisioning profile saved as
# appstore/OpenGene.provisionprofile, and 2535BCAZHN replaced in
# appstore/OpenGene.entitlements.
# Usage: appstore/build.sh "Apple Distribution: Name (2535BCAZHN)" "3rd Party Mac Developer Installer: Name (2535BCAZHN)"
set -euo pipefail
APP_SIGN="${1:?application signing identity}"
PKG_SIGN="${2:?installer signing identity}"
cd "$(dirname "$0")/../.."          # app/
export APPLE_SIGNING_IDENTITY="$APP_SIGN"
# Universal needs both Rust targets (rustup); a Homebrew Rust has only the
# machine's own, so that builds for Apple silicon alone.
if command -v rustup >/dev/null; then
  rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
  TARGET=universal-apple-darwin
else
  TARGET=aarch64-apple-darwin
fi
npm run tauri build -- --bundles app --target "$TARGET" \
  --config src-tauri/tauri.appstore.conf.json \
  -- --no-default-features   # no self-updater: the App Store does that
APP="../target/$TARGET/release/bundle/macos/OpenGene.app"
xcrun productbuild --sign "$PKG_SIGN" --component "$APP" /Applications src-tauri/appstore/OpenGene.pkg
echo "Upload src-tauri/appstore/OpenGene.pkg with the Transporter app."
