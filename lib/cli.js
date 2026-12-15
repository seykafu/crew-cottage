// These commands accept long options only, as --name value or --name=value.
function parseOptions(strings, flags = [], args = process.argv.slice(2)) {
  const values = Object.create(null), positionals = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') {
      positionals.push(...args.slice(i + 1))
      break
    }
    if (!arg.startsWith('-')) {
      positionals.push(arg)
      continue
    }
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg)
    if (!match) throw new Error('Unknown option ' + arg)
    const [, name, inline] = match
    if (flags.includes(name) && inline === undefined) values[name] = true
    else if (strings.includes(name)) {
      if (inline === undefined && (!args[i + 1] || args[i + 1].startsWith('-'))) {
        throw new Error('Expected a value for --' + name)
      }
      values[name] = inline ?? args[++i]
    } else throw new Error('Unknown option ' + arg)
  }
  return { values, positionals }
}

module.exports = { parseOptions }
