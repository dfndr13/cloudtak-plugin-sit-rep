#!/usr/bin/env bash
#
# Sit Rep for CloudTAK - installer
#
# Usage, from a clone of https://github.com/dfndr13/cloudtak-plugin-area-report:
#     bash install.sh [--with-test-fixture] <path-to-your-CloudTAK-checkout>
#     bash install.sh --revert <path-to-your-CloudTAK-checkout>
#     bash install.sh --remove <path-to-your-CloudTAK-checkout>
#
# Install (each step is skipped if already done, so it is safe to re-run):
#   1. copies plugin/ (and this README) to app/plugins/area-report
#   2. copies the server part to api/stateless/lib/area-report.ts and
#      api/stateless/routes/plugin-area-report.ts
#   3. adds the .dockerignore / app/.gitignore exceptions for the plugin folder
#   4. only with --with-test-fixture: adds the plugin's routes to
#      api/test/fixtures/get_schema.json (needed only to run CloudTAK's API
#      tests; needs python3)
#
# --revert undoes the changes to files CloudTAK tracks in git (steps 3-4) and
# keeps the plugin folder and server part, so `git pull` in CloudTAK works. Re-run
# the installer after the pull. --remove does the same and also deletes the
# plugin folder and server part (uninstall).
#
# Files in CloudTAK this installer changes are listed in package.json
# (cloudtakMarketplace.touches).
#
# It changes files only. Rebuild CloudTAK afterwards:
#     docker compose up -d --build api
set -euo pipefail

MIN_CLOUDTAK="14.17.0"   # oldest CloudTAK this works with; keep equal to package.json and README.md

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE=install
FIXTURE_OPT=0
CT=""

usage() {
    echo "Usage: bash $0 [--with-test-fixture | --revert | --remove] <path-to-your-CloudTAK-checkout>" >&2
    exit 1
}

for arg in "$@"; do
    case "$arg" in
        --with-test-fixture) FIXTURE_OPT=1 ;;
        --revert) MODE=revert ;;
        --remove) MODE=remove ;;
        -h|--help) usage ;;
        -*) echo "Unknown option: $arg" >&2; usage ;;
        *) [ -z "$CT" ] || usage; CT="$arg" ;;
    esac
done

[ -n "$CT" ] || usage
CT="$(cd "$CT" && pwd)"

if [ ! -f "$CT/app/plugin.ts" ] || [ ! -d "$CT/api/stateless/routes" ]; then
    echo "ERROR: $CT does not look like a CloudTAK checkout (no app/plugin.ts)." >&2
    exit 1
fi

say() { printf '  %-28s %s\n' "$1" "$2"; }

FIXTURE_REL="api/test/fixtures/get_schema.json"
FIXTURE="$CT/$FIXTURE_REL"
DEST="$CT/app/plugins/area-report"
ROUTE="$CT/api/stateless/routes/plugin-area-report.ts"
ENGINE="$CT/api/stateless/lib/area-report.ts"

# The plugin's routes in CloudTAK's test route list.
fixture_py() {
    python3 - "$1" "$FIXTURE" <<'PY'
import json, sys
action, path = sys.argv[1], sys.argv[2]
raw = open(path).read()
data = json.loads(raw)
routes = {
    "GET /area-report/search": {"body": False, "query": True, "res": True},
    "GET /area-report/area/:id": {"body": False, "query": False, "res": True},
    "POST /area-report": {"body": True, "query": False, "res": True},
}
removed = [k for k in routes if k in data and action == "remove"]
for k in removed:
    del data[k]
added = []
if action == "add":
    added = [k for k in routes if k not in data]
    for k in added:
        data[k] = routes[k]
if added or removed:
    out = json.dumps(data, indent=4)
    if raw.endswith("\n"):
        out += "\n"
    open(path, "w").write(out)
print("changed" if (added or removed) else "unchanged")
PY
}

# Is $CT a git checkout we can compare against?
in_git() { git -C "$CT" rev-parse --verify -q HEAD >/dev/null 2>&1; }

# After an undo: if the file now matches CloudTAK's committed copy except for
# formatting, put the committed copy back byte for byte so `git pull` sees no
# change. Anything else in the file is the user's own and is left alone.
match_committed() {
    local rel="$1" kind="$2"
    in_git || return 0
    git -C "$CT" ls-files --error-unmatch -- "$rel" >/dev/null 2>&1 || return 0
    git -C "$CT" diff --quiet -- "$rel" && return 0
    local tmp
    tmp="$(mktemp)"
    git -C "$CT" show "HEAD:$rel" > "$tmp"
    if [ "$kind" = json ]; then
        if python3 -c 'import json,sys; sys.exit(json.load(open(sys.argv[1])) != json.load(open(sys.argv[2])))' "$CT/$rel" "$tmp"; then
            cat "$tmp" > "$CT/$rel"
        fi
    fi
    rm -f "$tmp"
    if ! git -C "$CT" diff --quiet -- "$rel"; then
        say "$rel" "has other local changes (kept)"
    fi
}

# Remove one exact line we appended to an ignore file.
drop_line() {
    local file="$1" line="$2"
    [ -f "$file" ] && grep -qxF -- "$line" "$file" || return 1
    local tmp
    tmp="$(mktemp)"
    grep -vxF -- "$line" "$file" > "$tmp" || true
    cat "$tmp" > "$file"
    rm -f "$tmp"
}

