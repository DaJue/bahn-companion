import { archivedRuns, liveRun } from './db.mjs'
import ice4 from './ice4-commissioned.json' with { type: 'json' }
import { trainName } from './rail-model.mjs'
import { berlinDay, serviceDate } from './time.mjs'

const longDistance = /^(?:ICE|ICE-T|IC|EC|ECE|EN|NJ|FLX|RJ|RJX|TGV) \d{1,6}$/
const fleetTypes = 'https://www.bahn.de/service/ueber-uns/zugtypen/'
const locomotives = new Set(['101', '105', '120', '145', '146', '147', '182', '185', '186', '189', '193', '218', '245', '248'])
const regularService = {
  '401': [1991, fleetTypes + 'ice-1'],
  '403': [2000, fleetTypes + 'ice-3'],
  '406': [2000, fleetTypes + 'ice-3'],
  '407': [2013, fleetTypes + 'ice-3'],
  '408': [2022, fleetTypes + 'ice-3neo'],
  'ICE-L': [2025, fleetTypes + 'ICE-L'],
}
const dateOffset = (day, offset) => new Date(Date.parse(day + 'T12:00:00Z') + offset * 86_400_000).toISOString().slice(0, 10)
const label = value => typeof value === 'string' || Number.isFinite(value) ? String(value).trim().slice(0, 150) || null : null

function vehicleLink(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        ['bahnhoftafel.de', 'www.bahn.de', 'int.bahn.de'].includes(url.hostname)) return url.href
  } catch {
    // An incomplete link does not affect the rest of the formation.
  }
  return null
}

function vehicleAge(series, trainset, count, day) {
  if (series === '412') {
    const since = /^\d{4}$/.test(trainset ?? '') ? ice4.units[trainset] : null
    if (since && day >= since) {
      const years = Number(day.slice(0, 4)) - Number(since.slice(0, 4)) - Number(day.slice(5) < since.slice(5))
      return { since, years, source: ice4.source, license: ice4.license }
    }
    const year = { 7: 2020, 12: 2017, 13: 2021 }[count] ?? 2017
    return { year, source: fleetTypes + 'ice-4' }
  }
  const entry = regularService[series]
  return entry ? { year: entry[0], source: entry[1] } : null
}

function formationFor(run, train, day) {
  if (!Array.isArray(run?.formation) || run.date !== day || trainName(run.train?.name) !== train) return null
  const parts = run.formation.slice(0, 16).flatMap(part => {
    const trainset = label(part?.trainset)
    const series = label(part?.series)
    const model = label(part?.series_name)
    if (!trainset && !series && !model) return []
    const family = series?.toUpperCase().split('.')[0] ?? ''
    const vehicles = Number.isInteger(part.vehicles) && part.vehicles > 0 ? part.vehicles : null
    const locomotive = locomotives.has(family) || /\b(?:lokomotive|locomotive)\b/i.test(model ?? '')
    return [{
      trainset, series, model, vehicles, locomotive,
      age: locomotive ? null : vehicleAge(family, trainset, vehicles, day),
      diagram: vehicleLink(part.diagram_url),
      info: vehicleLink(part.info_url),
    }]
  })
  return parts.length ? { operator: label(run.operator), parts } : null
}

function historyFor(archive, train, from, through, now) {
  if (!Array.isArray(archive?.runs)) return null
  const byDate = new Map()
  for (const run of archive.runs) {
    const date = run?.date
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || date < from || date > through || byDate.has(date)) continue
    if (trainName((run.train ?? archive.train)?.name) !== train || Date.parse(run.arrival) > now) continue
    const cancelled = run.cancelled === 'full' ? 'full' : run.cancelled === 'partial' ? 'partial' : null
    const delay = cancelled === 'full' || run.realtime === false || !Number.isFinite(run.arrival_delay) ? null : run.arrival_delay
    byDate.set(date, { date, delay, cancelled, destination: label(run.destination?.name) })
  }
  return Array.from({ length: 30 }, (_, index) => {
    const date = dateOffset(from, index)
    return byDate.get(date) ?? { date, missing: true }
  })
}

function failure(result) {
  if (result.status !== 'rejected') return null
  const status = result.reason?.status
  if (status === 404) return null
  const messages = {
    401: 'Bahnhoftafel 密钥无效，或需要额外的请求签名。',
    403: 'Bahnhoftafel 密钥没有访问此接口的权限。',
    429: '查询过于频繁，请稍后重试。',
  }
  return Object.hasOwn(messages, status) ? messages[status] : '暂时无法读取 Bahnhoftafel 数据，请稍后重试。'
}

export async function trainInsights(number, day, settings) {
  const train = trainName(number)
  if (!longDistance.test(train ?? '') || !serviceDate(day)) return { status: 'unsupported' }
  if (!settings.boardKey) return { status: 'key-required' }

  const now = Date.now()
  const today = berlinDay(now)
  const from = dateOffset(today, -30)
  const through = dateOffset(today, -1)
  const [vehicle, history] = await Promise.allSettled([
    liveRun(train, day, settings),
    archivedRuns(train, from, through, settings),
  ])
  return {
    status: 'loaded',
    vehicle: formationFor(vehicle.value, train, day),
    vehicleError: failure(vehicle),
    days: historyFor(history.value, train, from, through, now),
    historyError: failure(history),
  }
}
