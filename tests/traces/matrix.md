# Sluice and Wick exchange matrix

Run `node tests/matrix.mjs --export` from the project root after building. The [test](../matrix.mjs) checks 150 local Practice recordings in the packaged WebAssembly. It compares every field from reset and again after restoring the first contact or miss. It also compares both seat orders with the attacks facing opposite directions. The [browser test](../matrix.cjs) records the six close exchanges using Drive dummy and repeats them with Fight clip and simulated keyboard input.

## Read or replay a row

The export at `.tools/matrix.json` contains the exact build, rules and data versions, seat order, seed, both absolute input tracks, event ticks and 252 move observations. To replay the standing 216-unit Sluice trial, use the same build and run

```sh
node -e "const {rows}=require('./.tools/matrix.json'); console.log(JSON.stringify(rows.find(r=>r.route==='low' && r.gap===216 && !r.seat)))" | node tools/replay.mjs -
```

- Each row follows the [paired replay format](README.md#paired-replays). Mode 4 starts both fighters with empty meters. `seat` is the initiating player, 0 for P1 and 1 for P2. `pairs` includes every held and neutral tick.
- Tick 0 below is the opening button. Add `start` to find its offset in the full input track. Center trials start immediately. Corner trials include 100 walking ticks and 24 neutral ticks. `gap` measures the opening distance. `spacing` measures the center separation on contact before push, or on the last active tick of a miss.
- `outcomes` lists the move ID, seat, first action tick, contact or last active tick and result. Paired values such as posture and HP list the acting fighter first. A catch uses the target's preceding posture because capture changes it before collision sampling. Event 10 catches, 11 escapes and 12 releases.
- `replies.p` and `replies.cpu` always mean P1 and P2. After each outcome the test restores the same state for each attempted action on each tick of a neutral continuation. It probes back, down-back, LP, forward walk and LP + LK independently. A queued input only counts when its action begins. `throwable` is the first tick when the neutral target could be grabbed in range. These independent probes can extend past the 64 recorded exchange ticks.

## First legal replies

All times are input ticks including stop. The opener can guard and start an ordinary action on the same tick in these trials. In the last column, the first number is the defender's guard tick and the second is their first ordinary action. High and low guard eligibility matched. Walk, standing LP and throw startup matched. Cancels and post-catch escapes are listed separately below. For misses the defender is already free, so the probe begins just after the last active tick.

| Opener | Distance | Defender at impact | Result and tick | Opener free | Defender guard / action |
| --- | --- | --- | --- | ---: | ---: |
| `sluice.heel_brake` | 144, 280 | Standing | Hit 6 | 38 | 34 / 35 |
| | 144, 280 | Crouching | Hit 6 | 38 | 35 / 36 |
| | 144, 280 | Down-back | Guard 6 | 38 | 7 / 33 |
| | 144, 280 | Down tap | Parry 6 | 48 | 7 / 23 |
| | 281 | Standing | Whiff through 10 | 29 | 11 / 11 |
| `wick.ankle_tap` | 144, 208 | Standing or crouching | Hit 4 | 19 | 20 / 21 |
| | 144, 208 | Down-back | Guard 4 | 19 | 5 / 17 |
| | 144, 208 | Down tap | Parry 4 | 35 | 5 / 21 |
| | 209 | Standing | Whiff through 5 | 15 | 6 / 6 |
| `sluice.stop_palm` | 144, 200 | Down-back | Guard 3 | 19 | 4 / 17 |
| | 144, 200 | Down tap | Parry 3 | 34 | 4 / 20 |
| | 201 | Standing | Whiff through 6 | 14 | 7 / 7 |
| `wick.jab` | 144 | Standing | Hit 2 | 17 | 19 / 20 |
| | 144, 176 | Down-back | Guard 2 | 17 | 3 / 16 |
| | 144, 176 | Down tap | Parry 2 | 33 | 3 / 19 |
| | 177 | Standing | Whiff through 4 | 13 | 5 / 5 |

## Low poke and confirmation

For an exposed crouch, hold down-forward through the first impact to avoid a down parry. For a standing hit, stay neutral through impact. Then hold down-back from the next tick in both cases. The guard control holds down-back throughout. The parry control taps down only on impact.

| Input history | Close at 144 | Tip | Cause |
| --- | --- | --- | --- |
| Sluice presses down + MK at 0, down at 14, down-forward at 15 and forward + LP at 16 | `sluice.spillway` cancels on 16, releases on 25 and combos on 26, or 25 at the wall | At 280 the projectile is guarded on 40, or 38 at the wall | Travel time lets the target recover. The cancel only opens on hit. |
| Wick presses down + LK at 0 and standing LP at 19 after a hit | `wick.jab` starts at the earliest free tick and is blocked on 21 | At 208 the jab misses through 23 | Guard is available on 20. The low has no jab cancel. Push leaves 218 units at the tip, beyond the jab's 176. |
| Wick presses LP at 0, forward at 3, down at 4 and down-forward + LK at 5 | `wick.rising_knee` starts on 7 and combos on 11 against guard held from 3 | Close control only | Jab opens a hit cancel. |

**Timing boundary.** At 215 units against a standing target, Spillway connects on 33. Moving out to 216 or delaying the three motion inputs by one tick at 215 produces a block on 34, the first legal guard. Against an exposed crouch the last combo is 225 and the first block is 226.

**Reach boundary.** After Ankle Tap, the jab is blocked from 166 and misses from 167. At the wall the same transition moves to 176 and 177 because the target cannot be pushed back.

## Pressure into throw

Press standing LP at 0 against down-back. Walk forward for three ticks after recovery, then press LP + LK. The defender can act before the throw. A fresh LP + LK one tick after a close catch escapes in both matchups.

| Opener and follow-up | Walk, press | Close catch | Tip attempt | First vulnerable tick |
| --- | --- | --- | --- | --- |
| `sluice.stop_palm` → `sluice.lock_turn` | 19–21, 22 | Catch 24, release 30 | From 200, misses at 207 center or 179 at the wall. Limit 161. | 23 |
| `wick.jab` → `wick.throw` | 17–19, 20 | Catch 22, release 28 | From 176, catches at 148 center or 140 at the wall. Limit 155. | 22 |

At the close wall, shortening the walk to one tick leaves the target in range but still protected. Sluice misses on 22 at 137 units and Wick misses on 20 at 132.

## Parry punish

Press standing LP at 0 and hold down-back from 1. Both jabs allow a down parry. Tap down on impact, release, then press LP at the first free tick.

| Opener | Parry and reply | Close | Tip |
| --- | --- | --- | --- |
| `sluice.stop_palm` | Down 3, `wick.jab` 20 | Punish hits on 22 before guard on 34 | At 200, jab misses through 24. Down + LK on 20 instead starts `wick.ankle_tap` and punishes on 24. |
| `wick.jab` | Down 2, `sluice.stop_palm` 19 | Punish hits on 22 before guard on 33 | At 176 the same reply still hits on 22. |
