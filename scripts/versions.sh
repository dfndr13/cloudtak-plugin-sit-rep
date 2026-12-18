#!/usr/bin/env bash
# The plugin version and the minimum CloudTAK version are each written in several
# places, because TAK Portal, the installer and the panel read different ones. Fail
# if they differ.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

first() { sed -n "s/$1/\1/p" "$2" | sed -n 1p; }
bad=0
same() {
    local what="$1" want="$2" where="$3" have="$4"
    if [ -z "$want" ] || [ "$want" != "$have" ]; then
        echo "ERROR: $what is '$want' in package.json but '$have' in $where" >&2
        bad=1
    fi
}

v="$(first '^  "version": "\(.*\)".*' package.json)"
same version "$v" plugin/package.json "$(first '^  "version": "\(.*\)".*' plugin/package.json)"
same version "$v" plugin/version.ts "$(first "^export const VERSION = '\(.*\)';" plugin/version.ts)"
same version "$v" CHANGELOG.md "$(first '^## \([0-9.]*\).*' CHANGELOG.md)"

min="$(first '^    "minVersion": "\(.*\)".*' package.json)"
same "minimum CloudTAK" "$min" install.sh "$(first '^MIN_CLOUDTAK="\([0-9.]*\)".*' install.sh)"
same "minimum CloudTAK" "$min" README.md "$(first '^\*\*Minimum CloudTAK: v\([0-9.]*\)\*\*.*' README.md)"

[ "$bad" = 0 ] || exit 1
echo "Sit Rep $v, CloudTAK v$min or newer"
