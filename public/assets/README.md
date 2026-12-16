# Crew Cottage assets

Put `manifest.json` in this directory. The client requests it once at startup.
Without it the cottage uses procedural art and, if sound is enabled, synthesized
effects. Use `?procedural=1` to bypass the manifest entirely. Run
`npm run check-assets` from the repository root before delivering art.

## Manifest version 1

The following example uses one placeholder cell for every character frame.
Replace the rectangles and palette with the actual sheet coordinates and colours.

```json
{
  "version": 1,
  "tile": 16,
  "palette": ["#543338", "#fff1cb"],
  "characters": {
    "kasey": {
      "image": "characters/kasey.png",
      "frameWidth": 16,
      "frameHeight": 24,
      "animations": {
        "walk_down": [[0,0,16,24], [0,0,16,24], [0,0,16,24], [0,0,16,24]],
        "walk_up": [[0,0,16,24], [0,0,16,24], [0,0,16,24], [0,0,16,24]],
        "walk_left": [[0,0,16,24], [0,0,16,24], [0,0,16,24], [0,0,16,24]],
        "walk_right": [[0,0,16,24], [0,0,16,24], [0,0,16,24], [0,0,16,24]],
        "idle": [[0,0,16,24], [0,0,16,24]],
        "sit": [[0,0,16,24], [0,0,16,24]],
        "celebrate": [[0,0,16,24], [0,0,16,24]]
      }
    }
  },
  "tiles": {
    "image": "tileset.png",
    "frames": { "floor": [0,0,16,16], "wall": [16,0,16,48] }
  },
  "audio": {
    "music": "audio/music.m4a",
    "handoff": "audio/handoff.wav",
    "done": "audio/done.wav",
    "alert": "audio/alert.wav",
    "footstep": "audio/footstep.wav"
  }
}
```

- The optional top-level `scale` is 1 (default) or 2. Set `tile` to 16 × scale.
  The room is 400×272 logical pixels (25×17 tiles of 16) on an 800×544 canvas.
  Each scale-2 source pixel maps to one backing pixel at normal sprite size.
- Include version, tile and palette. Characters, pets, tiles and audio are independent
  optional sections. Omit individual characters, tiles or sounds as needed. The two
  pet sheets have a section of their own: see Pets below.
  An unavailable image, animation or invalid frame leaves the matching drawing
  procedural. If only `cat_blink` is unavailable, the renderer keeps showing `cat`.
  The checker requires all seven animations for each declared character.
- Paths are relative to this directory. Use ASCII letters, digits, underscores,
  hyphens, dots and single forward slashes between components. No schemes, leading
  slash, double dots, backslashes, query strings or fragments.
- Use non-interlaced 8-bit RGBA or 8-bit indexed PNGs. List each distinct fully
  opaque RGB colour across all sheets exactly once as `#rrggbb` (32 maximum).
  Alpha must be 0 or 255. Transparent pixels do not count. Use an empty
  palette for audio alone.
- Rectangles are integer `[x,y,width,height]` in source pixels from the top left,
  with nonnegative coordinates and positive sizes, entirely within the image.
- Character IDs are `kasey`, `builder`, `writer`, `researcher`, `deep-researcher`,
  `artist`, `composer`, `codex` and optionally `visitor`. Set `frameWidth`,
  `frameHeight` and every character rectangle to 16×24 at scale 1 or 32×48 at
  scale 2. Each animation lists one or more frames in playback order. Counts
  may vary independently by character, pose and walk direction. Idle frame zero
  doubles as the roster icon. Helpers use the visitor sit animation at 8×12.
- For scale 2, draw `sit` upright facing the viewer without a chair or keyboard.
  Draw the chair from behind at a three-quarter angle. The renderer places it
  behind the sitter, 2 logical pixels left and 11 down from the cell's top left.
  At scale 1 the occupied chair is aligned with the cell and 10 pixels down.
- Audio accepts .wav, .mp3, .m4a and .ogg. Provide a seamless music loop.
  Missing or undecodable music stays silent. Effects use synthesized sounds until
  decoded. A failed task always uses a synthesized low thud.

## Tile footprints

Sizes are exact logical widths and heights, including shadows and transparent gaps.
Multiply both dimensions by `scale` for the PNG rectangle. For example, a scale-2
window is 92×70 source pixels. Placements use the top-left corner in logical
pixels. Floor and wall repeat across their areas. Keep labels, counts, speech,
status marks, evening tint and lamp glow out of the art.

