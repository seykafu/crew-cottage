const { TZ } = require('./constants')
const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
})

function dayKey(ms) {
  const parts = Object.fromEntries(format.formatToParts(ms).map(p => [p.type, p.value]))
  return [parts.year, parts.month, parts.day].join('-')
}

module.exports = { dayKey }
