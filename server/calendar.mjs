import { berlinDay, railwayTime } from './time.mjs'
import { event, makeStop, makeTrip, trainName, trainPattern } from './rail-model.mjs'

const unescape = value => String(value ?? '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1')

function splitRoute(raw) {
  return raw.replace(/^(?:Reise|Fahrt|Journey|Trip)\s*:\s*/i, '')
    .split(/\s+(?:nach|to|→|–|->)\s+|\s*[→]\s*/i).map(value => value.trim()).filter(Boolean)
}

function parseCalendarEvent(lines) {
  const props = {}
  for (const row of lines.split(/\r?\n/)) {
    const colon = row.indexOf(':')
    if (colon > 0) props[row.slice(0, colon).split(';')[0]] = unescape(row.slice(colon + 1))
  }
  const start = railwayTime(props.DTSTART)
  const end = railwayTime(props.DTEND)
  if (!start || !end || end <= start) return null
  const description = props.DESCRIPTION ?? ''
  const day = berlinDay(start)
  const schedule = [...description.matchAll(/^(ab|an|dep(?:arture)?|arr(?:ival)?)\s+(\d{1,2}:\d{2})\s+(.+)$/gim)]
  let previousTime = null
  let rollover = 0
  let pending = null
  const legs = []
  for (const [, direction, clock, text] of schedule) {
    const departing = /^(ab|dep)/i.test(direction)
    const time = clock.padStart(5, '0')
    if (previousTime && time < previousTime) rollover += 1
    previousTime = time
    const date = new Date(day + 'T12:00:00Z')
    date.setUTCDate(date.getUTCDate() + rollover)
    const planned = railwayTime(date.toISOString().slice(0, 10) + 'T' + time)
    const name = text.replace(/\s*\(([^()]*)\)\s*$/, (chunk, value) => trainPattern.test(value) ? '' : chunk)
      .split(/\s*(?:[-–]\s*)?(?:Gleis|Platform)\s+/i)[0].replace(/\s+[-–]\s*$/, '').trim()
    const platform = text.match(/(?:Gleis|Platform)\s+([\d\w-]+)/i)?.[1] ?? null
    const service = trainName(text.match(trainPattern)?.[0])
    const timeInfo = event(planned, null, null, platform)
    if (departing) {
      pending = { service, from: makeStop(name, null, null, timeInfo) }
    } else if (pending && pending.from.name && name) {
      legs.push({ train: pending.service ?? service ?? '车次未知', mode: 'train', stops: [pending.from, makeStop(name, null, timeInfo)] })
      pending = null
    }
  }

  if (legs.length) return makeTrip(legs, 'DB 日历')
  const routeLine = description.split('\n').find(line => /^(Reise|Fahrt|Journey|Trip)\s*:/i.test(line))
  const [from, to] = splitRoute(routeLine ?? props.SUMMARY ?? '')
  if (!from || !to) return null
  const train = trainName((props.SUMMARY + '\n' + description).match(trainPattern)?.[0])
  return makeTrip([{
    train: train ?? '车次未知', mode: 'train',
    stops: [makeStop(from, null, null, event(start)), makeStop(to, null, event(end))],
  }], 'DB 日历')
}

export function importCalendar(text) {
  if (typeof text !== 'string' || text.length > 150_000 || !/BEGIN:VCALENDAR/i.test(text)) {
    throw new Error('请选择有效的 DB 行程日历文件（.ics）。')
  }
  const unfolded = text.replace(/\r?\n[ \t]/g, '')
  const trips = [...unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]+?)\r?\nEND:VEVENT/gi)]
    .slice(0, 32).map(match => parseCalendarEvent(match[1])).filter(Boolean)
  if (!trips.length) throw new Error('未识别出行程。请在 DB Navigator 的行程详情中选择「保存到日历」来导出。')
  return [...new Map(trips.map(trip => [trip.id, trip])).values()]
}
