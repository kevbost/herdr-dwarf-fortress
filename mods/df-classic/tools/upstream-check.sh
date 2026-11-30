#!/usr/bin/env bash
# Names the shipped mods that changed since the forked roles were last brought up to date.
# The manifest (tools/upstream.sha256) holds one sha256 per shipped main.js, no upstream code.
# A hash says a mod changed, not what: read the changelog (update-notes-cache.md in the
# Herdr home) between the two versions, then the shipped mod, and port behavior fixes.
# See AGENTS.md, "After a Herdr update".
#   tools/upstream-check.sh            compare the shipped mods with the manifest
#   tools/upstream-check.sh --record   rewrite the manifest from the shipped mods (the last step)
# HERDR_APP_HOME picks the home.
set -eu
HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$HERE/upstream.sha256"
MODS="workspace-status pane tabs workspace-chrome spaces agents new-menu"
VERSION="$(herdr-app --version | awk '{print $2}')"

hash_of() { [ -f "$HOME_DIR/mods/$1/main.js" ] || { echo "missing: $HOME_DIR/mods/$1/main.js" >&2; exit 2; }; shasum -a 256 "$HOME_DIR/mods/$1/main.js" | awk '{print $1}'; }

if [ "${1:-}" = "--record" ]; then
  for m in $MODS; do hash_of "$m" > /dev/null; done
  { echo "# herdr-app $VERSION"; for m in $MODS; do echo "$m $(hash_of "$m")"; done; } > "$MANIFEST"
  echo "recorded herdr-app $VERSION in $MANIFEST"
  exit 0
fi

if [ ! -f "$MANIFEST" ]; then
  echo "no manifest: review every forked role against the shipped mods, then run with --record"
  exit 1
fi

echo "manifest: $(head -1 "$MANIFEST" | sed 's/^# //'), installed: herdr-app $VERSION"
changed=0
for m in $MODS; do
  old="$(awk -v m="$m" '$1 == m {print $2}' "$MANIFEST")"
  if [ "$(hash_of "$m")" != "$old" ]; then echo "changed: $m"; changed=1; fi
done
[ "$changed" = 0 ] && echo "no shipped mod changed"
exit 0
