import { parseDocument, DomUtils } from 'htmlparser2'
import { request } from './http.mjs'
import { railwayTime } from './time.mjs'
import { event, makeStop, trainName, uniqueNotes } from './rail-model.mjs'

const base = 'https://bahnhoftafel.de'
const runsCache = new Map()
const tags = element => (element?.children ?? []).filter(child => child.type === 'tag')
const normalized = element => DomUtils.textContent(element ?? []).replace(/\s+/g, ' ').trim()
const clockPattern = /^([01]\d|2[0-3]):[0-5]\d$/

function turns(document) {
  const result = { before: [], after: [] }
  for (const caption of DomUtils.getElementsByTagName('figcaption', document.children, true)) {
    const text = normalized(caption)
    const vehicles = [...text.matchAll(/(?:Triebzug|Garnitur)\s+([\w-]+)/gi)].map(match => match[1])
    const unit = vehicles.length === 1 ? vehicles[0] : undefined
    for (const anchor of DomUtils.getElementsByTagName('a', tags(caption), true)) {
      const href = anchor.attribs?.href
      const match = href?.match(/^\/zug\/([A-Z]+_\d+)\/(\d{4}-\d{2}-\d{2})(?:$|[?#])/)
      const train = trainName(normalized(anchor))
      if (!match || train !== trainName(match[1])) continue
      let preceding = ''
      let sibling = anchor.prev
      while (sibling?.type === 'text') {
        preceding = sibling.data + preceding
        sibling = sibling.prev
      }
      const direction = /\bwendet\s+aus\s*$/i.test(preceding) ? 'before'
        : /\bwendet\s+auf\s*$/i.test(preceding) ? 'after' : null
      if (!direction) continue
      if (!result[direction].some(run => run.train === train && run.date === match[2] && run.vehicle === unit)) {
        result[direction].push({ train, date: match[2], vehicle: unit ?? null })
      }
    }
  }
  return result
}

function datedClock(timestamp, clock, maxHours) {
  const start = new Date(timestamp)
  const date = start.toISOString().slice(0, 10)
  let value = railwayTime(date + 'T' + clock)
  const difference = Date.parse(value) - +start
  if (maxHours && Math.abs(difference) > maxHours * 3600_000) {
    start.setUTCDate(start.getUTCDate() + (difference > 0 ? -1 : 1))
    value = railwayTime(start.toISOString().slice(0, 10) + 'T' + clock)
  }
  return value
}

function parsePublicRun(html, train, date, url) {
  const document = parseDocument(html)
  const headings = DomUtils.getElementsByTagName('h1', document.children, true)
  const [year, month, day] = date.split('-')
  const displayDate = day + '.' + month + '.' + year
  if (!headings.some(heading => {
    const title = normalized(heading)
    return title.startsWith(train) && title.includes(displayDate)
  })) return null
  const rows = DomUtils.getElementsByTagName('li', document.children, true)
    .filter(row => row.attribs?.class?.split(/\s+/).includes('halt'))
  const calendarDate = new Date(date + 'T12:00:00Z')
  let previousClock = null
  const notes = []
  const stops = rows.map(row => {
    const [times, , stopCell, , platformCell] = tags(row)
    const [station, ...metadata] = tags(stopCell)
    const name = normalized(station).replace(/\)(Hbf|Bf)$/i, ') $1').replace(/^Halle\(/i, 'Halle (')
    if (!name) return null
    const trackText = normalized(platformCell).replace(/^Gleis\s*/, '')
    const old = DomUtils.getElementsByTagName('s', tags(platformCell), true)[0]
    const oldTrack = old ? normalized(old) : null
    const trackLabel = oldTrack ? trackText.slice(oldTrack.length).trim() : trackText
    const activeTrack = /^[\p{L}\d/-]+(?:\s+[\p{L}\d/-]+)?$/u.test(trackLabel) && trackLabel !== '—' ? trackLabel : null
    const scheduledTrack = oldTrack ?? activeTrack
    const cancelled = /Halt entfällt|Halt fällt aus|Haltausfall/i.test(normalized(row))
    const stopEvents = {}
    for (const part of tags(times)) {
      const text = normalized(part)
      const clocks = tags(part).map(normalized).filter(value => clockPattern.test(value))
      const kind = /^Ankunft/i.test(text) ? 'arrival' : /^Abfahrt/i.test(text) ? 'departure' : null
      if (!kind || !clocks[0]) continue
      if (previousClock && clocks[0] < previousClock && Number(previousClock.slice(0, 2)) - Number(clocks[0].slice(0, 2)) > 12) {
        calendarDate.setUTCDate(calendarDate.getUTCDate() + 1)
      }
      previousClock = clocks[0]
      const scheduled = datedClock(calendarDate, clocks[0])
      const nearDate = new Date(calendarDate)
      nearDate.setUTCHours(Number(clocks[0].slice(0, 2)), Number(clocks[0].slice(3)), 0)
      const forecast = clocks[1] ? datedClock(nearDate, clocks[1], 12) : null
      const off = cancelled || /entfällt|fällt aus/i.test(text)
      stopEvents[kind] = event(scheduled, forecast, forecast || oldTrack ? activeTrack : null, scheduledTrack, off)
    }
    notes.push(...metadata.map(normalized).filter(text => text.length > 12 && text.length < 220 && !/^[-+]?\d+\s*min/i.test(text)))
    return makeStop(name, null, stopEvents.arrival, stopEvents.departure)
  }).filter(stop => stop && (stop.arrival || stop.departure))

  if (stops.length < 2) return null
  return {
    leg: { train, mode: 'train', serviceDay: date, stops, notes: uniqueNotes(notes), provider: 'Bahnhoftafel' },
    rotation: turns(document), url,
  }
}

export function publicRun(train, date) {
  if (!/^(?:ICE|ICE-T|IC|ECE|EC|EN|NJ|FLX|RJ|RJX|TGV) \d{1,6}$/.test(train ?? '') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return Promise.resolve(null)
  const url = base + '/zug/' + train.replace(' ', '_') + '/' + date
  const cached = runsCache.get(url)
  if (cached && Date.now() - cached.queried < 50_000) return cached.data
  const data = request(url, { type: 'text', timeout: 6000 }).then(html => parsePublicRun(html, train, date, url)).catch(() => null)
  if (runsCache.size >= 48) runsCache.delete(runsCache.keys().next().value)
  runsCache.set(url, { queried: Date.now(), data })
  return data
}
