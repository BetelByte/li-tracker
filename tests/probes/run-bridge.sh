#!/bin/sh
# Explicit opt-in; use the local tag, never the installed app's data or settings.
set -eu
umask 077
probe=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
lumi=$HOME/Lumiverse
rev=$(git -C "$lumi" rev-parse 'v1.3.0^{commit}')
[ "$rev" = 97860421bd2a5f35ea33d20534788e44bde9eb59 ] || { echo 'Unexpected Lumiverse tag' >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
# Export tracked source only (not even the checkout's bunfig). Use existing dependencies.
git -C "$lumi" archive "$rev" src > "$work/src.tar"
tar -xf "$work/src.tar" -C "$work"
ln -s "$lumi/node_modules" "$work/node_modules"
cp -R "$probe/../../src" "$work/tracker"
cp "$probe/bridge.mjs" "$work/bridge.mjs"
cd "$work"
# Start with an empty environment, including proxy variables.
exec_cmd=$(command -v bun)
env -i HOME="$PWD" TMPDIR="$PWD" DATA_DIR="$PWD/data" PATH="$PATH" \
  "$exec_cmd" --no-install --no-env-file bridge.mjs
