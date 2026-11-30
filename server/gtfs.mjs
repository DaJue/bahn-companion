import { unzipSync, strFromU8 } from 'fflate'
import GtfsRealtime from 'gtfs-realtime-bindings'
import { request } from './http.mjs'
import { berlinDay, railwayTime, serviceDate } from './time.mjs'
import { event, makeStop, trainName, uniqueNotes } from './rail-model.mjs'
import { fold } from './stations.mjs'

const folder = 'https://download.gtfs.de/germany/'
const feedCache = new Map()
let updatesCache

function cached(current, maxAge, loader) {
  if (current && Date.now() - current.time < maxAge) return current
  const entry = { time: Date.now() }
  entry.promise = loader().catch(error => { entry.time = 0; throw error })
  return entry
}

function rows(entries, name) {
  const text = strFromU8(entries[name + '.txt']).replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  const fields = lines.shift().split(',')
  return {
    fields,
    *[Symbol.iterator]() {
      for (const line of lines) {
        if (!line) continue
        yield line.includes('"')
          ? (line.match(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/g) ?? [])
            .map(field => field.replace(/^,/, '').replace(/^"|"$/g, '').replace(/""/g, '"'))
          : line.split(',')
      }
    },
  }
}

async function loadFeed(group) {
  const bytes = await request(folder + group + '_free/latest.zip', { type: 'bytes', timeout: 25_000 })
  return unzipSync(bytes, { filter: item => ['calendar.txt', 'calendar_dates.txt', 'stops.txt', 'stop_times.txt', 'routes.txt', 'trips.txt'].includes(item.name) })
}

function matchingRoutes(entries, service) {
  const routes = rows(entries, 'routes')
  const id = routes.fields.indexOf('route_id')
  const label = routes.fields.indexOf('route_short_name')
  const number = /^\d+$/.test(service)
  return new Map(Array.from(routes).flatMap(row => {
    const name = trainName(row[label])
    const matches = number ? name?.split(' ').at(-1) === service : name === service
    return matches ? [[row[id], name]] : []
  }))
}

function activeServices(entries, date) {
  const basic = date.replaceAll('-', '')
  const weekday = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7
  const active = new Set(Array.from(rows(entries, 'calendar')).filter(row => row[weekday] === '1' && row[7] <= basic && basic <= row[8]).map(row => row[9]))
  for (const [id, operation, day] of rows(entries, 'calendar_dates')) {
    if (day !== basic) continue
    if (operation === '1') active.add(id)
    if (operation === '2') active.delete(id)
  }
  return active
}

async function realtime() {
  const bytes = await request('https://realtime.gtfs.de/realtime-free.pb', { type: 'bytes', timeout: 14_000 })
  const feed = GtfsRealtime.transit_realtime.FeedMessage.decode(bytes)
  if (feed.header.timestamp && Date.now() - Number(feed.header.timestamp) * 1000 > 60 * 60_000) return new Map()
  const map = new Map()
  for (const item of feed.entity) {
    if (item.tripUpdate?.trip?.tripId) map.set(item.tripUpdate.trip.tripId, item.tripUpdate)
  }
  return map
}

function asTime(date, clock) {
  const [hour, minute, second] = String(clock).split(':').map(Number)
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null
  const day = new Date(date + 'T12:00:00Z')
  day.setUTCDate(day.getUTCDate() + Math.floor(hour / 24))
  return railwayTime(day.toISOString().slice(0, 10) + 'T' +
    [hour % 24, minute, second || 0].map(part => String(part).padStart(2, '0')).join(':'))
}

function gtfsEvent(date, clock, update, platform, cancelled, delay) {
  const planned = asTime(date, clock)
  if (!planned) return null
  const seconds = update?.delay ?? delay
  const forecast = update?.time ? new Date(Number(update.time) * 1000)
    : Number.isFinite(seconds) ? new Date(Date.parse(planned) + seconds * 1000) : null
  return event(planned, forecast, null, platform, cancelled)
}

