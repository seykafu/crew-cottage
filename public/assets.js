// Shared by the renderer and the offline checker. Keep usable siblings of bad entries.
;(function (root) {
  'use strict'

  const ids = ['kasey', 'builder', 'writer', 'researcher', 'deep-researcher', 'artist', 'composer', 'codex', 'visitor']
  const poses = ['walk_down', 'walk_up', 'walk_left', 'walk_right', 'idle', 'sit', 'celebrate']
  // The two pets' sheets, both optional: four frames a row, in this order from the top.
  const petIds = ['khione', 'oreo']
  const petPoses = ['walk_down', 'walk_up', 'walk_left', 'walk_right', 'sit', 'sleep']
  const petCell = [24, 20], petFrames = 4
  // Logical footprints, including transparent padding. `table` is no longer drawn.
  const catSize = [23, 14]
  const tiles = {
    floor: [16, 16], wall: [16, 48], window_day: [46, 35], window_night: [46, 35],
    desk: [60, 24], chair: [16, 16], table: [88, 24], corkboard: [76, 33], chalkboard: [88, 34],
    rug: [192, 92], plant: [19, 27], lamp_on: [13, 18], lamp_off: [13, 18], cat: catSize, cat_blink: catSize,
    cat_bed: catSize,
    door: [28, 42], prop_monitor: [17, 15], prop_typewriter: [17, 16], prop_books: [17, 13],
    prop_candle_globe: [48, 17], prop_easel: [17, 24], prop_keyboard: [18, 10], prop_terminal: [17, 15],
    meeting_table: [144, 72], meeting_gate: [24, 26],
    lantern: [12, 18], shoji: [32, 40], bonsai: [16, 16], tea_set: [16, 10],
    scroll: [14, 30], coat_rack: [14, 34], umbrella_stand: [10, 16], dog: [24, 18]
  }
  // Footprints from before the room grew. Art made to them is still accepted (see the README).
  const older = { chalkboard: [53, 32], rug: [134, 57] }
  const sounds = ['music', 'handoff', 'done', 'alert', 'footstep']
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  function validPath(path, audio = false) {
    return typeof path === 'string' && !path.includes('..') &&
      /^[\w.-]+(?:\/[\w.-]+)*$/.test(path) &&
      (audio ? /\.(wav|mp3|m4a|ogg)$/ : /\.png$/).test(path)
  }

  function validate(raw, { inspectImage } = {}) {
    const errors = [], characters = {}, pets = {}, audio = {}, palette = [], frames = {}, outdated = []
    const scale = raw?.scale === undefined ? 1 : raw.scale
    const result = { scale: 1, errors, characters, pets, audio, palette, outdated, tiles: { frames } }
    if (!record(raw) || raw.version !== 1 || ![1, 2].includes(scale) || raw.tile !== 16 * scale) {
      errors.push('Expected manifest version 1, scale 1 or 2 and tile 16 × scale')
      return result
    }
    result.scale = scale
    const width = 16 * scale, height = 24 * scale
    if (!Array.isArray(raw.palette)) errors.push('Expected palette array')
    else {
      if (raw.palette.length > 32) errors.push('Palette exceeds 32 colours')
      raw.palette.forEach((color, i) => {
        if (typeof color !== 'string' || !/^#[a-f\d]{6}$/i.test(color)) errors.push('Invalid palette entry ' + i)
        else if (palette.includes(color.toLowerCase())) errors.push('Duplicate palette entry ' + i)
        else palette.push(color.toLowerCase())
      })
    }
    function entries(value, name, allowed) {
      if (value === undefined) return []
      if (!record(value)) {
        errors.push(name + ' must be an object')
        return []
      }
      return Object.entries(value).filter(([key]) => {
        if (allowed.includes(key)) return true
        errors.push('Unknown ' + name + ' key ' + key)
        return false
      })
    }
    function rect(value, name, w, h) {
      if (Array.isArray(value) && value.length === 4 && value.every(Number.isSafeInteger) &&
          value[0] >= 0 && value[1] >= 0 && value[2] === w && value[3] === h) return value
      errors.push(name + ' invalid rectangle (expected ' + w + 'x' + h + ')')
      return null
    }
    for (const [id, sheet] of entries(raw.characters, 'characters', ids)) {
      const validImage = validPath(sheet?.image)
      if (!validImage) errors.push(id + ' invalid image path')
      const inspect = validImage && inspectImage ? inspectImage(sheet.image) : null
      const validSize = sheet?.frameWidth === width && sheet?.frameHeight === height
      if (!validSize) errors.push(id + ' expected ' + width + 'x' + height + ' frame size')
      const animations = {}
      entries(sheet?.animations, id + '.animations', poses)
      for (const name of poses) {
        const list = sheet?.animations?.[name]
        if (!Array.isArray(list) || !list.length) {
          errors.push(id + '.' + name + ' expected at least one frame')
          continue
        }
        const cells = list.map((value, i) => {
          const label = id + '.' + name + '[' + i + ']'
          const cell = rect(value, label, width, height)
          inspect?.(label, cell)
          return cell
        })
        animations[name] = cells
      }
      if (validImage && validSize) {
        characters[id] = { image: sheet.image, animations }
      }
    }
    // A pet's sheet is all or nothing: six rows of four cells, each where its row and column
    // say. A sheet that is declared but not there yet is no error (`optional`): the pet is drawn
    // in code until it arrives.
    const [petWidth, petHeight] = [petCell[0] * scale, petCell[1] * scale]
    for (const [id, sheet] of entries(raw.pets, 'pets', petIds)) {
      const before = errors.length
      const validImage = validPath(sheet?.image)
      if (!validImage) errors.push(id + ' invalid image path')
      const inspect = validImage && inspectImage ? inspectImage(sheet.image, { optional: true, pet: id,
        width: petWidth * petFrames, height: petHeight * petPoses.length }) : null
      if (sheet?.frameWidth !== petWidth || sheet?.frameHeight !== petHeight) {
        errors.push(id + ' expected ' + petWidth + 'x' + petHeight + ' frame size')
      }
      const animations = {}
      entries(sheet?.animations, id + '.animations', petPoses)
      petPoses.forEach((name, row) => {
        const list = sheet?.animations?.[name]
        if (!Array.isArray(list) || list.length !== petFrames) {
          errors.push(id + '.' + name + ' expected ' + petFrames + ' frames')
          return
        }
        animations[name] = list.map((value, i) => {
          const label = id + '.' + name + '[' + i + ']'
          const cell = rect(value, label, petWidth, petHeight)
          if (cell && (cell[0] !== i * petWidth || cell[1] !== row * petHeight)) {
            errors.push(label + ' expected at ' + i * petWidth + ',' + row * petHeight)
          }
          inspect?.(label, cell)
          return cell
        })
      })
      if (errors.length === before) pets[id] = { image: sheet.image, animations }
    }
    if (raw.tiles !== undefined) {
      if (!validPath(raw.tiles?.image)) errors.push('Invalid tiles image path')
      else result.tiles.image = raw.tiles.image
      if (raw.tiles?.frames === undefined) errors.push('Missing tiles.frames')
      const inspect = result.tiles.image ? inspectImage?.(result.tiles.image) : null
      for (const [name, value] of entries(raw.tiles?.frames, 'tiles.frames', Object.keys(tiles))) {
        let [w, h] = tiles[name]
        const was = older[name]
        if (was && Array.isArray(value) && value[2] === was[0] * scale && value[3] === was[1] * scale) {
          [w, h] = was
          outdated.push(name + ' is ' + w + 'x' + h + ', now ' + tiles[name].join('x'))
        }
        frames[name] = rect(value, name, w * scale, h * scale)
        inspect?.(name, frames[name])
      }
    }
    for (const [name, path] of entries(raw.audio, 'audio', sounds)) {
      if (validPath(path, true)) audio[name] = path
      else errors.push(name + ' invalid audio path')
    }
    return result
  }

  function inside(rect, width, height) {
    return !!rect && rect[0] + rect[2] <= width && rect[1] + rect[3] <= height
  }

  function lookup(assets, images, kind, id, pose, frame, direction) {
    if (!assets) return null
    const sheet = kind === 'tile' ? assets.tiles : kind === 'pet' ? assets.pets?.[id]
      : assets.characters[kind === 'helper' ? 'visitor' : id]
    const image = images.get(sheet?.image)
    if (!image) return null
    const name = pose === 'walk' ? 'walk_' + direction : pose
    const list = sheet.animations?.[name]
    // A newly loaded sheet can replace a longer procedural cycle between ticks.
    const rect = kind === 'tile' ? sheet.frames[id] : list?.[frame % list.length]
    return inside(rect, image.naturalWidth, image.naturalHeight) ? { image, rect } : null
  }

  async function load(onManifest, onImage) {
    let assets
    try {
      const response = await fetch('/assets/manifest.json')
      if (!response.ok) throw new Error()
      assets = validate(await response.json())
    } catch {
      console.info('No assets, procedural fallback in use')
      return
    }
    if (assets.errors.length) console.info('Some asset entries are invalid, using fallbacks')
    onManifest(assets)
    const paths = new Set([assets.tiles.image, ...Object.values(assets.characters).map(sheet => sheet.image),
                           ...Object.values(assets.pets).map(sheet => sheet.image)])
    for (const path of paths) {
      if (!path) continue
      const image = new Image()
      image.onload = () => onImage(path, image)
      image.onerror = () => console.info('Unavailable image:', path)
      image.src = '/assets/' + path
    }
  }

  const api = { validate, lookup, inside, load, petIds, petPoses }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CrewAssets = api
})(globalThis)
