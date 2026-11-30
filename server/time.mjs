const berlin = typeof Intl === 'undefined' ? null : new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function berlinParts(value) {
  const native = globalThis.RailBackground?.berlin
  if (native) return native(Number(value))
  const parts = Object.fromEntries(berlin.formatToParts(value).map(({ type, value }) => [type, value]))
  return [parts.year, parts.month, parts.day].join('-') + ' ' + [parts.hour, parts.minute, parts.second].join(':')
}

export const berlinClock = date => berlinParts(date).slice(11, 16)

export function railwayTime(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? value.toISOString() : null
  if (typeof value !== 'string') return null
  let text = value.replace(/^(\d{4})-?(\d{2})-?(\d{2})T(\d{2}):?(\d{2}):?(\d{2})?/, (_, y, m, d, h, min, s) =>
    y + '-' + m + '-' + d + 'T' + h + ':' + min + ':' + (s || '00'))
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(text)) return Number.isFinite(Date.parse(text)) ? new Date(text).toISOString() : null
  const target = Date.parse(text + 'Z')
  if (!Number.isFinite(target)) return null
  let estimate = target
  for (let step = 0; step < 3; step += 1) {
    const localEquivalent = Date.parse(berlinParts(estimate).replace(' ', 'T') + 'Z')
    const adjustment = target - localEquivalent
    if (Math.abs(adjustment) < 1000) return new Date(estimate + adjustment).toISOString()
    estimate += adjustment
  }
  return null
}

export function berlinDay(value = new Date()) {
  const date = new Date(value)
  return Number.isFinite(+date) ? berlinParts(date).slice(0, 10) : null
}

export function serviceDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null
  const noon = railwayTime(value + 'T12:00')
  return noon && berlinDay(noon) === value ? noon : null
}