function stopsFor(entries, candidates, date, updates) {
  const stationRecords = new Map()
  const stations = rows(entries, 'stops')
  const fields = Object.fromEntries(stations.fields.map((name, index) => [name, index]))
  for (const row of stations) {
    const label = row[fields.stop_name]
    const separate = label?.match(/^(.*)\s+Gl\.\s+(\S+)$/)
    stationRecords.set(row[fields.stop_id], {
      name: separate?.[1] ?? label, platform: row[fields.platform_code] || separate?.[2] || null,
    })
  }
  const stationTimes = new Map()
  for (const [id, arrival, departure, stationId, sequence] of rows(entries, 'stop_times')) {
    if (!candidates.has(id)) continue
    if (!stationTimes.has(id)) stationTimes.set(id, [])
    stationTimes.get(id).push({ arrival, departure, stationId, sequence: Number(sequence) })
  }

  return Array.from(stationTimes, ([id, timetable]) => {
    const train = candidates.get(id)
    const raw = updates.get(id)
    const update = raw && (!raw.trip.startDate || raw.trip.startDate === date.replaceAll('-', '')) ? raw : null
    const updateBySequence = new Map((update?.stopTimeUpdate ?? []).map(item => [item.stopSequence, item]))
    const updateByStop = new Map((update?.stopTimeUpdate ?? []).map(item => [item.stopId, item]))
    const cancelled = update?.trip.scheduleRelationship === 3 || update?.trip.scheduleRelationship === 7
    const sorted = timetable.sort((a, b) => a.sequence - b.sequence)
    const stops = sorted.map(({ arrival, departure, stationId, sequence }, index) => {
      const station = stationRecords.get(stationId)
      const live = updateBySequence.get(sequence) ?? updateByStop.get(stationId)
      const skipped = cancelled || live?.scheduleRelationship === 1
      const arrivalEvent = index === 0 ? null : gtfsEvent(date, arrival, live?.arrival, station?.platform, skipped, update?.delay)
      const departureEvent = index === sorted.length - 1 ? null : gtfsEvent(date, departure, live?.departure, station?.platform, skipped, update?.delay)
      return makeStop(station?.name, null, arrivalEvent, departureEvent)
    })
    return { train, mode: 'train', serviceDay: date, stops, provider: update ? 'GTFS-RT' : 'GTFS', notes: uniqueNotes([]) }
  }).filter(leg => leg.stops.length >= 2 && leg.stops.every(stop => stop.name))
}

export async function queryTimetable(service, date) {
  if (!serviceDate(date)) return []
  const groups = /^\d+$/.test(service) ? ['fv', 'rv'] : /^(RE|RB|IRE|S|MEX|DPN|BRB|HLB|VIA|RBX|RER) /.test(service) ? ['rv'] : ['fv']
  const data = await Promise.all(groups.map(group => {
    const record = cached(feedCache.get(group), 4 * 3600_000, () => loadFeed(group))
    feedCache.set(group, record)
    return record.promise
  }))
  const currentDay = berlinDay()
  const yesterday = berlinDay(Date.now() - 86_400_000)
  const live = currentDay === date || yesterday === date
  if (live) updatesCache = cached(updatesCache, 60_000, () => realtime().catch(() => new Map()))
  const selected = data.map(entries => {
    const route = matchingRoutes(entries, service)
    const active = activeServices(entries, date)
    const candidates = new Map()
    for (const [routeId, serviceId, tripId] of rows(entries, 'trips')) {
      if (route.has(routeId) && active.has(serviceId)) candidates.set(tripId, route.get(routeId))
    }
    return [entries, candidates]
  }).filter(([, candidates]) => candidates.size)
  if (!selected.length) return []
  const updates = live ? await updatesCache.promise.catch(() => new Map()) : new Map()
  return selected.flatMap(([entries, candidates]) => stopsFor(entries, candidates, date, updates)).slice(0, 28)
}

export async function stationsFromTimetable(query) {
  const term = fold(query)
  const matches = new Map()
  for (const group of ['fv', 'rv']) {
    const record = cached(feedCache.get(group), 4 * 3600_000, () => loadFeed(group))
    feedCache.set(group, record)
    const entries = await record.promise
    for (const [name] of rows(entries, 'stops')) {
      const key = fold(name)
      if (key.includes(term) && !matches.has(key)) matches.set(key, { name })
    }
    if (matches.size > 7) break
  }
  return [...matches.values()].sort((a, b) => (fold(a.name) === term ? -1 : 0) - (fold(b.name) === term ? -1 : 0) ||
    a.name.length - b.name.length || a.name.localeCompare(b.name, 'de')).slice(0, 12)
}
