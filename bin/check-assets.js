#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { inflateSync } = require('node:zlib')
const { validate, inside } = require('../public/assets.js')

function paeth(a, b, c) {
  const p = a + b - c
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c)
  return da <= db && da <= dc ? a : db <= dc ? b : c
}

function decode(file, colors) {
  if (file.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      file.readUInt32BE(8) !== 13 || file.toString('latin1', 12, 16) !== 'IHDR') {
    throw Error('Invalid PNG signature or IHDR')
  }
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20)
  const indexed = file[25] === 3
  if (!width || !height || file[24] !== 8 || (!indexed && file[25] !== 6) ||
      file[26] || file[27] || file[28]) throw Error('Expected non-interlaced 8-bit RGBA or indexed PNG')
  const chunks = []
  let palette, alpha, ended = false
  for (let offset = 33; offset + 12 <= file.length;) {
    const length = file.readUInt32BE(offset)
    const type = file.toString('latin1', offset + 4, offset + 8)
    const data = file.subarray(offset + 8, offset + 8 + length)
    offset += length + 12
    if (offset > file.length) throw Error('Truncated PNG chunk')
    if (type === 'PLTE') palette = data
    if (type === 'tRNS') alpha = data
    if (type === 'IDAT') chunks.push(data)
    if (type === 'IEND') {
      ended = true
      break
    }
  }
  if (!ended || !chunks.length) throw Error('Missing PNG IDAT or IEND')
  if (indexed && (!palette || palette.length % 3 || palette.length > 768)) throw Error('Invalid PNG palette')
  const step = indexed ? 1 : 4
  const stride = width * step + 1
  const size = stride * height
  const pixels = inflateSync(Buffer.concat(chunks), { maxOutputLength: size })
  if (pixels.length !== size) throw Error('Incorrect PNG scanline length')
  for (let row = 0; row < size; row += stride) {
    const filter = pixels[row]
    if (filter > 4) throw Error('Invalid PNG filter')
    // Reconstruct each byte in place so the previous scanline is already unfiltered.
    for (let i = row + 1; i < row + stride; i++) {
      const a = i > row + step ? pixels[i - step] : 0
      const b = row ? pixels[i - stride] : 0
      const c = row && i > row + step ? pixels[i - stride - step] : 0
      if (filter === 1) pixels[i] += a
      if (filter === 2) pixels[i] += b
      if (filter === 3) pixels[i] += Math.floor((a + b) / 2)
      if (filter === 4) pixels[i] += paeth(a, b, c)
    }
    for (let i = row + 1; i < row + stride; i += step) {
      const offset = indexed ? pixels[i] * 3 : i
      if (indexed && offset >= palette.length) throw Error('Invalid PNG palette index')
      const opacity = indexed ? (alpha?.[pixels[i]] ?? 255) : pixels[i + 3]
      if (opacity !== 0 && opacity !== 255) throw Error('Expected alpha 0 or 255')
      if (opacity === 255) colors.add('#' + (indexed ? palette : pixels).toString('hex', offset, offset + 3))
    }
  }
  // '#rrggbb' of the pixel at x, y, or null where it is transparent.
  function colorAt(x, y) {
    const i = y * stride + 1 + x * step
    const offset = indexed ? pixels[i] * 3 : i
    const opacity = indexed ? (alpha?.[pixels[i]] ?? 255) : pixels[i + 3]
    return opacity ? '#' + (indexed ? palette : pixels).toString('hex', offset, offset + 3) : null
  }
  return { width, height, colorAt }
}

function check(dir) {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.log('no assets, procedural fallback in use')
      return
    }
    throw error
  }
  const errors = [], notes = []
  const colors = new Set(), images = new Map()
  // `sheet` is given for a pet's sheet, which may be missing (the pet is then drawn in code)
  // and which, when it is there, must be exactly `width` by `height`.
  function inspectImage(image, sheet) {
    if (sheet?.optional && !images.has(image) && !fs.statSync(path.join(dir, image), { throwIfNoEntry: false })) {
      notes.push('no sheet for ' + sheet.pet + ' yet (' + image + '), drawn in code')
      return null
    }
    if (!images.has(image)) {
      try {
        images.set(image, decode(fs.readFileSync(path.join(dir, image)), colors))
      } catch (error) {
        errors.push(image + ': ' + error.message)
        images.set(image, null)
      }
    }
    const size = images.get(image)
    if (size && sheet && (size.width !== sheet.width || size.height !== sheet.height)) {
      errors.push(image + ': ' + size.width + 'x' + size.height + ', expected ' + sheet.width + 'x' + sheet.height)
    }
    return (name, rect) => {
      if (size && rect && !inside(rect, size.width, size.height)) errors.push(name + ' out of bounds')
    }
  }
  // Shared validation checks optional frames such as cat_blink against their logical footprints.
  const { audio, palette, outdated, errors: invalid } = validate(raw, { inspectImage })
  errors.push(...invalid)
  for (const file of Object.values(audio)) {
    if (!fs.statSync(path.join(dir, file), { throwIfNoEntry: false })?.isFile()) errors.push('Missing file ' + file)
  }
  if (colors.size > 32) errors.push(colors.size + ' opaque colours exceeds 32')
  for (const color of palette) if (!colors.has(color)) errors.push('Unused palette colour ' + color)
  const missing = [...colors].filter(color => !palette.includes(color))
  if (missing.length) errors.push('Missing from palette: ' + missing.join(', '))
  if (errors.length) throw Error(errors.join('\n'))
  console.log(images.size + ' PNGs, ' + colors.size + ' opaque colours, ' + Object.keys(audio).length + ' audio files')
  // Art made to an earlier footprint still passes; say so, since the room now expects another size.
  for (const note of outdated) console.log('older footprint: ' + note)
  for (const note of notes) console.log(note)
}

if (require.main === module) {
  try {
    check(path.resolve(process.argv[2] || path.join(__dirname, '../public/assets')))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

module.exports = { decode }
