// Shared by the renderer and the offline checker. Keep usable siblings of bad entries.
;(function (root) {
  'use strict'

  const ids = ['kasey', 'builder', 'writer', 'researcher', 'deep-researcher', 'artist', 'composer', 'codex', 'visitor']
  const counts = { walk_down: 4, walk_up: 4, walk_left: 4, walk_right: 4, idle: 2, sit: 2, celebrate: 2 }
  const tiles = ['floor', 'wall', 'window_day', 'window_night', 'desk', 'chair', 'table', 'corkboard',
    'chalkboard', 'rug', 'plant', 'lamp_on', 'lamp_off', 'cat', 'door', 'prop_monitor', 'prop_typewriter',
    'prop_books', 'prop_candle_globe', 'prop_easel', 'prop_keyboard', 'prop_terminal']
  const sounds = ['music', 'handoff', 'done', 'alert', 'footstep']
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  function validPath(path, audio = false) {
    return typeof path === 'string' && !path.includes('..') &&
      /^[\w.-]+(?:\/[\w.-]+)*$/.test(path) &&
      (audio ? /\.(wav|mp3|m4a|ogg)$/ : /\.png$/).test(path)
  }

  function validate(raw, { inspectImage } = {}) {
    const errors = [], characters = {}, audio = {}, palette = [], frames = {}
    const result = { errors, characters, audio, palette, tiles: { frames } }
    if (!record(raw) || raw.version !== 1 || raw.tile !== 16) {
      errors.push('Expected manifest version 1 and tile 16')
      return result
    }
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
    function rect(value, name, character = false) {
      if (Array.isArray(value) && value.length === 4 && value.every(Number.isSafeInteger) &&
          value[0] >= 0 && value[1] >= 0 && value[2] > 0 && value[3] > 0 &&
          (!character || (value[2] === 16 && value[3] === 24))) return value
      errors.push(name + ' invalid rectangle' + (character ? ' (expected 16x24)' : ''))
      return null
    }
    for (const [id, sheet] of entries(raw.characters, 'characters', ids)) {
      const validImage = validPath(sheet?.image)
      if (!validImage) errors.push(id + ' invalid image path')
      const inspect = validImage && inspectImage ? inspectImage(sheet.image) : null
      if (sheet?.frameWidth !== 16 || sheet?.frameHeight !== 24) errors.push(id + ' expected 16x24 frame size')
      const animations = {}
      entries(sheet?.animations, id + '.animations', Object.keys(counts))
      for (const [name, count] of Object.entries(counts)) {
        const list = sheet?.animations?.[name]
        if (!Array.isArray(list) || list.length !== count) {
          errors.push(id + '.' + name + ' expected ' + count + ' frames')
          if (!Array.isArray(list)) continue
        }
        const cells = list.map((value, i) => {
          const label = id + '.' + name + '[' + i + ']'
          const cell = rect(value, label, true)
          inspect?.(label, cell)
          return cell
        })
        if (cells.length === count) animations[name] = cells
      }
      if (validImage && sheet.frameWidth === 16 && sheet.frameHeight === 24) {
        characters[id] = { image: sheet.image, animations }
      }
    }
    if (raw.tiles !== undefined) {
      if (!validPath(raw.tiles?.image)) errors.push('Invalid tiles image path')
      else result.tiles.image = raw.tiles.image
      if (raw.tiles?.frames === undefined) errors.push('Missing tiles.frames')
      const inspect = result.tiles.image ? inspectImage?.(result.tiles.image) : null
      for (const [name, value] of entries(raw.tiles?.frames, 'tiles.frames', tiles)) {
        frames[name] = rect(value, name)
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
    const sheet = kind === 'tile' ? assets.tiles : assets.characters[kind === 'helper' ? 'visitor' : id]
    const image = images.get(sheet?.image)
    if (!image) return null
    const name = pose === 'walk' ? 'walk_' + direction : pose
    const rect = kind === 'tile' ? sheet.frames[id] : sheet.animations[name]?.[frame]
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
    const paths = new Set([assets.tiles.image, ...Object.values(assets.characters).map(sheet => sheet.image)])
    for (const path of paths) {
      if (!path) continue
      const image = new Image()
      image.onload = () => onImage(path, image)
      image.onerror = () => console.info('Unavailable image:', path)
      image.src = '/assets/' + path
    }
  }

  const api = { validate, lookup, inside, load }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CrewAssets = api
})(globalThis)
