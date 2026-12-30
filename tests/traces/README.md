# Combat trace v2

Run `node tests/traces.mjs` from the workspace root. It checks the packaged `Bloodsport.html` against [cases.json](cases.json) and compares every recorded row with [observations.jsonl](observations.jsonl). After reviewing a changed build, run `node tests/traces.mjs --refresh` then repeat the check. Refresh writes only observations and refuses to proceed if a baseline fails.

## Evidence

- **Prediction** is a research hypothesis applied to the trial. `unknown` means the reference does not establish an outcome for these fighters. The 3 / 3 / 5 example counts local pre-active F1–3, active F4–6, recovery F7–11 and next action F12 on whiff. No arcade board was measured.
- **Baseline** is a hand-authored regression expectation for this prototype. Rei’s packaged jab has first active F4, three active frames and eight recovery frames. On whiff it leaves the attack at F15. The standing control hits on tick 34. The clean forward tap at 32, released at 33, predicts a parry at offset +2. The contact now produces event 8 and no damage. The jab misses crouch, so a separate kick demonstrates a crouch hit. Its 78 base damage now deals 97 after the exposed crouch multiplier and truncation.
- **Observation** is a recorded Node WebAssembly result. The first JSON line identifies the SHA-256 hashes of the embedded WASM bytes, UTF-8 compact JSON of the packed move records in generated order, and raw case file. It includes the starting configuration, full initial state, relevant move data and actor columns. Unknown fields are unobserved. A null first contact means no contact during the trial.

## Reading the rows

Each case resets with `bs_pair(ptr, 1, 0, 1, 0)` for Rei on the left and Jin on the right, no CPU decisions. The header’s `initial.p` and `initial.cpu` give P1 and P2 before tick 0. Input spans are inclusive `[from, to, p1_mask, p2_mask]`, with gaps neutral.

Version 2 records absolute directions (left 1, right 2, up 4, down 8), punches (LP 16, MP 2048, HP 4096) and kicks (LK 32, MK 8192, HK 16384). Combine bits with OR. All six buttons together are 30768. Player pairs reject 64, 128, 256 and 512. For standing guard P2 holds right from tick 32, away from P1.

Each subsequent line identifies the case and zero-based **pre-step** `sim_tick` of one ordered `bs_step2(ptr, ...pair)`. All state fields are **post-step**. The next input index is `sim_tick + 1`. Read each actor array in header `actor_fields` order.

Before recording or sampling, clear both horizontal bits if left and right are held together. Apply the same rule independently to up and down. A surviving direction after release gets a new press edge. Preserve all attacks and the optional 1024 input interruption bit in the recorded pair. Interruption clears unfinished motions, charge and the preceding chord press before sampling. Only the ten cleaned control bits contribute to held, pressed, released and history fields. The six baseline trials use uninterrupted input.

Two separate input trials replay serialized pairs from reset and compare every exported match field on every tick. The 41-tick `six-buttons` trial covers isolated presses, holds and releases, partial chord transitions, an interruption with buttons held and all six buttons together. The 28-tick `opposite-directions` trial sends raw `inputs` directly to the engine and checks recorded pairs against independently specified `canonical` spans. The replay uses only the cleaned pairs. Both trials check input preservation independently of move availability.

The three priority trials walk into range and time Jin’s F5 and Rei’s F4 jabs to meet on tick 30. Compare `trade`, `heavy-light` and `light-medium`. The two range trials reach different distances using only walks, then test the same far jab on tick 49. At 217 units one pixel overlaps. At 218 the edges touch and the jab misses.

