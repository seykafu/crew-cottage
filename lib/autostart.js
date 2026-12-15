const path = require('node:path')
const fs = require('node:fs')

const LABEL = 'com.crew-cottage.office'
const DEFAULT_PORT = 4517
const brewKeg = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/

function versionSpecific(node) {
  return /\/Cellar\/|\/v?\d+\.\d+(?:\.\d+)*(?:[-+][^/]+)?\//.test(node)
}

function stableNodePath({
  env = process.env, execPath = process.execPath,
  realpathSync = fs.realpathSync, accessSync = fs.accessSync
} = {}) {
  let executable
  try {
    executable = realpathSync(execPath)
  } catch {
    return execPath
  }

  const candidates = (env.PATH || '').split(path.delimiter)
    .filter(Boolean).map(directory => path.resolve(directory, 'node'))
  candidates.push('/opt/homebrew/bin/node', '/usr/local/bin/node')
  const keg = brewKeg.exec(executable)
  if (keg) candidates.push(path.join(keg[1], 'opt', keg[2], 'bin', 'node'))

  for (const candidate of candidates) {
    if (versionSpecific(candidate) || /\/(?:tmp|temp|_?npx|_npx-[^/]+)\/|^\/(?:private\/)?var\/folders\//i.test(candidate)) continue
    try {
      if (realpathSync(candidate) !== executable) continue
      accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // Try the next candidate if this path is missing or inaccessible.
    }
  }
  return execPath
}

function parsePort(value) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Port must be an integer from 1 to 65535')
  }
  return Number(value)
}

function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

function plist({ node, root, log, port }) {
  const environment = port === undefined ? '' : `
  <key>EnvironmentVariables</key>
  <dict>
    <key>CREW_COTTAGE_PORT</key>
    <string>${xml(port)}</string>
  </dict>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(node)}</string>
    <string>${xml(path.join(root, 'server.js'))}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(root)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>${environment}
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`
}

// Read the optional port from the XML format we generate.
function installedPort(content) {
  const match = /<key>CREW_COTTAGE_PORT<\/key>\s*<string>(\d+)<\/string>/.exec(content)
  return match ? parsePort(match[1]) : DEFAULT_PORT
}

function installedNode(content) {
  const match = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(content)
  const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }
  return match?.[1].replace(/&(?:amp|lt|gt|quot|apos);/g, entity => entities[entity])
}

module.exports = { LABEL, DEFAULT_PORT, parsePort, plist, installedPort, installedNode, stableNodePath, versionSpecific }
