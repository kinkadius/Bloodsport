# Bloodsport

Bloodsport is an original 2D fighting game written in Blood and compiled to WebAssembly. Play Arcade against the CPU, use Local VS for two players on one computer, or step through an exchange in Practice.

## Play offline

Run `./build.sh` with the tools below. Open the generated `Bloodsport.html` in a desktop browser. The game embeds the engine, stage and four fighter packages in that file.

| Player 1 | Keyboard |
| --- | --- |
| Left, down, right | A, S, D or the arrow keys |
| Jump | Space or ↑ |
| Light, medium, heavy punch | U, I, O |
| Light, medium, heavy kick | J, K, L |
| Start or confirm | Enter |
| Pause or back | Esc |

Hold back to guard or down-back to guard low. Open **Controls** to remap keyboard, fightstick or gamepad inputs separately for each player. Use **Fighters** to choose both seats. Press **X** on the title screen for Local VS.

## Build and check

From the workspace root, use a Blood compiler with its standard library, Node.js and `wasm-ld`. The build checks `.tools/` and the executable search path. It can also use the Rust toolchain linker or `BLOOD_WASM_LD`. The regression suite was tested with Blood 0.0.28 and Node.js 26. Install Playwright and Chromium for the browser tests. Python 3 and Pillow are required only for the palette check.

```sh
./build.sh
node tests/character-assets.mjs
node tests/packages.mjs
node tests/records.mjs
node tests/sluice.mjs
node tests/wick.mjs
node tests/exchange.mjs
node tests/matchup.mjs
node tests/matrix.mjs
node tests/arcade.mjs
node tests/snapshots.mjs
node tests/rollback.mjs
node tests/forced-rollback.mjs
node tests/headless.mjs
node tests/rounds.mjs
node tests/traces.mjs
node tests/defense.mjs
node tests/damage.mjs
node tests/meter.mjs
node tests/routes.mjs
node tests/lab.mjs
node tests/animation.mjs
node tests/parity.mjs
node tests/browser.cjs
node tests/events.cjs
node tests/feedback.cjs
node tests/arts.cjs
node tests/roster.cjs
node tests/dummy.cjs
node tests/matrix.cjs
node tests/replay.cjs
node tests/rollback.cjs
node tests/controls.cjs
node tests/practice.cjs
```

The build compiles individual character cels into sheets and portraits before generating the Blood move table. Preserve the full [character package](characters/README.md), including source folders and editable cels, during integration. To check the generated files without rewriting them, run `node data/character-assets.mjs --check` and `node data/compile.mjs --check`.

The build then checks, lints and tests the Blood package, compiles it to WebAssembly and regenerates `Bloodsport.html`. The record checks run independently in Node. The browser, replay, Practice and controls checks use Playwright with Chromium. Controller reports are simulated. Set `CHROME_BIN` to use an installed Chrome executable.

[Device mapping](src/input.js) combines the keyboard and assigned controller for each player. [Controls](src/bindings.js) saves primary and alternate bindings locally by player, device ID and layout. Browser storage must be available for changes to survive a reload.

Arcade and Practice use `bs_step(ptr, keys)`. Local VS and recorded pairs use `bs_step2(ptr, p1_mask, p2_mask)` with the same `bs_pair(ptr, p1, p2, mode, distance)` configuration. Masks contain absolute directions and six independent attack bits defined in [engine/lib.blood](engine/lib.blood). `sim_tick` identifies the next input pair, starting at zero. It advances during freeze and round breaks. The round counter `frame` advances if either fighter can update. A super flash pauses both fighters and their projectiles. Individual stops pause only the affected action clocks. [The replay check](tests/replay.cjs) compares every match field in the rendered game against a separate WebAssembly instance in Node.

[Input recognition](engine/inputs.blood) stores nine samples per fighter, including facing at the time of each sample. `previous` is the latest absolute held mask. `pressed` and `released` describe changes since the preceding sample. Motion and charge windows count input ticks through freeze. Buffered commands count unfrozen action updates. Charge completion exposes a recognition signal. [Throws](engine/throws.blood) use LP + LK to throw or escape. Hold back to reverse the throw. Jin and Rei can crouch jab with down-back + LP + LK when free. The starter kits use their authored crouching commands. Tap down around floor contact to quick stand on eligible knockdowns.