undo_core() {
    # 3. Ignore-file exceptions
    if drop_line "$CT/.dockerignore" '!app/plugins/area-report'; then
        say ".dockerignore" "exception removed"
        match_committed .dockerignore text
    else
        say ".dockerignore" "nothing to undo"
    fi
    if drop_line "$CT/app/.gitignore" '!plugins/area-report/'; then
        say "app/.gitignore" "exception removed"
        match_committed app/.gitignore text
    else
        say "app/.gitignore" "nothing to undo"
    fi

    # 4. Test route list
    if [ -f "$FIXTURE" ] && command -v python3 >/dev/null 2>&1; then
        if [ "$(fixture_py remove)" = changed ]; then
            say "test route list" "routes removed"
            match_committed "$FIXTURE_REL" json
        else
            say "test route list" "nothing to undo"
        fi
    fi
}

if [ "$MODE" != install ]; then
    echo "Undoing Sit Rep's changes to CloudTAK's own files in $CT"
    undo_core
    if [ "$MODE" = remove ]; then
        rm -rf "$DEST"
        say "plugin folder" "removed"
        rm -f "$ROUTE" "$ENGINE"
        say "server part" "removed"
        echo
        echo "Done. Rebuild CloudTAK without Sit Rep:"
    else
        echo
        echo "Done. The plugin folder and server part are kept. After updating CloudTAK"
        echo "(git pull), run the installer again and rebuild:"
        echo "    bash $HERE/install.sh $CT"
    fi
    echo "    cd $CT && docker compose up -d --build api"
    exit 0
fi

# Too old a CloudTAK would fail to build: stop before changing anything
ct_version=""
for f in package.json api/package.json; do
    [ -f "$CT/$f" ] || continue
    ct_version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([0-9][0-9.]*\).*/\1/p' "$CT/$f" | sed -n 1p)"
    [ -z "$ct_version" ] || break
done
if [ -z "$ct_version" ]; then
    echo "ERROR: cannot read the CloudTAK version in $CT. Nothing was changed." >&2
    exit 1
fi
if [ "$(printf '%s\n' "$MIN_CLOUDTAK" "$ct_version" | sort -V | sed -n 1p)" != "$MIN_CLOUDTAK" ]; then
    echo "ERROR: Sit Rep needs CloudTAK v$MIN_CLOUDTAK or newer; this is v$ct_version. Nothing was changed." >&2
    exit 1
fi

echo "Installing Sit Rep for CloudTAK into $CT"

# 1. Plugin folder (browser part only - the server route must not sit under
#    app/plugins, where CloudTAK's web-app type check would pick it up)
rm -rf "$DEST"
mkdir -p "$DEST"
cp -r "$HERE"/plugin/. "$DEST"/
cp "$HERE/README.md" "$DEST/README.md"
say "plugin folder" "copied"

# 2. Server part: the report engine and its routes
copy_server() {
    if [ -f "$2" ] && cmp -s "$1" "$2"; then
        say "$3" "already up to date"
    else
        cp "$1" "$2"
        say "$3" "copied"
    fi
}
copy_server "$HERE/server/area-report.ts" "$ENGINE" "report engine"
copy_server "$HERE/server/plugin-area-report.ts" "$ROUTE" "server route"

# 3. Ignore-file exceptions (CloudTAK leaves app/plugins/* out of the image)
if [ -f "$CT/.dockerignore" ] && grep -q '^app/plugins/\*' "$CT/.dockerignore"; then
    if grep -qx '!app/plugins/area-report' "$CT/.dockerignore"; then
        say ".dockerignore" "already allows the plugin"
    else
        printf '!app/plugins/area-report\n' >> "$CT/.dockerignore"
        say ".dockerignore" "plugin allowed"
    fi
else
    say ".dockerignore" "no change needed"
fi

if [ -f "$CT/app/.gitignore" ] && grep -q '^plugins/\*' "$CT/app/.gitignore"; then
    if grep -qx '!plugins/area-report/' "$CT/app/.gitignore"; then
        say "app/.gitignore" "already tracks the plugin"
    else
        printf '!plugins/area-report/\n' >> "$CT/app/.gitignore"
        say "app/.gitignore" "plugin tracked"
    fi
else
    say "app/.gitignore" "no change needed"
fi

# 4. API route list used by CloudTAK's tests (opt-in: a running server
#    doesn't need it, and it is the file CloudTAK changes most often)
if [ "$FIXTURE_OPT" = 1 ]; then
    if [ -f "$FIXTURE" ] && command -v python3 >/dev/null 2>&1; then
        if [ "$(fixture_py add)" = changed ]; then
            say "test route list" "routes updated"
        else
            say "test route list" "already listed"
        fi
    else
        say "test route list" "skipped (no python3 or no fixture)"
    fi
else
    say "test route list" "not changed (use --with-test-fixture to run CloudTAK's API tests)"
fi

echo
echo "Done. Rebuild CloudTAK to load it:"
echo "    cd $CT && docker compose up -d --build api"
echo "Before updating CloudTAK (git pull), run: bash $HERE/install.sh --revert $CT"
