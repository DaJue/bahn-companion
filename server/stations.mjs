import { request } from './http.mjs'

const official = 'https://db.info'
const catalog = [
  ['Berlin Hbf', '8011160', '1071', '柏林', 'Berlin Hauptbahnhof'],
  ['München Hbf', '8000261', '4234', '慕尼黑', 'Munich'],
  ['Frankfurt (Main) Hbf', '8000105', '1866', '法兰克福', 'Frankfurt Hauptbahnhof'],
  ['Hamburg Hbf', '8002549', '2514', '汉堡'],
  ['Köln Hbf', '8000207', '3320', '科隆', 'Cologne'],
  ['Leipzig Hbf', '8010205', '3631', '莱比锡'],
  ['Hannover Hbf', '8000152', '2545', '汉诺威'],
  ['Düsseldorf Hbf', '8000085', '1401', '杜塞尔多夫', 'Dusseldorf'],
  ['Stuttgart Hbf', '8000096', '6071', '斯图加特'],
  ['Nürnberg Hbf', '8000284', '4593', '纽伦堡', 'Nuremberg'],
  ['Dresden Hbf', '8010085', '1343', '德累斯顿'],
  ['Berlin Ostbahnhof', '8010255', '530', '柏林东站'],
  ['Erfurt Hbf', '8010101', '1634', '埃尔福特'],
  ['Halle (Saale) Hbf', '8010159', '2498', '哈勒'],
  ['Dortmund Hbf', '8000080', '1289', '多特蒙德'],
  ['Bremen Hbf', '8000050', '855', '不来梅'],
  ['Mannheim Hbf', '8000244', '3925', '曼海姆'],
]

export const fold = text => String(text ?? '').toLowerCase().normalize('NFKD').replace(/\p{Diacritic}/gu, '')
  .replaceAll('ß', 'ss').replace(/hauptbahnhof/gi, 'hbf').replace(/[^a-z0-9\p{Script=Han}]/gu, '')

const stationRecord = ([name, eva, id]) => ({ name, eva, id })

function slug(text, ascii = true) {
  let label = text.trim().toLowerCase().replaceAll('ß', 'ss')
  if (ascii) label = label.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue')
  return label.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function stationIdentity(text) {
  return fold(text).replace(/tief$/, '')
}

export function stationSeed() {
  return catalog.slice(0, 5).map(stationRecord)
}

export function stationMatches(query) {
  const term = fold(query)
  if (!term) return stationSeed()
  return catalog.filter(([name, eva, id, ...aliases]) => [name, slug(name), eva, id, ...aliases].some(value => fold(value).includes(term)))
    .map(stationRecord)
}

export function knownStation(stop) {
  const identity = stationIdentity(stop.name)
  const result = identity
    ? catalog.find(([name, , , ...aliases]) => [name, slug(name), ...aliases].some(value => stationIdentity(value) === identity))
    : catalog.find(([, eva, id]) => (stop.eva && eva === String(stop.eva)) || (stop.id && id === String(stop.id)))
  return result ? stationRecord(result) : null
}

function stationPage(html, names) {
  const href = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1]
  if (!href) return null
  try {
    const url = new URL(href)
    const path = url.pathname.replace(/^\/en\//, '/').replace(/\/$/, '')
    const page = path.slice(1)
    if (url.origin !== official || page.includes('/') || !names.has(stationIdentity(decodeURIComponent(page)))) return null
    return path
  } catch {
    return null
  }
}

export async function resolveStation(stop) {
  const known = knownStation(stop)
  const name = known?.name ?? String(stop.name ?? '')
  const identities = new Set([stationIdentity(name), stationIdentity(slug(name))])
  const slugs = new Set([slug(name), slug(name, false)])
  for (const path of [...slugs]) if (path.endsWith('-hbf')) slugs.add(path.replace(/-hbf$/, '-hauptbahnhof'))
  const urls = [...slugs].filter(Boolean).map(path => official + '/' + path)
  if (known) urls.push(official + '/id/' + known.id)

  for (const url of urls) {
    try {
      const html = await request(url, { type: 'text', timeout: 4200 })
      const path = stationPage(html, identities)
      if (!path) continue
      const mapPath = path + '/karte'
      const site = official + (html.includes('href="' + mapPath + '"') ? mapPath : path)
      const numbers = new Set([...html.matchAll(/\/downloads\/replacement-service-maps\/(\d+)\.pdf/gi)].map(match => match[1]))
      let number = numbers.size === 1 ? numbers.values().next().value : null
      if (!number && known) {
        const idUrl = official + '/id/' + known.id
        const idPage = url === idUrl ? html : await request(idUrl, { type: 'text', timeout: 3500 }).catch(() => '')
        if (stationPage(idPage, identities) === path) number = known.id
      }
      if (!number) return { site, plan: null }
      const direct = official + '/downloads/station-plans/' + number + '.pdf'
      try {
        const head = await request(direct, { method: 'HEAD', type: 'text', timeout: 3500, metadata: true })
        const contentType = Object.entries(head.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1]
        return { site, plan: contentType?.includes('application/pdf') ? direct : null }
      } catch {
        return { site, plan: null }
      }
    } catch {
      // Try the next official address for the same station.
    }
  }

  return { site: official + '/', plan: null }
}
