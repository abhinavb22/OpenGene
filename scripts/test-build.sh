#!/bin/bash
# Builds and opens "OpenGene Test": this checkout's code as a separate app, with
# its own settings, a purple icon and no updater. The installed OpenGene is
# neither closed nor changed.
set -euo pipefail
cd "$(dirname "$0")/../app"
npm run tauri build -- --bundles app --config src-tauri/tauri.test.conf.json -- --no-default-features
pkill -f "OpenGene Test.app/Contents/MacOS/opengene" && sleep 1 || true
open "../target/release/bundle/macos/OpenGene Test.app"
