#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$PWD/.tools:$PATH"
# Blood requires its database and cache outside any Git checkout. Give
# concurrent builds separate stores, including staged fighter builds.
store=$(mktemp -d "${TMPDIR:-/tmp}/bloodsport.XXXXXXXX")
trap 'rm -rf "$store"' EXIT
export BLOOD_CACHE_DIR="$store/cache" BLOOD_DB="$store/db"
mkdir -p .tools
node data/character-assets.mjs
node data/compile.mjs
if ! command -v wasm-ld >/dev/null && command -v rustc >/dev/null && [ -z "${BLOOD_WASM_LD:-}" ]; then
  BLOOD_WASM_LD="$(rustc --print sysroot)/lib/rustlib/$(rustc -vV | awk '/host:/{print $2}')/bin/gcc-ld/wasm-ld"
  export BLOOD_WASM_LD
fi
(
  cd engine
  blood check
  blood lint
  blood test
  blood build bloodsport --target wasm32-unknown-unknown --emit cdylib -o ../.tools/game.wasm
)
node pack.mjs
