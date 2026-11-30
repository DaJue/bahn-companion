import { request } from './http.mjs'
import { berlinDay, railwayTime } from './time.mjs'
import { event, legStart, makeStop, trainName, trainPattern, uniqueNotes } from './rail-model.mjs'

const db = 'https://www.bahn.de/web/api/angebote'
const dbHeaders = { Accept: 'application/json', 'Content-Type': 'application/json' }
const travelers = [{ typ: 'ERWACHSENER', ermaessigungen: [{ art: 'KEINE_ERMAESSIGUNG', klasse: 'KLASSENLOS' }], anzahl: 1, alter: [] }]
const booking = { klasse: 'KLASSE_2', reisende: travelers, deutschlandTicketVorhanden: false }

export const bahnHosts = new Set(['www.bahn.de', 'bahn.de', 'int.bahn.de'])

function parseShareUrl(text) {
  for (const match of text.matchAll(/https:\/\/[^\s<>"\u3000]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[.,)\]。，；]+$/, ''))
      if (bahnHosts.has(url.hostname) && !url.username && !url.password && !url.port) return url
    } catch {
      // A share may contain other plain text and URLs.
    }
  }
  return null
}

function legFromDb(segment) {
  const stops = (segment.halte ?? []).map(stop => {
    const arrival = event(stop.ankunftsZeitpunkt, stop.ezAnkunftsZeitpunkt, stop.ezGleis, stop.gleis, Boolean(stop.ausfall || stop.haltAusfall))
    const departure = event(stop.abfahrtsZeitpunkt, stop.ezAbfahrtsZeitpunkt, stop.ezGleis, stop.gleis, Boolean(stop.ausfall || stop.haltAusfall))
    return makeStop(stop.name ?? stop.halt?.name, stop.extId ?? stop.evaNr ?? stop.halt?.evaNr, arrival, departure)
  }).filter(stop => stop.name)
  const transport = segment.verkehrsmittel ?? {}
  const label = transport.langText ?? transport.kurzText ?? [transport.kategorie, transport.zugNummer].filter(Boolean).join(' ')
  const pedestrian = !label || segment.abschnittsTyp === 'FUSSWEG' || /^fußweg|^walk/i.test(label)
  return {
    train: pedestrian ? '步行换乘' : trainName(label.match(trainPattern)?.[0] ?? label) ?? label,
    mode: pedestrian ? 'walk' : 'train',
    stops,
    notes: uniqueNotes([...(segment.himMeldungen ?? []), ...(segment.kommunikationsmeldungen ?? [])]
      .map(note => note.text ?? note.langText ?? note.kurzText)),
    provider: 'DB Navigator',
  }
}

function connections(result) {
  const list = result.verbindungen ?? result.hinreise?.verbindungen ?? (result.verbindung ? [result.verbindung] : [])
  return Array.isArray(list) ? list.map(item => {
    const legs = (item.verbindungsAbschnitte ?? []).map(legFromDb).filter(leg => leg.stops.length > 1)
    return { legs, recon: item.ctxRecon ?? item.recon }
  }).filter(item => item.legs.some(leg => leg.mode === 'train')) : []
}

export async function reconstructDb(recon) {
  const result = await request(db + '/recon', { method: 'POST', headers: dbHeaders, body: { ...booking, ctxRecon: recon } })
  return connections(result)
}

export async function dbShare(text) {
  if (typeof text !== 'string' || text.length > 6000) throw new Error('请粘贴 DB Navigator 的分享链接。')
  const url = parseShareUrl(text)
  if (!url) throw new Error('未找到有效的 bahn.de 行程分享链接。')
  const params = new URLSearchParams(url.search)
  for (const [key, value] of new URLSearchParams(url.hash.slice(1))) if (!params.has(key)) params.set(key, value)
  const vbid = params.get('vbid')
  if (vbid) {
    if (!/^[\w-]{6,128}$/.test(vbid)) throw new Error('分享链接格式无效。')
    const resolve = await request(db + '/verbindung/' + encodeURIComponent(vbid), { headers: dbHeaders })
    if (!resolve.hinfahrtRecon) throw new Error('DB 没有返回这条分享链接的行程。')
    const legs = await reconstructDb(resolve.hinfahrtRecon)
    return { url: url.href, matches: legs.map(item => ({ ...item, recon: item.recon ?? resolve.hinfahrtRecon })) }
  }

  const from = params.get('soid')
  const to = params.get('zoid')
  const time = params.get('hd')
  const scheduled = railwayTime(time)
  if (!from || !to || !scheduled || from.length > 450 || to.length > 450) {
    throw new Error('这条 DB 链接没有可读取的行程信息，请从行程详情重新分享。')
  }
  const result = await request(db + '/fahrplan', { method: 'POST', headers: dbHeaders, body: {
    ...booking, abfahrtsHalt: from, ankunftsHalt: to, anfrageZeitpunkt: time,
    anfrageZeitpunktTyp: params.get('hza') === 'A' ? 'ANKUNFT' : 'ABFAHRT',
    schnelleVerbindungen: true, produktgattungen: ['ICE', 'EC_IC', 'IR', 'REGIONAL', 'SBAHN', 'BUS', 'SCHIFF', 'UBAHN', 'TRAM', 'ANRUFPFLICHTIG'],
  } })
  return {
    url: url.href, exact: false,
    matches: connections(result).filter(item => berlinDay(legStart(item.legs[0])) === berlinDay(scheduled)).slice(0, 6),
  }
}

function apiHeaders(settings) {
  return { 'DB-Client-Id': settings.dbClient, 'DB-Api-Key': settings.dbKey, Accept: 'application/json' }
}

function risEvent(raw) {
  if (!raw) return null
  const schedule = raw.timeSchedule ?? raw.time?.schedule ?? raw.time?.scheduled ?? raw.scheduledTime
  const realtime = typeof raw.time === 'string' ? raw.time : raw.time?.actual ?? raw.time?.forecast ?? raw.time?.predicted ?? raw.actualTime ?? raw.forecastTime
  const platform = typeof raw.platform === 'string' ? raw.platform : raw.platform?.actual ?? raw.platform?.forecast
  return event(schedule, realtime, platform?.name ?? platform?.label ?? platform?.designation ?? platform,
    raw.platformSchedule ?? raw.platform?.schedule?.name ?? raw.platform?.schedule?.label ?? raw.platform?.schedule?.designation ??
      (typeof raw.platform?.schedule === 'string' ? raw.platform.schedule : raw.scheduledPlatform),
    Boolean(raw.canceled ?? raw.cancelled))
}

function normalizeRis(id, raw, selectedDay, train) {
  const segments = raw.segments ?? raw.journeySegments ?? []
  if (!Array.isArray(segments)) return null
  const stops = []
  for (const item of raw.events ?? []) {
    const kind = item.type === 'ARRIVAL' ? 'arrival' : item.type === 'DEPARTURE' ? 'departure' : null
    if (!kind || !item.stopPlace?.name) continue
    const timing = risEvent(item)
    const last = stops.at(-1)
    const stop = makeStop(item.stopPlace.name, item.stopPlace.evaNumber)
    if (kind === 'departure' && last?.arrival && !last.departure && last.name === stop.name && last.eva === stop.eva) {
      last.departure = timing
    } else {
      stop[kind] = timing
      stops.push(stop)
    }
  }
  for (const segment of stops.length ? [] : segments) {
    const arrival = segment.arrival
    const departure = segment.departure
    if (!arrival && !departure) continue
    const place = departure?.stopPlace ?? arrival?.stopPlace ?? segment.stopPlace
    const name = place?.name
    if (!name) continue
    stops.push(makeStop(name, place.evaNumber, risEvent(arrival), risEvent(departure)))
  }
  if (stops.length < 2) return null
  const descriptor = raw.transport ?? raw.events?.find(item => item.transport)?.transport ?? segments.find(segment => segment.departure?.transport)?.departure?.transport
  const label = descriptor?.journeyDescription ?? [descriptor?.category, descriptor?.journeyNumber].filter(Boolean).join(' ')
  return { risId: id, train: trainName(label) ?? train, mode: 'train', serviceDay: selectedDay, stops, provider: 'DB RIS' }
}

export async function risSearch(train, date, settings) {
  if (!settings.dbClient || !settings.dbKey) return []
  const root = 'https://apis.deutschebahn.com/db/apis/ris-journeys/v2/'
  const parts = train.split(' ')
  const params = { journeyNumber: parts.at(-1), date,
    transportTypes: 'HIGH_SPEED_TRAIN,INTERCITY_TRAIN,INTER_REGIONAL_TRAIN,REGIONAL_TRAIN,CITY_TRAIN' }
  if (parts.length === 2) params.category = parts[0]
  const query = Object.entries(params).map(([key, value]) => key + '=' + encodeURIComponent(value)).join('&')
  const response = await request(root + 'find?' + query, { headers: apiHeaders(settings) })
  const list = response.journeys ?? response.matches ?? response.journeyMatches ?? response
  if (!Array.isArray(list)) return []
  return (await Promise.all(list.slice(0, 10).map(async match => {
    const id = match.journeyID ?? match.journeyId ?? match.id
    if (!id) return null
    const raw = await request(root + encodeURIComponent(id), { headers: apiHeaders(settings) })
    return normalizeRis(id, raw, date, train)
  }))).filter(Boolean)
}

function boardRuns(train, boardKey, suffix) {
  const path = encodeURIComponent(train.replaceAll(' ', '_')) + '/runs' + suffix
  return request('https://developer.bahnhoftafel.de/v1/trains/' + path, {
    headers: { Authorization: 'Bearer ' + boardKey },
  })
}

export async function liveRun(train, date, settings) {
  if (!settings.boardKey) return null
  try {
    return await boardRuns(train, settings.boardKey, '/' + encodeURIComponent(date))
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
}

export function archivedRuns(train, from, through, settings) {
  const range = '?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(through) + '&limit=30'
  return boardRuns(train, settings.boardKey, range)
}

export function normalizeRun(raw) {
  if (!Array.isArray(raw?.stops) || raw.stops.length < 2) return null
  const stops = raw.stops.map(stop => {
    function timing(part) {
      return part ? event(part.scheduled, part.actual, stop.platform?.actual, stop.platform?.scheduled,
        Boolean(part.cancelled || stop.cancelled), part.delay) : null
    }
    return makeStop(stop.station?.name, stop.station?.id, timing(stop.arrival), timing(stop.departure))
  })
  return {
    train: raw.train?.name, mode: 'train', serviceDay: raw.date, stops,
    notes: uniqueNotes(raw.stops.flatMap(stop => (stop.reasons ?? []).map(reason => reason.text))),
    provider: 'Bahnhoftafel',
  }
}

export function normalizeRotation(raw) {
  function runs(list) {
    return (Array.isArray(list) ? list : []).filter(run => run.train?.name).map(run => ({
      train: run.train.name, date: run.date,
      vehicle: run.trainset == null ? null : typeof run.trainset === 'object'
        ? run.trainset.name ?? run.trainset.number ?? null : String(run.trainset),
    }))
  }
  return { before: runs(raw?.turnaround?.from), after: runs(raw?.turnaround?.to) }
}
