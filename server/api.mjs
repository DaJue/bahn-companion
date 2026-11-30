import { importCalendar } from './calendar.mjs'
import { bahnHosts, dbShare, reconstructDb, liveRun, normalizeRun, normalizeRotation, risSearch } from './db.mjs'
import { queryTimetable, stationsFromTimetable } from './gtfs.mjs'
import { request } from './http.mjs'
import { publicRun } from './public-runs.mjs'
import { trainInsights } from './train-insights.mjs'
import { fold, resolveStation, stationMatches } from './stations.mjs'
import { berlinDay, serviceDate } from './time.mjs'
import { legStart, makeTrip, sectionOf, trainName } from './rail-model.mjs'

const stamp = () => new Date().toISOString()
const cleanText = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const keys = values => ({ dbClient: cleanText(values?.dbClient, 250), dbKey: cleanText(values?.dbKey, 250), boardKey: cleanText(values?.boardKey, 250) })

class RailError extends Error {}

async function availableRuns(train, date, settings) {
  let authError = false
  if (settings.dbKey && settings.dbClient) {
    try {
      const official = await risSearch(train, date, settings)
      if (official.length) return official
    } catch {
      authError = true
    }
  }
  if (settings.boardKey) {
    try {
      const run = normalizeRun(await liveRun(train, date, settings))
      if (run?.train && run.stops.every(stop => stop.name)) return [run]
    } catch {
      authError = true
    }
  }
  const publicData = await publicRun(train, date)
  if (publicData?.leg) return [{ ...publicData.leg, publicUrl: publicData.url }]
  try {
    const service = await queryTimetable(train, date)
    if (service.length || !authError) return service
  } catch {
    // Surface a single actionable error below.
  }
  throw new RailError(authError ? '铁路接口未返回结果，请检查数据源设置或稍后重试。' : '暂时无法读取铁路时刻表，请检查网络后重试。')
}

const sourceLabel = leg => ({ 'DB RIS': 'DB 官方数据', 'Bahnhoftafel': 'Bahnhoftafel', 'GTFS-RT': 'DELFI 实时数据', 'GTFS': 'DELFI 计划时刻' })[leg.provider] ?? '铁路数据'

async function search(train, date, settings) {
  const name = trainName(train)
  if (!name) throw new RailError('请输入有效车次，例如 ICE 1005、RE 1 或 1005。')
  if (!serviceDate(date)) throw new RailError('请选择有效的运行日期。')
  const legs = await availableRuns(name, date, settings)
  return [...new Map(legs.map(leg => makeTrip([leg], sourceLabel(leg), { updated: stamp(), publicUrl: leg.publicUrl }))
    .filter(Boolean).sort((a, b) => Date.parse(legStart(a.legs[0])) - Date.parse(legStart(b.legs[0]))).map(trip => [trip.id, trip])).values()]
}

function safeSource(link) {
  if (!link) return null
  const url = new URL(link)
  return url.protocol === 'https:' && bahnHosts.has(url.hostname) && !url.username && !url.password && !url.port ? url.href : null
}

async function importTrip(input) {
  if (input.calendar) {
    try {
      return importCalendar(input.calendar)
    } catch (error) {
      throw new RailError(error.message)
    }
  }

  try {
    const { url, matches } = await dbShare(input.link)
    const trips = matches.map(({ legs, recon }) => makeTrip(legs, 'DB Navigator', {
      link: safeSource(url), recon, updated: stamp(),
    })).filter(Boolean)
    if (!trips.length) throw new RailError('DB 未返回可导入的行程。请检查分享链接或导入日历文件。')
    return trips
  } catch (error) {
    if (error instanceof RailError) throw error
    if (/^\p{Script=Han}/u.test(error.message)) throw new RailError(error.message)
    throw new RailError('DB 暂时无法读取这个分享链接。可在 DB Navigator 选择「保存到日历」，再导入 .ics 文件。')
  }
}