| Fields | Convention |
| --- | --- |
| frame, action_ticks, ticks, freeze | Round action updates, per-actor unfrozen updates since reset, timer units remaining, and shared stop updates remaining. The round frame advances whenever either fighter advances. Contact advances the clocks. A positive freeze before the step pauses both actors and the timer, even on the row ending at zero. |
| stop, stopped, shot_ticks, shot_stop, shot_stopped | Actor stop remaining and whether stopped this update, projectile flight updates and its two stop fields. Global flash skips these local updates. |
| parry_high, parry_low, parry_anti_air, parry_air, parry_route, parry_age, parry_clean, parry_red, parry_auto | Input retry timers, route bits (1 high, 2 low, 4 air, 8 anti-air), tap offset, clean and red flags and automatic coverage counter. |
| throw_phase, throw_age, tech, tech_allowed, protection, knockdown, floor_age, quick, wake | Throw state and local frame, chord edge and escape eligibility, protection left, flight (1) or floor (2), floor age from 1, quick stand denied (0), permitted (1) or taken (2), and first free wakeup update. |
| previous, pressed, released, input_dir, relative, tap | Absolute held mask sampled this tick, then both edges against the preceding sample, sampling facing, relative direction and cardinal tap. Relative bits use away 1, toward 2, up 4, down 8. |
| side, dash, dash_dir, pre_jump, jump_kind, air_attack, landing | Physical facing after movement, remaining dash updates and absolute direction, remaining grounded startup, jump type (0 none, 1 normal, 2 long), airborne attack flag and remaining landing commitment. A timer of 1 includes this last committed update. |
| strength, proximity | Normal strength 1–3 and close 1 / far 2 variant, or zero when inactive. Choice uses the pre-movement distance at startup. An interrupt can clear both on impact. |
| throwable, throw_candidate, hittable | Target throw eligibility, outgoing throw attempt in range, and vulnerability to the prototype’s strikes and projectiles. Sampled before impacts. F3 catch candidates are recorded before capture. Throwability and strike vulnerability reflect the resulting posture. |
| melee_candidate, shot_candidate, candidate, priority, result | Each actor records its outgoing candidates. Positive move ID for a strike, negative for a shot, zero for no overlap. A simultaneous shot from the same owner takes the one available impact. Rank 1 light, 2 medium, 3 heavy or special, 4 super. Result is the attacker’s outgoing event or zero when the candidate loses. |
| resolution | 0 none, 1 single candidate, 2 equal grounded trade, 3 higher grounded rank wins, 4 independent air or projectile contacts, 5 throw or escape. These fields describe this update only and clear during freeze. |
| history_0 through history_8 | Nine consecutive input samples, newest first and zero-filled before tick 0. Each 16-bit sample contains the cleaned absolute mask plus 32768 when facing left at sampling. |
| dir, x, y, vx, vy, guard, crouch, pose | Facing (right +1), engine position (ground y=0), velocity per action update, defense flags and pose. Subtract x coordinates for spacing. A hit can clear crouch, so inspect the preceding row and the impact input. |
| attack, age, contact, next_hit, buffer, ttl | Attack ID (0 idle, 1 jab, 2 kick), one-based local action frame or 0, latched contact, hits consumed, command ID and remaining buffer life in action updates. A zero TTL makes a stale command inert. |
| cancel_contact | Derived after the step as `attack != 0 && contact != 0`. This records the contact prerequisite. The legal field identifies the first eligible target. Query bs_cancel with a record ID to test a specific route. |
| throw_dir, throw_ttl, charge, charge_gap, charge_finish, charge_edge | Relative throw direction and remaining buffered action updates. Charge, interruption and remaining finish window count input updates. Charge edge is 1 for press, −1 for release or 0 for neither. These are recognition signals only. |
| event, stun, in_blockstun, hp, meter, combo, damage, shot | Event on this tick (0 none, 1 hit, 2 block, 8 parry in these trials), remaining restriction counter, blockstun flag (1 during blockstun even after releasing guard), life, meter, combo count, combo damage and projectile ID. Read the prior row for before-values. Baseline damage is P2 life loss across the trial. |

On impact, [combat.blood](../../engine/combat.blood) stores the hitstun or blockstun duration plus one. [actions.blood](../../engine/actions.blood) decrements that counter before testing whether the fighter can act. A post-hit value of 15 therefore restricts the next 14 unfrozen updates. Freeze preserves the counter.


## First legal responses

Run `node tests/defense.mjs` to compare [18 trials](defense.json) from the embedded engine. Use `--refresh` after reviewing changes. Each trial starts in Practice spacing with both seats driven by input pairs. One side uses LP, HP or a quarter-circle punch. The other takes the hit, guards or taps toward on impact. LP and HP share prototype jab timing. Their parry stops differ.

