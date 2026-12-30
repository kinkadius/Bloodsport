#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools/rollback-bin/bin:$PATH"
out="$PWD/.tools/netcode"
target="$PWD/.tools/netcode-target"
cargo build --manifest-path tests/netcode/Cargo.toml --target-dir "$target" \
  --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-name probe --out-dir "$out" \
  "$target/wasm32-unknown-unknown/release/bloodsport_probe.wasm"