| Frame | Pixels | Placement |
| --- | --- | --- |
| floor | 16×16 | Repeat over 400×224 below the wall |
| wall | 16×48 | Repeat horizontally over 400×48, including trim |
| window_day | 46×35 | (16, 6) and (326, 6). Include sill and curtains, also used at twilight |
| window_night | 46×35 | Same footprint as day |
| desk | 60×24 | Eight desks, regular and hot, with shadow; omit mug and props |
| chair | 16×16 | Behind each occupant |
| meeting_table | 144×72 | (128, 134). The octagon meeting table, see below |
| meeting_gate | 24×26 | (188, 180). The flap that closes the table's gateway, see below |
| corkboard | 76×33 | (166, 6). Include notes |
| chalkboard | 88×34 | (70, 5). Leave the slate blank for live counts, see below |
| rug | 192×92 | (104, 130), under the meeting table. Include fringe |
| plant | 19×27 | Include pot |
| lamp_on | 13×18 | Night and twilight |
| lamp_off | 13×18 | Day |
| cat | 23×14 | (370, 116). Khione, a white Persian, awake in her green bed |
| cat_blink | 23×14 | Optional. Same placement and art as `cat`, with both eyes closed |
| cat_bed | 23×14 | Optional. Same placement as `cat`: her bed with nobody in it |
| door | 28×42 | (282, 6). Include frame |
| prop_monitor | 17×15 | Builder |
| prop_typewriter | 17×16 | Writer, including paper |
| prop_books | 17×13 | Researcher, including magnifier |
| prop_candle_globe | 48×17 | Deep Researcher, star chart and candle left, globe right |
| prop_easel | 17×24 | Artist |
| prop_keyboard | 18×10 | Composer |
| prop_terminal | 17×15 | Codex |
| table | 88×24 | No longer drawn (the old farmhouse table). Still accepted |

The optional `cat_blink` tile matches `cat` exactly in size (46×28 art pixels at
scale 2). Keep the ears, fur and bed aligned so only the eyes change during a
slow blink.

The optional `cat_bed` tile is the same bed, empty, in the same 46×28 art pixels:
it is drawn in place of `cat` while Khione is out of it (see Pets below). Keep the
bed where it is in `cat`, so that nothing jumps when she leaves or comes back.
Without it the page draws an empty bed in code, in the colours of the `cat` tile's.

Two footprints changed when the room grew. Art made to the old size still passes
the checker, which prints an `older footprint` note for it.

| Frame | Old size | What happens to old art |
| --- | --- | --- |
| chalkboard | 53×32 | Drawn, centred in the space of the new board. Its slate is 47×22 at (3, 3) |
| rug | 134×57 | Not drawn: it would lie hidden under the table. The procedural rug shows instead |

### Meeting table

The table is an octagonal ring seen from the front and above, like the desks. Kasey
stands in the hole in its middle; the crew stand round it, one at each of seven
sides; the eighth side, nearest the viewer, is a gateway closed by a flap.

`meeting_table`, 144×72, coordinates from the frame's top left:

- The top is an octagon 144 wide and 62 tall (rows 0 to 61) whose four corners are
  cut 42 across and 18 down: its far edge runs from x 42 to 102 on row 0, its two
  ends are vertical from row 18 to row 44, its near edge runs from x 42 to 102 on
  row 61.
- Below the three near edges the front of the table shows, 10 tall (down to row 71).
- The hole is an octagon from x 40 to 104 and from row 19 to row 45, corners cut 12
  across and 6 down. Its upper 10 rows show the inner face of the far rim. Below
  that it is transparent: the rug shows through and Kasey stands there.
- The gateway is transparent from x 60 to 84, from row 46 to the bottom. Draw the
  two cut ends of the rim on either side of it.
- The renderer draws the frame in two layers: rows 0 to 45 behind Kasey and rows 46
  to 71 in front of him. So the hole's near edge must be on row 46, and nothing on
  rows 0 to 45 may belong in front of someone standing in the hole.
- Leave the top clear. Papers fly across it and Kasey's list of projects is drawn
  over the far side.

`meeting_gate`, 24×26, fills the gateway exactly (frame x 60 to 84, rows 46 to 71):

- Rows 0 to 15 are the flap's top, level with the table top. Rows 16 to 25 are its
  front.
- It is drawn in front of Kasey while he is in the hole, and not at all while he is
  out: there is no open-flap frame.
- Keep the front plain. Kasey's name plate is written over it.

One frame cannot do both jobs: with the gateway painted shut in `meeting_table`,
Kasey would walk through a closed flap. Without `meeting_gate` the flap is
procedural; without `meeting_table` the whole table is, flap included.

### Chalkboard

`chalkboard` is 88×34. The slate is the 82×24 rectangle at (3, 3) from the frame's
top left: x 3 to 84, rows 3 to 26. Keep it one plain colour with no marks. Frame,
chalk tray, chalk and duster go outside it; the tray belongs on rows 27 to 33.
The renderer writes "Today", the total and one count per desk in chalk on the
slate, one pixel in from its edge, and never outside it.

## Optional decor

Each item appears only when its tile is available: there is no procedural stand-in
(but for the dog, who is drawn in code where there is no `dog` tile: see Pets).
The renderer adds a stand under each tabletop item. Include only the object in
those frames. Floor items block the tile under their base, so nobody walks through
them.

