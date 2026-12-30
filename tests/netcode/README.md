# Rollback bridge and invitation checks

Run these optional tests from the repository root. The [offline game build](../../README.md#build-and-check) produces the only gameplay module used here. The playable HTML does not import the Rust module, adapter or handshake.

## Setup

Use the ordinary build prerequisites, Playwright with Chromium, Rust with Cargo and the WebAssembly target. The commands below install test tools under the ignored `.tools/` directory. Run setup with registry access once. Use the same wasm-bindgen CLI version as [the lockfile](Cargo.lock).

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.131 --root "$PWD/.tools/rollback-bin" wasm-bindgen-cli
cargo install --locked --version 0.15.0 --root "$PWD/.tools/rollback-bin" matchbox_server
cargo fetch --locked --manifest-path tests/netcode/Cargo.toml --target wasm32-unknown-unknown
```

## Run from the repository root

```sh
./build.sh
node tests/forced-rollback.mjs
node tests/rollback.cjs
node tests/netcode/adapter.mjs
node tests/netcode/handshake.mjs
CARGO_NET_OFFLINE=true ./tests/netcode/build.sh
node tests/netcode/rollback.cjs
export PATH="$PWD/.tools/rollback-bin/bin:$PATH"
node tests/netcode/transport.cjs
```

Use modern Chromium with WebAssembly, ES modules, typed-array Base64 and WebRTC. Set `CHROME_BIN` to select a local Chrome executable. The [test crate](Cargo.toml) locks dependencies for the reusable [Rust library](../../netcode/Cargo.toml). Generated bindings, WASM, Cargo outputs and the deliberate mismatch stay under `.tools/`.

## Stepping and ownership

1. The [adapter](../../src/netcode/rollback.js) creates one isolated Blood instance from the packaged module and ABI. It restores the local agreed tick-zero snapshot after checking format, build, rules, move data and field layout. The caller must use a matching module and payload. Blood owns every Match field and consumes absolute P1 then P2 masks through `bs_step2`. No browser clock, effects or networking enter the simulation.
2. Construct one [Driver](../../netcode/src/lib.rs) per machine with a two-player GGRS socket and that endpoint's seat (0 or 1). Poll for synchronization. Call `step` with a canonical player sample. Check `frame()` for progress. A stall can still return corrected rows. The driver retains the first sample across retries, predicts held inputs without repeating interruption bit 1024 and rejects further steps after a callback failure. The host must drop failed sessions.
3. The driver accepts prediction limits 1 through 12. Machine capacity must exceed the limit by at least one because a recovery can append before confirmation. GGRS 0.13 counts from the last confirmed index and treats startup separately. The driver uses a GGRS window one larger than the limit and stops at the limit even before the first confirmation. These are harness bounds. Other roster or network conditions require their own performance measurements.
4. Rust processes save, load and advance requests in returned order. A pre-input save copies a detached Int32Array into a GGRS-owned vector. Its ten metadata words encode cell and snapshot formats, package and layout tags, a four-word random local owner, protocol frame and Match checksum. The 305 Match words follow in ABI order. The adapter validates a borrowed load synchronously and drops the replaced suffix. Cells never travel between peers. A phase-3 finish freezes Blood while protocol frames drain and can still be rewound.
5. Only after all corrections does the driver seal the contiguous confirmed prefix. Each returned row identifies input tick N, its ordered pair, post-step snapshot N+1, checksum and ordered events. Publish only these events once, keyed by tick, actor and sequence. The diagnostic checksum is 32-bit FNV-1a over Match words, least-significant byte first, excluding all cell metadata. It provides no authentication. The harness compares both peers to a full independent replay. The driver does not exchange diagnostic checksums with a remote peer.

## Local verification

The [direct test](adapter.mjs) corrupts cells and withdraws provisional results in a deliberately enlarged adapter-only history. The [original local driver](../../src/rollback.js) remains available for comparison.

The [browser test](rollback.cjs) runs two GGRS sessions with separate Blood memories against [uninterrupted Node replay](../../tools/replay.mjs). It checks every confirmed pair, all state words, checksums, event identities and results. The [queue harness](src/lib.rs) discards the first send of a gap, holds later messages and releases them reversed with a duplicate. Another schedule holds one direction at a time. Retry samples change during stalls. A final neutral advance drains confirmations. On active recordings that extra step remains unconfirmed and the session is discarded.

The test also changes one valid input and exports the shortest divergent prefix. The following command must report `cpu.pose` at input tick 4, checkpoint 5, with exit status 1.

```sh
node tools/replay.mjs --repro .tools/bridge-repro.json
```

Reported timings cover a single peer's scheduler call including callbacks. They exclude packet delivery, reference checks, rendering, devices and audio. The separate warmed microbenchmark copies a synthetic cell across the JS/Rust boundary and back. Browser clock rounding can produce zeroes.

## Invitation and first input

Use [one handshake](../../src/netcode/handshake.js) per invitation and endpoint. The host binds the sender to the connected peer, chooses a fresh shared session ID, orders both player IDs, and builds its own starting Blood state. Pass the local `bs_clean` function as `clean`. Both endpoints begin before processing traffic. Forward every object in `send` as JSON over a reliable control channel. Feed decoded messages to `receive`, continue calling `poll` through preparation and use `cancel` to leave.

Protocol 1 checks the entire versioned offer, including player order, kits and Super Arts, seed, versus settings, initial Match and first tick. A ready acknowledges the offer. Both sides commit after matching offers and readiness. The one-shot `start` means prepared. Submit one local tick-zero mask via `submit`. Only the one-shot `play` result from submit or receive permits the first step, using the agreed pair in slot order. No prediction is allowed for that pair. Clients can receive permission at different times. Forward late aborts, stop on cancellation, rejection, timeout or connection loss and retry with new instances and a fresh ID.

The [fixtures](handshake.mjs) exercise reordering, duplicate messages, cancellation races, incompatible content and retries. The [same-host test](transport.cjs) runs two Chromium processes and loopback HTTP and Matchbox signaling on temporary ports. The [endpoints](src/transport.rs) disable external ICE servers. They exchange control messages including duplicate readiness, test rejection, cancellation and a simulated deadline, then agree on the first pair without advancing Blood. A separate unordered zero-retransmit channel exchanges numbered samples. The test also checks unavailable signaling. Combined GGRS gameplay over WebRTC, LAN, NAT traversal, TURN and genuine remote play require separate trials.