Record the output of `bs_clean(mask)` after combining all devices for each player. Left and right together cancel horizontally. Up and down together cancel vertically. Blood applies this rule before sampling on both step paths. The other axis and attack bits survive. The browser sets bit `1024` on the first sample after focus loss or a control interruption such as opening the binding editor. Replaying this bit clears unfinished motions and charge so an interrupted input cannot complete a release command.

[Movement](engine/movement.blood) uses action updates for dash, takeoff and landing. [Contact](engine/collision.blood) tests the two fighters before applying results. Tap forward or back twice to dash. A quick down then up produces a longer jump. Hold back to guard high or down-back to guard low. Tap forward to [parry](engine/defense.blood) high or in the air, or down for a low parry. Release guard and tap during blockstun for a red parry.

### Rounds and replay

Win two rounds to take the match. Each round starts at 99. Blood counts 54 live updates per count and pauses the clock during shared stop and super freeze. A knockout takes precedence on the last update. Otherwise, the fighter with more life wins on time. A double knockout or equal life at time awards neither side a win. Play continues after the 120-tick break, even at one win each. Meter and the chosen arts carry between rounds. A fresh match clears the scores and meter. The count length and final draw policy are provisional.

Use [matchSnapshots](src/snapshots.js) with the published payload, WebAssembly exports and match pointer. Call `save()` just before pair N. The returned JSON contains the format, build, rules and data versions, next tick and every named Match field. `restore(checkpoint)` validates the complete record before writing to memory. `compare(expected,actual)` returns null or the first different field and values at the checkpoint boundary. [The snapshot tests](tests/snapshots.mjs) show how to resume in a fresh instance.

### Check a recording

