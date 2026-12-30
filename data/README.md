# Fighter records v1

[examples.json](examples.json) is a synthetic authoring fixture. Run `node tests/records.mjs` from the workspace root. The [codec](records.mjs) validates a complete book on both `decode(json)` and `encode(book)` so forward cancel references work. Practice exposes the fixture as **Sample gap**.

- A book has `schemaVersion: 1`, `fighters` and `moves`. Stable IDs use lowercase letters, digits and underscores, starting with a letter. Qualify move IDs as `fighterId.local_id`. Keep research keys in `evidence.sourceRowIds` as text. The sample gap reference illustrates notation only.
- Input commands face right. State and posture gate selection. Proximity measures horizontal origin distance in world units, including `min` and excluding `max`. A null maximum is unbounded.
- Use elapsed 60 Hz action ticks, excluding freeze. All spans are **[from, to)**, starting at zero. Startup and recovery can be omitted for zero duration. Active runs have consecutive hit indices starting at one. Keep gaps explicit. Attack rectangles extend right and up from local `x,y` when facing right. A single release tick starts a projectile with its own lifetime in ticks and speed in units per tick. A null projectile means melee.
- Outcomes apply per contact. Guard and parry eligibility are independent. Hitstun, blockstun and hitstop are durations. Stun points and signed hit advantage accept the literal `"unknown"`. Zero is a measured or authored value. Resources record upfront meter cost and signed attacker deltas per outcome. Each cancel names a same-fighter target, route kind, contact outcome, run index and action-clock window. An empty list allows no cancels.
- `simulation(move)` returns the run windows, rectangles, duration and flight parameters. For one melee run, `bloodMove` also projects the nine numeric fields of [Move](../engine/moves.blood) with startup counted from **1**. It is null for multi-hit and projectile examples. Use the runs directly for those clocks.
- `frameReadout(move)` displays inclusive frame ranges **from + 1 through to**, and first unrestricted action on duration + 1 for an uninterrupted whiff. `animationCues(move)` holds each qualified cel until the next cue or move end. Play an optional sound only at cue onset. Cel keys drive the candidate animation study. Sound keys remain cues.

## Starter records

[sluice](../characters/sluice/moves.json) and [wick](../characters/wick/moves.json) are independent books. Use `node tests/sluice.mjs` and `node tests/wick.mjs` to check each from the project root. Build first for `node tests/exchange.mjs`, which combines the books and uses the packaged `bs_overlap` for the two-facing, two-posture exchange.

- Optional fighter `movement` records the forward and back walk speed per update, dash duration and distance, and jump startup, air ticks, distance and landing duration. Distances are unsigned local magnitudes.
- Optional `travel` moves the origin forward over a half-open span. The exchange test uses cumulative distance rounded down, before collision on each update. Optional `hurt` extends the body's vulnerable area by a local rectangle over its own span.
- The prototype body extends 40 units in either direction. Its height is 240 standing and 145 crouching. `Move.reach` and `bloodMove.reach` are the exclusive front edge of the local attack rectangle. For an overlapping vertical interval, the last stationary origin distance is that edge plus 39. Use full runs for inner edges, height and changing shapes. A projectile tests its release position at age zero.
- The static exchange tests project first contact, apply the authored push as an immediate separation change and exclude shared stop. They check timing and geometry. Running fighters, live defensive decisions and art assets are outside this fixture.

## Compiling and running packages

[books.mjs](books.mjs) loads and validates the same ordered inputs for [compile.mjs](compile.mjs) and the [offline packer](../pack.mjs). Persist qualified IDs in authored files. Numeric book and move indices are local to the build. Run `./build.sh` to regenerate `engine/book.blood` and the standalone game. See [the package guide](../characters/README.md).

`bs_pair(ptr, p1, p2, mode, distance)` uses roster indices from the same build. Mode 0 shows the title, 1 starts a match, 2 or 3 sets a standing or guarding Practice dummy, and 4 runs a scripted trial without refill. Only Practice uses the distance override. Choose indices −1 and −1 with distance 112 for the synthetic sample. Walk and dash values come from the book when present. Jump physics remain shared. A normal has one action check by default, a motion two. A move can specify its buffer in `mechanics`. Stops consume no buffer time.

