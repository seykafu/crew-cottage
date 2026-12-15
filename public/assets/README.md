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

- Include version, tile and palette. Characters, tiles and audio are independent
  optional sections. Omit individual characters, tiles or sounds as needed.
  An unavailable image, animation or invalid frame leaves the matching drawing
  procedural. The checker requires all seven animations for each declared character.
- Paths are relative to this directory. Use ASCII letters, digits, underscores,
  hyphens, dots and single forward slashes between components. No schemes, leading
  slash, double dots, backslashes, query strings or fragments.
- Use non-interlaced 8-bit RGBA or 8-bit indexed PNGs. List each distinct fully
  opaque RGB colour across all sheets exactly once as `#rrggbb` (32 maximum).
  Transparent and partially transparent pixels do not count. Use an empty palette
  for audio alone.
- Rectangles are integer `[x,y,width,height]` in source pixels from the top left,
  with nonnegative coordinates and positive sizes, entirely within the image.
- Character IDs are `kasey`, `builder`, `writer`, `researcher`, `deep-researcher`,
  `artist`, `composer`, `codex` and optionally `visitor`. Use 16×24 cells, four
  frames per walk direction and two per other pose in playback order. Idle frame
  zero doubles as the roster icon. Helpers use the visitor sit animation at 8×12.
- Audio accepts .wav, .mp3, .m4a and .ogg. Provide a seamless music loop.
  Missing or undecodable music stays silent. Effects use synthesized sounds until
  decoded. A failed task always uses a synthesized low thud.

## Tile footprints

Sizes are width × height in canvas pixels, including shadows and transparent gaps.
These are alignment targets. The renderer draws each rectangle at native size from
the top left. Floor and wall repeat across their areas. Keep labels, counts, speech,
status marks, evening tint and lamp glow out of the art.

| Frame | Pixels | Placement |
| --- | --- | --- |
| floor | 16×16 | Repeat over 320×160 below the wall |
| wall | 16×48 | Repeat horizontally over 320×48, including trim |
| window_day | 46×35 | Include sill and curtains, also used at twilight |
| window_night | 46×35 | Same footprint as day |
| desk | 60×24 | Regular and hot desks with shadow, omit mug and props |
| chair | 16×16 | Hot desk seat |
| table | 88×24 | Kasey's wide desk with shadow, omit accessories |
| corkboard | 76×33 | Include notes |
| chalkboard | 53×32 | Leave interior blank for live counts |
| rug | 134×57 | Include fringe |
| plant | 19×27 | Include pot |
| lamp_on | 13×18 | Night and twilight |
| lamp_off | 13×18 | Day |
| cat | 23×14 | Include bed |
| door | 28×42 | Include frame |
| prop_monitor | 17×15 | Builder |
| prop_typewriter | 17×16 | Writer, including paper |
| prop_books | 17×13 | Researcher, including magnifier |
| prop_candle_globe | 48×17 | Deep Researcher, star chart and candle left, globe right |
| prop_easel | 17×24 | Artist |
| prop_keyboard | 18×10 | Composer |
| prop_terminal | 17×15 | Codex |
