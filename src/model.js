import { Capacitor } from '@capacitor/core'

const timezone = 'Europe/Berlin'
const storeKey = 'bahn-companion:trips:v1'
const dateISO = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateLabel = new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, month: 'long', day: 'numeric' })
const clock = new Intl.DateTimeFormat('de-DE', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export const today = () => dateISO.format(Date.now())
function datestr(value, formatter) {
  if (typeof value !== 'string') return '—'
  const date = new Date(value.length === 10 ? value + 'T12:00:00Z' : value)
  return Number.isFinite(date.valueOf()) ? formatter.format(date) : '—'
}
export const displayTime = value => datestr(value, clock)
export const displayDate = value => datestr(value, dateLabel)
export const isoDate = value => datestr(value, dateISO)

export const demo = {
  id: 'sample', source: '示例行程', date: '2026-11-29', demo: true,
  legs: [{
    train: 'ICE 1005', mode: 'train',
    stops: [
      { name: 'Berlin Hbf', eva: '8011160', departure: { planned: '2026-11-29T09:04:00+01:00', expected: '2026-11-29T09:16:00+01:00', delay: 12, platform: '4' } },
      { name: 'Halle (Saale) Hbf', eva: '8010159', arrival: { planned: '2026-11-29T10:08:00+01:00', expected: '2026-11-29T10:20:00+01:00', delay: 12, platform: '8' } },
      { name: 'Erfurt Hbf', eva: '8010101', arrival: { planned: '2026-11-29T10:42:00+01:00', expected: '2026-11-29T10:54:00+01:00', delay: 12, platform: '1' } },
      { name: 'Nürnberg Hbf', eva: '8000284', arrival: { planned: '2026-11-29T11:48:00+01:00', expected: '2026-11-29T12:00:00+01:00', delay: 12, platform: '9' } },
      { name: 'München Hbf', eva: '8000261', arrival: { planned: '2026-11-29T13:02:00+01:00', expected: '2026-11-29T13:14:00+01:00', delay: 12, platform: '21' } },
    ],
  }],
}

export function loadTrips() {
  try {
    const saved = window.localStorage.getItem(storeKey)
    if (saved) {
      const trips = JSON.parse(saved)
      if (Array.isArray(trips)) return trips.filter(trip => trip?.id && Array.isArray(trip.legs) && trip.legs.length)
    }
  } catch {
    // Local storage may be disabled by the host.
  }
  return [demo]
}

export function clearLegacyTrips() {
  try { window.localStorage.removeItem(storeKey) } catch {
    // A blocked legacy store has no data to migrate on the next launch.
  }
}

export function persistTrips(trips) {
  try {
    window.localStorage.setItem(storeKey, JSON.stringify(trips))
  } catch {
    return false
  }
  return true
}

export const endpoints = trip => [trip.legs[0].stops[0], trip.legs.at(-1).stops.at(-1)]
export const trainLabel = trip => {
  const names = [...new Set(trip.legs.filter(leg => leg.mode !== 'walk').map(leg => leg.train))]
  return names.slice(0, 2).join(' · ') + (names.length > 2 ? ' +' + (names.length - 2) : '')
}

const sourceKey = 'bahn-companion:sources:v1'

export function getSources() {
  try { return JSON.parse(window.localStorage.getItem(sourceKey) ?? '{}') ?? {} }
  catch { return {} }
}

export function setSources(sources) {
  window.localStorage.setItem(sourceKey, JSON.stringify(sources))
}

export function rail(action, payload = {}) {
  const settings = ['search', 'refresh', 'rotation', 'insights'].includes(action) ? getSources() : undefined
  const request = { action, ...payload, settings }
  const data = Capacitor.isNativePlatform()
    ? import('../server/api.mjs').then(({ handleRequest }) => handleRequest(request))
    : fetch('/api/rail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })
      .then(response => {
        if (!response.ok) throw new Error('无法连接铁路服务。')
        return response.json()
      })
  return data.then(result => {
    if (result.error) throw new Error(result.error)
    return result.data
  })
}
