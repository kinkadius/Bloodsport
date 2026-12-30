# Browser networking experiments

Run these optional tests from the repository root. The [offline game build](../../README.md#build-and-check) produces the only gameplay module used here. Neither test changes the playable HTML.

## Setup

Use the ordinary build prerequisites, Playwright with Chromium, Rust with Cargo and the WebAssembly target. The commands below install test tools under the ignored `.tools/` directory. Run setup with registry access once. Use the same wasm-bindgen CLI version as [the lockfile](Cargo.lock).

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.131 --root "$PWD/.tools/rollback-bin" wasm-bindgen-cli
cargo install --locked --version 0.15.0 --root "$PWD/.tools/rollback-bin" matchbox_server
cargo fetch --locked --manifest-path tests/netcode/Cargo.toml --target wasm32-unknown-unknown
```

## Offline comparison

```sh
./build.sh
node tests/forced-rollback.mjs
node tests/rollback.cjs
CARGO_NET_OFFLINE=true ./tests/netcode/build.sh
node tests/netcode/rollback.cjs
```

[The Rust harness](src/lib.rs) runs two GGRS sessions in a single offline browser with independent Blood memories. It sends real GGRS messages through in-memory queues. Each direction normally receives the preceding tick. During a gap the harness discards the first tick’s outgoing messages, holds subsequent messages, releases them in reverse order and repeats the newest. Later GGRS messages can carry earlier unacknowledged inputs.

With a GGRS window of 13, the startup case reaches 13 unconfirmed ticks. The [full match fixture](../forced-rollback.mjs) reaches 12 after a confirmed prefix. In both cases the next attempt stalls. The harness retries with the same local sample. The final protocol advance drains corrections, then the session is discarded without stepping Blood past the recording.

[The comparison](rollback.cjs) checks each confirmed pair, all Match words and ordered events against [uninterrupted replay](../../tools/replay.mjs). Each save copies one Match into a GGRS cell. A load writes its borrowed slice back synchronously. Only the initial checkpoint uses the versioned record. Raw cells belong to one session and never travel over the wire.

The output includes a warmed copy round trip and elapsed time per single-peer scheduler call, including Blood and test observation work. The browser clock can round short samples to zero. The test runs as fast as possible without rendering, device input, audio or real-time frame pacing.

## Same-host WebRTC

```sh
export PATH="$PWD/.tools/rollback-bin/bin:$PATH"
node tests/netcode/transport.cjs
```

[The transport test](transport.cjs) starts HTTP and Matchbox signaling on temporary loopback ports and launches two independent Chromium processes. [The endpoints](src/transport.rs) disable external ICE servers, exchange numbered inputs over an unordered, zero-retransmit data channel and check a new connection with signaling stopped. The test checks the received set and reports arrival order. It runs no GGRS session or gameplay over WebRTC. LAN, NAT traversal, TURN and remote play require separate trials.

The probes use modern Chromium APIs including WebAssembly, ES modules, typed-array Base64 methods and WebRTC data channels. Set `CHROME_BIN` to select a local Chrome executable. Generated JavaScript, WASM and Cargo outputs stay under `.tools/`.