async function refreshed(trip, settings) {
  if (!trip?.legs?.length || trip.legs.length > 32 || !serviceDate(trip.date)) throw new RailError('行程数据无效。')
  if (typeof trip.recon === 'string' && trip.recon.length > 0 && trip.recon.length < 15_000) {
    try {
      const [first] = await reconstructDb(trip.recon)
      if (first?.legs.length) return { ...trip, legs: first.legs, recon: first.recon ?? trip.recon, updated: stamp() }
    } catch {
      // Individual sections may still be refreshed from a separate timetable source.
    }
  }
  const result = []
  let succeeded = 0
  for (const leg of trip.legs) {
    const name = trainName(leg.train)
    if (!name || leg.mode !== 'train' || !Array.isArray(leg.stops) || leg.stops.length < 2) {
      result.push(leg)
      continue
    }
    let replacement
    const date = leg.serviceDay ?? berlinDay(legStart(leg)) ?? trip.date
    const previousDate = berlinDay(Date.parse(date + 'T12:00:00Z') - 86_400_000)
    for (const day of date === previousDate || !previousDate ? [date] : [date, previousDate]) {
      const alternatives = await availableRuns(name, day, settings).catch(() => [])
      replacement = alternatives.map(candidate => sectionOf(candidate, leg)).find(Boolean)
      if (replacement) break
    }
    if (replacement) succeeded += 1
    result.push(replacement ?? leg)
  }
  if (!succeeded) throw new RailError('暂无可匹配的更新。已保留原行程和上次查询结果。')
  const providers = [...new Set(result.filter(leg => leg.provider).map(sourceLabel))]
  const note = succeeded < trip.legs.filter(leg => leg.mode === 'train').length ? '部分区段暂无更新。' : null
  return { ...trip, source: providers.length === 1 ? providers[0] : trip.source, legs: result, updated: stamp(), note }
}

async function rotation(train, date, settings) {
  if (!trainName(train) || !serviceDate(date)) return { before: [], after: [] }
  if (settings.boardKey) {
    try {
      const rotation = normalizeRotation(await liveRun(trainName(train), date, settings))
      if (rotation.before.length || rotation.after.length) return rotation
    } catch {
      // A publicly published assignment may still be available.
    }
  }
  const published = await publicRun(trainName(train), date)
  if (published) return { ...published.rotation, note: '车辆周转来源 · Bahnhoftafel。' }
  return { before: [], after: [], note: '车辆周转依赖可用的车辆编组记录。可在数据源设置中添加 Bahnhoftafel 密钥。' }
}

async function stations(query) {
  if (!fold(query)) return stationMatches('')
  const matches = stationMatches(query)
  if (matches.length || !/[a-zA-Z\u00c0-\u024f]+/.test(query)) return matches
  try {
    return await stationsFromTimetable(query)
  } catch {
    throw new RailError('暂时无法读取车站列表，请稍后重试。')
  }
}

async function pdf(id) {
  if (!/^\d{1,8}$/.test(id)) throw new RailError('无效的站图编号。')
  try {
    const bytes = await request('https://db.info/downloads/station-plans/' + id + '.pdf', { type: 'bytes', timeout: 15_000 })
    if (bytes.length > 16 * 1024 * 1024 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('Invalid PDF')
    return bytes.toBase64 ? bytes.toBase64() : encodeBytes(bytes)
  } catch {
    throw new RailError('无法加载站图预览。可打开官方 PDF 查看。')
  }
}

function encodeBytes(bytes) {
  let value = ''
  for (let index = 0; index < bytes.length; index += 8192) value += String.fromCharCode(...bytes.subarray(index, index + 8192))
  return btoa(value)
}

export async function handleRequest(input = {}) {
  try {
    const settings = keys(input.settings)
    const params = cleanText(input.query, 100)
    switch (input.action) {
      case 'search': return { data: await search(input.train, input.date, settings) }
      case 'import': return { data: await importTrip(input) }
      case 'refresh': return { data: await refreshed(input.trip, settings) }
      case 'rotation': return { data: await rotation(input.train, input.date, settings) }
      case 'insights': return { data: await trainInsights(input.train, input.date, settings) }
      case 'stations': return { data: await stations(params) }
      case 'map': return { data: await resolveStation({
        name: cleanText(input.station?.name, 130), eva: cleanText(input.station?.eva, 12), id: cleanText(input.station?.id, 9),
      }) }
      case 'pdf': return { data: await pdf(input.id) }
      default: return { error: '未知的铁路查询请求。' }
    }
  } catch (error) {
    return { error: error instanceof RailError ? error.message : '铁路数据暂时不可用。请检查网络后重试。' }
  }
}
