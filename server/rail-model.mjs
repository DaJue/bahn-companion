import { berlinDay, railwayTime } from './time.mjs'
import { fold, knownStation } from './stations.mjs'

export const trainPattern = /\b(?:ICE|ICE-T|IC|ECE|EC|EN|NJ|RJX|RJ|FLX|IRE|RE|RB|S|TGV|DPN|MEX|RER|TER|BRB|HLB|VIA|RBX|WEST|WB)\s?[- ]?\s?\d{1,6}\b/i

export function trainName(value) {
  const text = String(value ?? '').trim().toUpperCase().replaceAll('_', ' ').replace(/\s+/g, ' ')
  const match = text.match(/^([A-Z][A-Z-]*?)?[- ]?(\d{1,6})$/)
  return match ? [match[1], match[2]].filter(Boolean).join(' ') : null
}

export function makeStop(name, eva = null, arrival = null, departure = null) {
  const id = eva == null ? null : String(eva)
  return { name: String(name ?? '').trim(), eva: id ?? knownStation({ name })?.eva ?? null, arrival, departure }
}

export function event(planned, expected, platform, plannedPlatform, cancelled = false, delay) {
  const base = railwayTime(planned)
  const real = railwayTime(expected)
  if (!base && !real && !cancelled) return null
  return {
    planned: base, expected: cancelled ? null : real, platform: platform == null ? null : String(platform),
    plannedPlatform: plannedPlatform == null ? null : String(plannedPlatform), cancelled,
    delay: cancelled ? null : Number.isFinite(delay) ? delay : base && real ? Math.round((Date.parse(real) - Date.parse(base)) / 60_000) : null,
  }
}

export const legStart = leg => leg.stops[0]?.departure?.planned ?? leg.stops[0]?.arrival?.planned
export const legEnd = leg => leg.stops.at(-1)?.arrival?.planned ?? leg.stops.at(-1)?.departure?.planned

export function makeTrip(legs, source, extras = {}) {
  if (!legs.length || legs.some(leg => leg.stops.length < 2 || leg.stops.some(stop => !stop.name))) return null
  const date = berlinDay(legStart(legs[0]))
  if (!date) return null
  const id = legs.map(leg => [leg.train, fold(leg.stops[0].name), fold(leg.stops.at(-1).name), legStart(leg)].join(':')).join('|')
  return { id, source, date, legs, ...extras }
}

export function sameStop(left, right) {
  if (left.eva && right.eva && left.eva === right.eva) return true
  const a = fold(left.name)
  const b = fold(right.name)
  return Boolean(a && b && (a === b || a.endsWith('hbftief') && a.slice(0, -4) === b || b.endsWith('hbftief') && b.slice(0, -4) === a))
}

export function sectionOf(candidate, original) {
  const first = original.stops[0]
  const last = original.stops.at(-1)
  const currentTime = Date.parse(legStart(original))
  const index = candidate.stops.findIndex(stop => sameStop(stop, first) && Math.abs(Date.parse(stop.departure?.planned ?? stop.arrival?.planned) - currentTime) < 16 * 60_000)
  if (index < 0) return null
  const end = candidate.stops.findIndex((stop, i) => i > index && sameStop(stop, last))
  if (end < 0) return null
  return {
    ...candidate, before: candidate.stops.slice(0, index), stops: candidate.stops.slice(index, end + 1), after: candidate.stops.slice(end + 1),
  }
}

export function uniqueNotes(notes) {
  return Array.from(new Set(notes.filter(value => typeof value === 'string' && value.trim()))).slice(0, 8)
}
