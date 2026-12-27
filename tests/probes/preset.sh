#!/bin/sh
# Run with: sh tests/probes/preset.sh
set -eu
umask 077
probe=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
lumi=$HOME/Lumiverse
rev=$(git -C "$lumi" rev-parse 'v1.3.0^{commit}')
[ "$rev" = 97860421bd2a5f35ea33d20534788e44bde9eb59 ] || exit 1
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
git -C "$lumi" archive "$rev" src > "$work/src.tar"
tar -xf "$work/src.tar" -C "$work"
ln -s "$lumi/node_modules" "$work/node_modules"
cp -R "$probe/../../src" "$work/tracker"
cp "$probe/preset.mjs" "$work/"
cp "$HOME/sluushi-li-suite-pages/downloads/li-prompt-modular-v5.json" "$work/published.json"
cd "$work"
env -i HOME="$PWD" PATH="$PATH" "$(command -v bun)" --no-install --no-env-file build tracker/backend.ts --target=bun --outfile=tracker.mjs
env -i HOME="$PWD" DATA_DIR="$PWD/data" TMPDIR="$PWD" PATH="$PATH" "$(command -v bun)" --no-install --no-env-file preset.mjs
