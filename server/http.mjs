import { Capacitor, CapacitorHttp } from '@capacitor/core'


function decodeBytes(value) {
  if (typeof atob === 'function') return Uint8Array.from(atob(value), char => char.charCodeAt(0))
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const map = new Uint8Array(128)
  for (let index = 0; index < alphabet.length; index++) map[alphabet.charCodeAt(index)] = index
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const data = new Uint8Array((value.length / 4) * 3 - padding)
  for (let index = 0, offset = 0; index < value.length; index += 4, offset += 3) {
    const a = map[value.charCodeAt(index)]
    const b = map[value.charCodeAt(index + 1)]
    const c = map[value.charCodeAt(index + 2)]
    const d = map[value.charCodeAt(index + 3)]
    data[offset] = (a << 2) | (b >> 4)
    if (offset + 1 < data.length) data[offset + 1] = (b << 4) | (c >> 2)
    if (offset + 2 < data.length) data[offset + 2] = (c << 6) | d
  }
  return data
}

export async function request(url, { method = 'GET', headers = {}, body, type = 'json', timeout = 8500, metadata = false } = {}) {
  const urlString = String(url)
  if (!urlString.startsWith('https://')) throw new Error('Invalid data URL')
  if (globalThis.RailBackground) {
    const options = JSON.stringify({ method, headers, body, type, timeout })
    const response = JSON.parse(globalThis.RailBackground.request(urlString, options))
    if (response.status < 200 || response.status >= 300) {
      throw Object.assign(new Error('HTTP ' + response.status), { status: response.status })
    }
    if (type === 'bytes') return decodeBytes(response.data)
    if (type === 'json') return JSON.parse(response.data)
    return response.data
  }
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      url: urlString, method, headers, data: body, connectTimeout: timeout, readTimeout: timeout,
      responseType: type === 'bytes' ? 'arraybuffer' : type,
    })
    if (response.status >= 400) throw Object.assign(new Error('HTTP ' + response.status), { status: response.status })
    if (metadata) return response
    if (type === 'bytes') return decodeBytes(response.data)
    if (type === 'text' && typeof response.data !== 'string') return JSON.stringify(response.data)
    return response.data
  }

  const response = await fetch(urlString, {
    method, headers, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), { status: response.status })
  if (metadata) return { headers: Object.fromEntries(response.headers), status: response.status, url: response.url }
  if (type === 'bytes') return new Uint8Array(await response.arrayBuffer())
  if (type === 'text') return response.text()
  return response.json()
}
