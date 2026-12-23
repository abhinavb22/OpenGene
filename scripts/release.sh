#!/bin/bash
# Publishes the current commit as a new version: raises the version, commits,
# and pushes main and the tag. GitHub Actions then builds the installers, and
# installed copies offer the update the next time they start.
# Usage: scripts/release.sh [patch|minor|major]   (patch by default)
set -euo pipefail
cd "$(dirname "$0")/.."
CONF=app/src-tauri/tauri.conf.json
test -z "$(git status --porcelain)" || { echo "Commit your changes first."; exit 1; }
git fetch -q origin main --tags
git merge-base --is-ancestor origin/main HEAD || { echo "GitHub's main has commits this branch lacks: merge origin/main first."; exit 1; }

NEW=$(node -e '
  const part = { major: 0, minor: 1, patch: 2 }[process.argv[2] ?? "patch"];
  if (part === undefined) { console.error("Say patch, minor or major."); process.exit(1); }
  const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version.split(".").map(Number);
  console.log(v.map((n, i) => (i < part ? n : i === part ? n + 1 : 0)).join("."));
' "$CONF" "${1:-patch}")
if git rev-parse -q --verify "refs/tags/v$NEW" >/dev/null; then echo "v$NEW already exists."; exit 1; fi

# Only the version line, so the rest of the file keeps its formatting.
NEW="$NEW" perl -pi -e 's/^(  "version": ")[^"]+/$1$ENV{NEW}/' "$CONF"
git commit -qm "Release $NEW" "$CONF"
git tag "v$NEW"
git push --atomic origin HEAD:main "v$NEW"
echo "Pushed v$NEW. Watch it build: gh run list --workflow Release"
