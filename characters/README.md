# Character packages

Each direct subfolder is one fighter. Use a lowercase stable ID such as `rill`. [Sluice](sluice/manifest.json) is a short example and [Jin](jin/moves.json) includes multi-hit and super rules.

| File | Contents |
| --- | --- |
| `manifest.json` | Package version, ID, availability and presentation metadata |
| `moves.json` | One fighter and its qualified moves in the [versioned record format](../data/README.md) |
| `animation.json` | Crop, pivot, portrait, state, walk, effect and pose mappings |
| `sheet.png` | Non-interlaced RGBA8 sheet, raw for Blood lighting or prelit |

## Source assets

Use this layout for every fighter, including isolated studies. The [asset compiler](../data/character-assets.mjs) runs first in `./build.sh`. The game embeds the compiled sheet, move data and animation mappings. Source folders and review materials stay outside the HTML.

```text
<id>/
├── source/
│   ├── concepts/
│   ├── references/
│   ├── model-sheet/original.png
│   └── animations/
├── sprites/
│   ├── movement/
│   ├── normals/
│   ├── specials/
│   ├── supers/
│   └── reactions/
├── portraits/selection.png
├── sounds/
├── manifest.json
├── moves.json
├── animation.json
└── sheet.png
```

Keep original concepts, source notes, model drawings and editable animation files under `source/`. Keep third-party references outside the distributable tree and retain records of their provenance separately. The `sounds/` folder is reserved for authored audio. The current host synthesizes shared effects.

### Create or import a fighter

From the repository root, replace `<directory>` with the path of one existing fighter folder. Start a new study outside the live `characters/` directory.

1. Run `node data/character-assets.mjs --scaffold <directory>` to create the empty folders. Keep the empty-folder markers when copying a package.
2. Prepare the manifest, moves, animation cuts and a full RGBA8 `sheet.png`. Run `node data/character-assets.mjs --init <directory>` once. It preserves the sheet in `source/model-sheet/original.png`, exports each named cut to one PNG and generates a portrait. It refuses to replace existing cel sources. Skip this step when copying a fully initialized package.
3. Edit or export each frame as `sprites/<group>/<cel>.png`. Grouping is only for organization. Move a shared frame to the most useful group and reference it by name from every action. The build rejects duplicate, missing, unmapped or incorrectly sized cels. Use letters, numbers, underscores and hyphens for cel names.
4. Run `node data/character-assets.mjs <directory>` to rebuild the sheet and portrait. Use `node data/character-assets.mjs --check <directory>` for a read-only check. Omit the directory to build or check the entire live roster. Run [the asset tests](../tests/character-assets.mjs) with `node tests/character-assets.mjs`.

### Frame registration

`animation.json` fixes the layout and pivots. The compiler takes the pixels of every named region from its individual PNG, preserving the master sheet's dimensions and unused margins. Unchanged artwork reuses the original PNG bytes and metadata. Overlapping cels must agree on every shared pixel. This applies to Rei’s straight and rise. For a new layout, preserve the previous version, prepare a matching full sheet and cuts in a fresh staging folder, then import it there.

Treat `sheet.png` and `portraits/selection.png` as generated outputs. The portrait is the exact unscaled atlas crop, before any runtime lighting. Keep editable SVGs or drawing scripts in `source/animations/` and export their finished RGBA8 cels to `sprites/` before building. Jin and Rei have raster sources. Sluice and Wick also have editable SVGs in `source/animations/`.

## Availability and registration

A minimal manifest is

```json
{
  "version": 1,
  "id": "rill",
  "playable": true,
  "artStatus": "candidate",
  "spacing": 150,
  "trial": "↓ + MK"
}
```

Use `prototype`, `candidate` or `approved` for the art status. Only `playable` controls availability. Optional `drillAgainst` names another package for a Frame Lab shortcut. Omit `slot` for new entries. Discovery reserves any explicitly numbered zero-based slots and fills open positions by stable ID. Book 1 is a synthetic fixture. Other book indices follow roster order. Numeric handles belong to the current build.

Copy a package into a fresh folder, change its manifest ID, remove its slot, and update fighter and move IDs, cancel targets, name, commands, art and cues. Keep all four files inside the package. Cuts are [x, y, width, height, pivotX, pivotY] in absolute sheet pixels. Portrait is [x, y, width, height]. Every cel must resolve to a cut. Optional numeric cue poses must agree with the 12 pose keys. A cue can carry a sound key. Sound playback currently uses shared synthesized effects.

Run `./build.sh`. Discovery and validation feed both the generated Blood table and offline host. New moves can use the existing command vocabulary and effects. New mechanics need corresponding engine support. To exercise the fifth-fighter test in isolation, run the following from the project root with a fresh staging path and the same browser prerequisites as the [main guide](../README.md).

```sh
node tests/packages.mjs --stage .tools/roster-test
export PATH="$PWD/.tools:$PATH"
(cd .tools/roster-test && ./build.sh)
node tests/roster.cjs .tools/roster-test/Bloodsport.html
```

This fixture reuses Sluice’s drawings and gives Rill a 71-damage heel. The test selects Rill for both seats in separate matches. The regular build contains only the actual packages.