| Frame | Logical size | Placement (logical x, y) |
| --- | --- | --- |
| lantern | 12×18 | Ceiling trim between the corkboard and the door (249, 3) |
| scroll | 14×30 | Left end of the wall beside the window (0, 0) |
| coat_rack | 14×34 | Left of the door (264, 26) |
| umbrella_stand | 10×16 | Right of the door (311, 44) |
| shoji | 32×40 | Left wall between the artist's and the composer's desks (0, 168) |
| bonsai | 16×16 | Right wall, side table (368, 180) |
| tea_set | 16×10 | Right wall, side table (384, 186) |
| dog | 24×18 | On the rug at the table's near left corner, beside the composer (106, 190) |

`dog` is the office dog, lying down, seen like the cat: from the front and a little
above. It lies with its feet toward the viewer and may face either way. Its base
is the floor tile from (112, 192) to (128, 208).

The cat and the dog move a little now and then (an ear, a stretch, a wagging tail, a
lifted head). The page does that by shifting pixels of these two frames, so it needs to
know where things are on them: `layout.cat` (`ear`, `seam`) and `layout.optional.dog`
(`tail`, `seam`, and `tongue`, the pixel under his mouth where it shows when he pants)
in `public/anim.js`, measured in logical pixels from each frame's top left. Redraw
either animal and those numbers want measuring again.

## Pets

Khione (the cat) and Oreo (the dog) leave their places and walk about. In her bed
Khione is the `cat` tile, and on the rug Oreo is the `dog` tile, exactly as above.
Anywhere else each is a frame of its own sheet, declared under the optional top-level
`pets`, which mirrors `characters`:

```json
"pets": {
  "khione": {
    "image": "pets/khione.png",
    "frameWidth": 48,
    "frameHeight": 40,
    "animations": {
      "walk_down":  [[0,0,48,40],   [48,0,48,40],   [96,0,48,40],   [144,0,48,40]],
      "walk_up":    [[0,40,48,40],  [48,40,48,40],  [96,40,48,40],  [144,40,48,40]],
      "walk_left":  [[0,80,48,40],  [48,80,48,40],  [96,80,48,40],  [144,80,48,40]],
      "walk_right": [[0,120,48,40], [48,120,48,40], [96,120,48,40], [144,120,48,40]],
      "sit":        [[0,160,48,40], [48,160,48,40], [96,160,48,40], [144,160,48,40]],
      "sleep":      [[0,200,48,40], [48,200,48,40], [96,200,48,40], [144,200,48,40]]
    }
  },
  "oreo": { "image": "pets/oreo.png", "frameWidth": 48, "frameHeight": 40, "animations": { "...": "the same six rows" } }
}
```

- The IDs are `khione` and `oreo`, and there are no others.
- A sheet is four columns by six rows of cells 24×20 logical pixels: 48×40 art pixels
  at scale 2, so the PNG is exactly 192×240 (96×120 at scale 1). `frameWidth` and
  `frameHeight` are the cell's size in art pixels.
- The rows, top to bottom, are `walk_down`, `walk_up`, `walk_left`, `walk_right`, `sit`
  and `sleep`, four frames each, and every rectangle is the cell its row and column
  say: frame `i` of row `r` is `[i × frameWidth, r × frameHeight, frameWidth, frameHeight]`.
- `sit`: frame 0 idle, 1 a blink, 2 an ear or tail twitch, 3 happy (purring for the cat,
  panting for the dog; it is what a petted pet shows). `sleep`: frames 0 and 1 are one
  breath; 2 and 3 repeat them or are a small stretch, played as the pet wakes.
- In every cell the feet rest on art row 37 (two art pixels of margin below) and the
  animal is centred across the cell. The page puts the cell's column 12 (logical) over
  the middle of the floor tile the pet is on and the cell's bottom 13 pixels below the
  tile's top; on a desk the cat is drawn at the desk's left end, on its top. The cat is about
  28×20 art pixels, the dog about 40×28.
- Same palette, same alpha rule and same PNG kinds as every other sheet.

Both sheets, and `cat_bed`, are optional, each on its own:

- No `pets` section, no entry for one pet, or an entry whose PNG is not in the folder
  (or fails to load in the browser): that pet is drawn in code, walking, sitting and
  asleep, in the renderer's own colours. `npm run check-assets` passes, and prints a
  `no sheet for ... yet` note for an entry without its PNG.
- A PNG that is there must be right: exactly 192×240 at scale 2, every colour in the
  palette, alpha 0 or 255, all six rows of four cells. Otherwise the checker fails,
  and the page falls back to the code-drawn pet.
- `?procedural=1` uses neither the sheets nor the tiles, like everything else.

What the pets do, and when, is the model's business (`scene.roam`, "Pets on the move"
in `public/anim.js`); the art only has to stand, walk, sit and sleep.