The optional version 1 mechanics object supplies per-move rules such as hit intervals, scaling, meter effects, chip, travel, clash and launch parameters. `code` is an optional package-local action code for effects. Blood resolves the active move by record. `bs_probe` projects sampled boxes. `bs_cancel(fighterPtr, targetRecord)` returns 1 for a legal target, including a move without an action code. [The inspector](../src/readout.js) queries a copy of the fighter. Impact outlines use pre-push position and posture. A visible run may already be spent.

## Airborne normals and personal actions

Use a separate move ID for each airborne attack. Set `input.posture` to `airborne`, include `neutral` in `input.states` for a direct attack, and set `input.command` to `8LP`, `8MP`, `8HP`, `8LK`, `8MK` or `8HK`. Here `8` means the fighter is jumping. Press the attack button during a jump, with or without a direction held. The airborne record takes precedence over a shared normal on that button. Its own phases, shapes and cues apply until completion or landing. A ground move with `mechanics.airborne` can still serve both postures where no separate airborne record exists.

For a standing personal action use `HP+HK` with posture `standing`. Press both heavies together without up or down. The authored chord takes priority over either heavy alone. Give a strike the usual active phases and contact shapes. For a non-striking action use one uninterrupted `action` phase. For example, these fields describe twelve frames with the next action available on frame 13.

```json
{
  "input": {"command":"HP+HK","posture":"standing","states":["neutral"]},
  "phases": [{"kind":"action","from":0,"to":12}],
  "shapes": [],
  "projectile": null,
  "cancels": [],
  "outcomes": {
    "guard":"none","parry":"none","knockdown":false,"damage":0,"stun":0,
    "hitstun":0,"blockstun":0,"hitstop":0,"push":0,"hitAdvantage":0
  },
  "resources": {"cost":0,"hit":0,"guard":0,"parry":0,"whiff":0}
}
```

Keep the usual identity, proximity, evidence and animation cues including a cel at tick zero. A non-striking action has no attack rectangle, contact gain or hit-based cancel. The move guide and Frame Lab show `N1–12`. The [isolated fixture](../tests/air-fixture.mjs) builds working examples without changing the four playable packages.

## Meter and move choices

Mark selectable Super Arts with `mechanics.super: true` and set `mechanics.stocks` to 1, 2 or 3. Use a double quarter-circle forward plus punch or kick and include `neutral` in the input states. The move’s `resources.cost` sets the price of one stock. Its price times its stock count sets the total bank. The first such move in source order is the default and its bank must match the fighter’s `meterCapacity`. Fighters without a Super Art use that field directly.

The build publishes the choices as `roster[i].arts` in source order, including each move’s qualified ID, command, price, stock count and bank. Call `bs_arts(ptr, p1Choice, p2Choice)` with zero-based indices after `bs_pair` and before the first input. An invalid choice falls back to zero. The selection stays fixed during play. Both selections and the full balances, including partial stocks, carry between rounds. A new pair resets them. Regular Practice can refill the selected bank automatically. Use mode 4 to observe exact spending.

An EX move has its own phases, outcomes, cues, positive `resources.cost` and `mechanics.ex: true`. Append PP or KK to a 236, 214 or 623 motion with a matching base special in the same package. Two distinct fresh presses from that family must arrive together. A held or released button cannot buy EX. The HUD uses the lowest authored EX cost as its readiness threshold. See [Jin](../characters/jin/moves.json) for an advancing Super Art and [Rei](../characters/rei/moves.json) for an independent projectile.

Each allowed cancel names the exact destination, including EX and alternate arts. A buffered request may use the current contact’s income. Blood checks the selected art, balance, range, available projectile slot and cancel window before charging once at action start. A shot can outlive recovery. Its whiff award applies only when it expires without a contact. `mechanics.defenderMeter` awards the defender on hit and `parryMeter` on parry. Optional `chipDamage`, `juggleCost` and numeric `outcomes.stun` override the respective combat defaults, including an explicit zero.

Run `node tests/meter.mjs` after the build. [The fixture](../tests/traces/meter.json) specifies starting balances and directional inputs for both seat orders. The test compares every match word from reset and from a snapshot inside each trial.
