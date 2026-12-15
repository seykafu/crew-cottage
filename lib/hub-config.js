// Hub mode settings and secrets. Shared by the server (lib/hub.js) and the CLIs (bin/hub.js, bin/hooks.js).
// Nothing here reads the clock or the filesystem.
const crypto = require('node:crypto')

const CONFIG_FILE = 'config.json'
const PAIR_FILE = 'pair.json'
const TOKEN_ENV = 'CREW_COTTAGE_HUB_TOKEN'
const TOKEN_HEADER = 'X-Crew-Cottage-Token'
const DEVICE_HEADER = 'X-Crew-Cottage-Device'
// The __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and has Path=/.
const COOKIE = '__Host-crew-cottage'
const SESSION_MS = 90 * 24 * 60 * 60 * 1000
const PAIR_MS = 10 * 60 * 1000
const PAIR_TRIES = 5
const SECRET_RE = /^[A-Za-z0-9_-]{32,128}$/
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
// No I, L, O, U, 0 or 1, so a code read off one screen and typed on another cannot be misread.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const CODE_LENGTH = 8

const newSecret = () => crypto.randomBytes(32).toString('base64url')
const digest = value => crypto.createHash('sha256').update(String(value)).digest()
// Hash both sides first: timingSafeEqual needs equal lengths, and this hides the length too.
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b))
const validPort = port => Number.isInteger(port) && port >= 0 && port <= 65535

// Returns { hub, secrets, invalid }. `hub` is null unless hub mode is switched on and every field is valid:
// a half-valid section turns hub mode off instead of running with a weaker check than the owner asked for.
function parseHub(text) {
  let data
  try { data = JSON.parse(text) } catch { return { hub: null, secrets: [], invalid: true } }
  const raw = data?.hub
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { hub: null, secrets: [], invalid: false }
  const secrets = [raw.token, raw.cookieKey].filter(x => typeof x === 'string' && SECRET_RE.test(x))
  if (raw.enabled !== true) return { hub: null, secrets, invalid: false }
  const list = (value, test) => Array.isArray(value) && value.every(x => typeof x === 'string' && test(x))
  const logins = raw.logins ?? []
  const valid = secrets.length === 2 && raw.token !== raw.cookieKey && validPort(raw.port) &&
    list(raw.hosts, x => HOST_RE.test(x)) && raw.hosts.length >= 1 && raw.hosts.length <= 8 &&
    list(logins, x => x.length >= 1 && x.length <= 254 && x === x.toLowerCase()) && logins.length <= 32
  if (!valid) return { hub: null, secrets, invalid: true }
  return {
    hub: { hosts: [...raw.hosts], logins: [...logins], port: raw.port, token: raw.token, cookieKey: raw.cookieKey },
    secrets, invalid: false
  }
}

// A paired browser holds `v1.<expiry ms>.<nonce>.<HMAC>`. Nothing is stored on the hub, so the server never
// writes config.json: `hub unpair` signs every browser out by replacing the key.
const sign = (key, body) => crypto.createHmac('sha256', key).update('browser-session\n' + body).digest('base64url')
function mintSession(key, now) {
  const body = ['v1', now + SESSION_MS, crypto.randomBytes(9).toString('base64url')].join('.')
  return body + '.' + sign(key, body)
}
function validSession(key, value, now) {
  if (typeof value !== 'string' || value.length > 200) return false
  const parts = value.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1' || !/^\d{1,16}$/.test(parts[1])) return false
  return same(parts[3], sign(key, parts.slice(0, 3).join('.'))) && Number(parts[1]) > now
}

function newPairCode() {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]
  return code
}
const normalizeCode = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64)
const codeHash = code => digest('pair-code\n' + normalizeCode(code)).toString('hex')

// The host a request was addressed to, if it is one of the hub's own names. Port 443 is what
// `tailscale serve` publishes; a browser leaves it out of Host, other clients may not.
function allowedHost(value, hosts) {
  const name = String(value ?? '').toLowerCase().replace(/:443$/, '')
  return hosts.includes(name) ? name : null
}

module.exports = {
  CONFIG_FILE, PAIR_FILE, TOKEN_ENV, TOKEN_HEADER, DEVICE_HEADER, COOKIE, SESSION_MS, PAIR_MS, PAIR_TRIES,
  SECRET_RE, HOST_RE, CODE_LENGTH, newSecret, same, validPort, parseHub, mintSession, validSession,
  newPairCode, normalizeCode, codeHash, allowedHost
}
