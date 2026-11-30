import { sameStop } from './rail-model.mjs'
import { berlinClock } from './time.mjs'

const hour = 3600_000
const clock = value => berlinClock(new Date(value))
const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN

export function savedTripEntry(trip) {
  const railLegs = trip.legs.filter(leg => leg.mode === 'train' && leg.stops.length)
  const first = railLegs[0]?.stops[0]
  const last = railLegs.at(-1)?.stops.at(-1)
  const depart = timestamp(first?.departure?.planned ?? first?.arrival?.planned)
  const arrive = timestamp(last?.arrival?.expected ?? last?.arrival?.planned ?? last?.departure?.planned)
  return {
    trip,
    from: Number.isFinite(depart) ? depart - 24 * hour : 0,
    until: Number.isFinite(arrive) ? arrive + 2 * hour : 0,
  }
}

function delayLabel(delay) {
  if (delay === 0) return '准点'
  return delay > 0 ? '延误 ' + delay + ' 分钟' : '提前 ' + Math.abs(delay) + ' 分钟'
}

function matchingStop(stops, current, index) {
  if (stops[index] && sameStop(stops[index], current)) return stops[index]
  return stops.find(stop => sameStop(stop, current))
}

export function tripUpdate(previous, current, now = Date.now()) {
  const changes = new Map()
  const add = (rank, text) => {
    if (!changes.has(text) || changes.get(text) > rank) changes.set(text, rank)
  }

  if (current.legs.length !== previous.legs.length) add(1, '行程区段或换乘安排有变化')
  const legs = current.legs.map((leg, index) => {
    const before = previous.legs[index]
    if (!before) return leg
    if (before.train !== leg.train && (leg.mode === 'train' || before.mode === 'train')) {
      add(1, '区段车次 ' + before.train + ' → ' + leg.train)
    }
    if (leg.mode !== 'train' || before.train !== leg.train) return leg
    const oldNotes = new Set(before.notes ?? [])
    for (const note of leg.notes ?? []) {
      if (typeof note === 'string' && note.trim() && !oldNotes.has(note)) add(4, leg.train + ' · ' + note.trim().slice(0, 160))
    }
    const stops = leg.stops.map((stop, stopIndex) => {
      const oldStop = matchingStop(before.stops, stop, stopIndex)
      if (!oldStop) return stop
      const result = { ...stop }
      for (const direction of ['arrival', 'departure']) {
        const oldEvent = oldStop[direction]
        const live = stop[direction]
        if (!oldEvent || !live) continue

        const keepsSchedule = timestamp(oldEvent.planned) === timestamp(live.planned)
        const hasActualTime = Number.isFinite(live.delay) || Boolean(live.expected)
        const plannedOnly = leg.provider === 'GTFS'
        const hasStatus = !plannedOnly && (hasActualTime || Boolean(live.cancelled) || leg.provider === 'DB RIS' || leg.provider === 'DB Navigator')
        const validAfter = timestamp(live.expected ?? live.planned ?? oldEvent.planned)
        const report = !Number.isFinite(validAfter) || validAfter >= now - 2 * hour
        const action = direction === 'arrival' ? '到达' : '发车'
        const prefix = leg.train + ' · ' + stop.name + ' '

        if (report) {
          if (live.cancelled && !oldEvent.cancelled) add(0, prefix + action + '取消')
          if (!live.cancelled && oldEvent.cancelled && hasStatus) add(0, prefix + action + '恢复')
          if (!live.cancelled && !keepsSchedule && Number.isFinite(timestamp(oldEvent.planned)) && Number.isFinite(timestamp(live.planned))) {
            add(2, prefix + '计划' + action + '改为 ' + clock(live.planned))
          }

          if (!live.cancelled && Number.isFinite(live.delay) && live.delay !== oldEvent.delay && (live.delay !== 0 || Number.isFinite(oldEvent.delay))) {
            add(3, prefix + action + ' ' + delayLabel(live.delay))
          }
          const beforePlatform = oldEvent.platform ?? oldEvent.plannedPlatform
          const updatedPlatform = live.platform ?? (live.plannedPlatform !== oldEvent.plannedPlatform ? live.plannedPlatform : null)
          if (!live.cancelled && updatedPlatform && updatedPlatform !== beforePlatform) {
            add(1, prefix + (beforePlatform ? '站台 ' + beforePlatform + ' → ' : '站台已公布 ') + updatedPlatform)
          }
        }

        const stable = { ...live }
        if (!hasStatus && !live.cancelled && oldEvent.cancelled) stable.cancelled = true
        if (!hasActualTime && !live.cancelled && keepsSchedule && !stable.cancelled) {
          stable.delay = oldEvent.delay
          stable.expected = oldEvent.expected
        }
        if (!live.platform && (live.plannedPlatform === oldEvent.plannedPlatform || !live.plannedPlatform)) stable.platform = oldEvent.platform
        result[direction] = stable
      }
      return result
    })
    return { ...leg, stops }
  })

  const messages = [...changes].sort((a, b) => a[1] - b[1]).map(([text]) => text)
  const trip = { ...current, legs }
  if (!messages.length) return { trip, alert: null }
  const from = trip.legs[0].stops[0].name
  const to = trip.legs.at(-1).stops.at(-1).name
  const body = messages.slice(0, 3).join('\n') + (messages.length > 3 ? '\n另有 ' + (messages.length - 3) + ' 项变化' : '')
  return { trip, alert: { title: from + ' → ' + to, body } }
}