Impact is offset zero. Each later input tick restores the neutral continuation before testing back, LP and forward separately. Guard measures availability against an ordinary high. Jab counts startup at age 1, excluding earlier cancels. Walk counts a new forward step. Buffered presses alone do not qualify. The last restricted hitstun tick permits guard against normals, specials and the prototype projectile super. [Mirrored contact tests](../../engine/collision_tests.blood) also check the direct super exception. Every neutral continuation is replayed and compared as a complete match record.

## Record trials and parity

Run `node tests/routes.mjs` to compare [24 route trials](routes.json) with the packaged engine. Each trial expands the recorded repeat count and both masks and compares each step from reset and from a restored snapshot. Input ticks and cancel ticks start at zero. Displayed F numbers start at one. A route starting at tick 11 replaces F12. Regenerate with `--refresh` only after checking the changes. The [lab tests](../lab.mjs) compare the offline adapter and paired steps, including the pre-push outlines. [Animation tests](../animation.mjs) compare the independent muted viewer with Blood in both directions. Their display clock starts at the first attack frame, after command preparation.

Run `node tests/parity.mjs` to compare Jin and Rei against the [pre-migration baseline](prototype.json). Each digest covers the listed 240 words in little-endian order for every tick in a trial. It also checks both sprite sheet hashes, all 24 rectangles and pivots, and event and combo summaries. The test asserts the 99 × 54 live clock before aligning its starting value with the original 99 × 60 clock for the historical digest. This fixture stays pinned to the source WASM hash. Routine trace refreshes leave it alone.


The two pre-migration starter hashes still match exactly. The movement trials differ only in crouch and down-input timing from the sweep at tick 52. The movement and CPU trials have separate, reviewed hashes in [parity.mjs](../parity.mjs) after the damage changes. The first differences are grounded dizzy at tick 317 for Jin and retained falling velocity on pursuit at tick 365 for Rei. The latter advances a wakeup hit from tick 412 to 411. Combo damage now excludes overkill. Both match lengths are unchanged.

## Rounds and versioned state

Run `node tests/rounds.mjs` for finish rules 1 (KO), 2 (time), 3 (double KO) and 4 (tied time). The Match stores the decisive input tick in `finish_tick`. The host detaches life, meter, art, fighter and score for each decision. Event 7 records a round and event 14 ends the match after the break. Confirming a tick publishes its decisions once.

Run `node tests/snapshots.mjs` for pre-tick states shared by Practice and Node. The ordered inventory comes from the two Fighter records and Match in [lib.blood](../../engine/lib.blood). It includes absolute and relative inputs, histories, buffers, position, movement, action and projectile state, stop clocks, poses, reactions, contacts, combo and resource counters, kit and art, CPU seed and intent, practice mode, round state and the latest event batch. Host audio, camera, event queues, memory offsets and images stay outside the snapshot.

## Paired replays

[replay.json](replay.json) uses format 1. Keep the exact build, rules and data versions from the game payload, both stable fighter IDs, zero-based art selections, mode, spacing and seed. Each entry in `pairs` is one ordered pair of cleaned absolute masks, starting at tick 0. Include held and neutral ticks, freeze and round breaks. Replaying a pair runs `bs_step2` without sampling devices or making new CPU decisions.

From the project root, build once and run the following commands. For the mismatch example, copy the recording to `.tools/changed.json` and set the second value of pair 55 to zero.

```sh
node tools/replay.mjs tests/traces/replay.json
node tools/replay.mjs tests/traces/replay.json .tools/changed.json > .tools/difference.json
node tools/replay.mjs --repro .tools/difference.json
```

Exit 0 means the runs matched, 1 reports a difference and 2 indicates invalid input. The example changes P2's input during super freeze. The report identifies input tick 55, checkpoint 56 and `cpu.previous`. It includes the preceding nine pairs, the versions, seed and both prefixes ending at the first difference. A checkpoint number names the next input tick.

For a restored run, compare the clean suffix starting at the saved tick with the resumed frames. The report also carries the resumed run's initial checkpoint. The tool checks the snapshot format, versions, mode, fighters, arts, seed and duration. It compares the restored state against the reference to detect differences in earlier play or starting positions.

### Delayed input