Run `node tools/replay.mjs` after building. The [sample recording](tests/traces/replay.json) starts with a jump across the opponent and includes inputs during super freeze. The [replay tool](tools/replay.mjs) runs it twice, then restores a nonzero checkpoint in a fresh WebAssembly instance and checks every remaining tick. To compare two recordings and repeat the first mismatch, see the [replay format and commands](tests/traces/README.md#paired-replays).

The [local rollback driver](src/rollback.js) accepts the same input pairs. The [browser check](tests/rollback.cjs) delays one side at a time and compares corrected states, events and sound calls with an uninterrupted run. All inputs are delivered locally. This test opens no network session.

Run `node tests/forced-rollback.mjs` to delay both input streams through a full match and compare two local peers against a third simulation. The [reproduction instructions](tests/traces/README.md#reproduce-a-withdrawn-ko) show how to inspect a late parry that prevented a knockout.

The optional [networking checks](tests/netcode/README.md) exercise the [Rust GGRS driver](netcode/src/lib.rs) and [Blood adapter](src/netcode/rollback.js) with simulated delivery. A separate [invitation handshake](src/netcode/handshake.js) runs over Matchbox WebRTC between local browser processes. Arcade and Practice have no networking dependency.

### Test a character package

To exercise [independent air attacks and personal actions](data/README.md#airborne-normals-and-personal-actions) in a disposable roster, run `node tests/air-actions.mjs`. For a browser check, retain the fixture in a new directory with `node tests/air-actions.mjs --stage .tools/air-test` and run `node tests/air-guide.cjs .tools/air-test/Bloodsport.html`. These commands use the same build tools and keep the regular roster intact.

### Choose fighters

On the title screen or in Practice, open **Fighters** with B, controller Back or the menu button. Left and right change fighter. Up and down choose a side. Confirm with Start. Both sides can choose the same fighter. Tab swaps the pair. Start launches Arcade from the title. **Local VS** or X uses both players’ controls. M shows the selected fighters’ move lists.

Use **MP / MK** (P1 **I / K**) to cycle Super Arts for the highlighted fighter. Jin and Rei each have two choices. Their first art costs 100 dots. Sun Wheel costs 80 and Dusk Arc costs 88, each with room for two stocks. Enter two quarter-circles forward and punch for the first art or kick for the second. Use a quarter-circle forward with two punches for EX Wave or a quarter-circle back with two kicks for EX Cyclone. Press both buttons together. Each costs 40 dots. The move guide shows the selected art. Sluice and Wick have no authored Super Arts yet.

All four playable fighters use [character packages](characters/README.md). Sluice and Wick have starter kits and candidate artwork. At 240 units Sluice can hit with Heel Brake. Wick’s Ankle Tap falls short, but Matchstep reaches. See [the paired trials](tests/traces/matchup.json).

### Practice and animation

Open **Practice** and **Frame Lab**. Press **.** to step one input tick, **R** to reset, **G** to toggle guard and Start to resume. **Boxes** shows sampled contact geometry. After a reset, release held controls before pressing them again.

- **Selected pair** uses the fighters you chose. Jin and Rei start regular Practice with full meter. With the first Super Art selected, try LP → LK → Wave → Super. Use Script with Full meter to see the spend without automatic refill.
- **Sluice** sets Wick as the opponent at 150 units. Try down + MK into quarter-circle forward + LP on hit.
- **Wick** sets Sluice as the opponent at 240 units. Link quarter-circle forward + MK into standing LP after recovery. Cancel a hit into forward, down, down-forward + LK.
- **Sample gap** uses synthetic data. Press MP from reset and step through two active runs. The second hit opens a chain into down + LK.

**Script** sets the response, delay in input ticks, spacing, meter and mix seed. **Record** starts paused at tick zero. Step or resume, then press **Stop**. One take of up to 60 seconds stays in memory for that matchup. **Replay** restores the starting state and both input tracks. **Swap** exchanges players and tracks. **Flip** mirrors positions and directions. For a custom opponent, record using **Drive dummy**, then choose **Script → Fight clip**. R resets a script with empty meters unless Full was selected. G returns to ordinary Practice.

The [exchange matrix](tests/traces/matrix.md) gives contact distances, input sequences and the earliest replies for both starter fighters. Run `node tests/matrix.mjs --export` for the complete recordings in `.tools/matrix.json`. Run `node tests/matrix.cjs` to record six close-range responses in **Drive dummy** and play against them with **Fight clip**. The [animation check](tests/animation.mjs) compares the recorded exchange with the packaged Blood step in both directions.

[Blood events](engine/events.blood) carry the input tick, actor and sequence through [the presentation queue](src/events.js). Use `advancePair` for headless pairs. Feed every resulting state to `timeline.record`, including empty ticks. Replaying from the first changed tick replaces its unconfirmed suffix. Only confirmed events reach sound and results. Offline play confirms immediately at the next draw. Start a fresh timeline for a new match or Practice take.

Use **FX** to toggle impact shapes, attack trails, super flashes and camera movement. **V** toggles sound separately. The [offline feedback test](tests/feedback.cjs) checks both FX settings, corrected impacts and confirmed scores using the game's camera. It writes `.tools/impact-*.png` for the palette check.

The [combat traces](tests/traces/README.md) compare six baseline combat trials, two input trials and five contact trials with observations from a specific build. The [response trials](tests/defense.mjs) check the first available guard, jab and walk after a hit, guard or parry from either side. Review changes to the build and outcomes before refreshing the observations.

For a color check on saved gameplay captures, run `python3 tests/check_palette.py .tools/fight.png .tools/super.png .tools/impact-*.png` after the browser and feedback tests. Requires Pillow. Use opaque PNGs after rendering. Check silhouette and pose readability separately.

Run `node tests/capture.cjs Bloodsport.html .tools/exchange-review` with the same browser setup and a new output folder. Open `proof/index.html` inside that folder offline. Watch the first 34 muted exchanges at match speed, then use Space to pause, Left and Right to step and Up and Down to switch samples. The remaining samples vary stage position. Compare your observations with `key.json` after scoring. Append `?hud=1` to the viewer URL to restore labels.

## Folder map

| Path | Contents |
| --- | --- |
| [engine/](engine/) | Blood package, simulation, move records, CPU and tests |
| [characters/](characters/README.md) | Fighter packages, portraits, registered cels and move books |
| [data/](data/README.md) | Discovery, validation, combat compiler and synthetic examples |
| [src/](src/) | Browser host, canvas, input profiles, HUD and audio |
| [assets/](assets/) | Rooftop artwork and animation and effects test fixtures |
| [tests/](tests/) | Browser smoke test and [rendered palette check](tests/check_palette.py) |
| [tools/](tools/) | Offline replay and comparison commands |
| [build.sh](build.sh) and [pack.mjs](pack.mjs) | Build and bundle the playable HTML |

## Artwork

The rooftop and the original Jin and Rei sprite sheets were created for this project with OpenAI image generation. Sluice and Wick use original vector artwork drawn for the game. Their editable SVGs are included alongside the exported animation cels. Sound effects are synthesized in the browser.