Create one [rollbackDriver](../../src/rollback.js) per match. Supply a snapshot codec, a silent two-input step returning the resulting state, Blood's `bs_clean` function as `clean`, and a fresh [event timeline](../../src/events.js). Choose remote seat 1 or 2. Call `advance(local, actual)` for an on-time input or `advance(local)` to repeat the last held remote input without the focus interruption bit. Submit late values with `receive([[tick, mask], ...])`. Replay begins at the earliest changed prediction. Only a contiguous prefix of actual inputs can be confirmed. Publish the returned events once, after replay, and draw the current state.

The local test defaults retain 12 pairs and allow a 12-tick predicted lead. `stalled` waits for the outstanding gap. A rejected delivery reports `too-old`, `too-far` or `conflict` without changing the match. An older missing checkpoint cannot be reconstructed from this window. Stop and reload a trusted state before continuing a divergent run. `stats()` measures serialized history bytes, excluding JavaScript object overhead and presentation state. These are local test parameters.

### Reproduce a withdrawn KO

Run the [forced rollback test](../forced-rollback.mjs) from the project root after building. Two separate WebAssembly instances consume delayed, reordered and duplicate samples. A third receives both tracks immediately. The test compares each newly confirmed checkpoint and the complete ordered event stream. It also runs an on-time control.

```sh
node tests/forced-rollback.mjs
node tests/forced-rollback.mjs --repro > .tools/forced-rollback.json
node tools/replay.mjs --repro .tools/forced-rollback.json
```

The last command intentionally returns 1. Its two prefixes preserve the difference **before correction**. On tick 1327 a missing forward tap predicts a knockout. The delivered tap parries the attack. The corrected run ends with the actual KO at 1372 and one confirmed match result at 1492. The browser suite `node tests/rollback.cjs` also checks that the predicted finish never opens a results panel and that a redraw never repeats a sound.

The test delays up to 12 input pairs. The thirteenth advance stalls without consuming either input. Delivering the oldest missing pair permits recovery. A delivery containing an expired tick rejects the entire batch. This is a local history test and gives no network latency guarantee.

## Resources and event order

[damage.json](damage.json) records the two input streams, per-impact losses, posture, stun, meter, pursuit, landing and restore points. Run `node tests/damage.mjs` to replay and compare every remaining word. The 64-point gauge, 22-update drain, dizzy durations, scaling and pursuit costs in [damage.blood](../../engine/damage.blood) are provisional Bloodsport rules. The kick, wave and first Super Art deal 433 combined. Starting with a 52-damage jab changes the total to 439 after scaling.

[meter.json](meter.json) records threshold and freeze checks for `node tests/meter.mjs`. Starting balances are preset. From 70 dots the sweep reaches 88 on hit and spends 80 once, reaches 78 on guard, or stays at 70 on a miss. The long-range EX parry fixture resumes from within the flash. Independent actor and projectile clocks must match on replay.

In observations, `events` contains the ordered words for this input pair. Decode actor as `(word >> 5) & 3` and kind as `word & 31`. When the upper bits are present, decode contact X as `((word >> 7) & 2047) - 256` and height as `((word >> 18) & 2047) - 256`. Each side retains its own contact point on a trade. Actor zero is shared. The event identity combines the zero-based input tick, actor and array index. The single `event` column summarizes contact. Use the ordered list for concurrent releases, trades, round end (7), match results (14) and projectile clashes (15). The selected art index is zero-based. Posture codes 1, 2 and 3 mean standing, crouching and airborne. The last loss and stun remain visible until another impact.

## Starter matchup

[matchup.json](matchup.json) holds 62 input-driven trials. Run `node tests/matchup.mjs` after the build. The pair names, gap and mode select the initial state. Inputs use repeat count, P1 mask and P2 mask. The log captures transitions, events and final state. Event 6 is projectile release, 10 is catch and 12 is throw release. Both slots and both facings are tested. The full simulation is compared on replay. Use `--refresh` only after reviewing outcomes.

The pre-migration parity fixture is immutable. One additional edge case is checked separately. In regular Practice, inputs 8, 2, 8, 2, 57 end with down-back and LP + LK. Jin and Rei directly select crouching jab and retain the first tick of back charge. The earlier implementation briefly selected a super and cleared charge before replacing it with the jab. Neither fighter spends meter or has a charge move. Scripted Practice starts with empty meters unless Full is selected. The synthetic sample now starts empty as well, so Skip → Pin alone earns 24 points and cannot pay the 25-point Spark cost.
