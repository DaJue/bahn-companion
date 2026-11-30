import { Capacitor, registerPlugin } from '@capacitor/core'
import { useEffect, useState } from 'react'
import { clearLegacyTrips, getSources, loadTrips, persistTrips } from './model.js'
import { savedTripEntry } from '../server/trip-updates.mjs'

const platform = Capacitor.getPlatform()
const native = platform === 'ios' || platform === 'android'
const plugin = registerPlugin('SavedTrips')
const initialTrips = loadTrips()
let browserStore = {
  revision: 0, trips: initialTrips,
  versions: Object.fromEntries(initialTrips.map(trip => [trip.id, 0])),
  enabled: false, allowed: false,
}

function browserMutation(action, input) {
  const previous = browserStore
  const revision = previous.revision + 1
  const versions = { ...previous.versions }
  let trips
  switch (action) {
    case 'put': {
      const incoming = [...new Map(input.entries.map(({ trip }) => [trip.id, trip])).values()]
      const ids = new Set(incoming.map(trip => trip.id))
      trips = [...incoming, ...previous.trips.filter(trip => !trip.demo && !ids.has(trip.id))]
      for (const trip of incoming) versions[trip.id] = revision
      break
    }
    case 'remove':
      trips = input.all ? [] : previous.trips.filter(trip => trip.id !== input.id)
      break
    case 'refresh':
      if (versions[input.trip.id] !== input.version || !previous.trips.some(trip => trip.id === input.trip.id)) return previous
      trips = previous.trips.map(trip => trip.id === input.trip.id ? input.trip : trip)
      versions[input.trip.id] = revision
      break
    default:
      return previous
  }
  const currentVersions = Object.fromEntries(trips.map(trip => [trip.id, versions[trip.id]]))
  if (!persistTrips(trips)) throw new Error('无法保存本机行程。')
  browserStore = { ...previous, revision, trips, versions: currentVersions }
  return browserStore
}

export function useSavedTrips(onOpen) {
  const [catalog, setCatalog] = useState(() => native ? { ...browserStore, trips: [], versions: {} } : browserStore)
  const [ready, setReady] = useState(!native)
  const [error, setError] = useState('')

  function apply(next) {
    setCatalog(current => next.revision >= current.revision ? next : current)
    return next
  }

  async function reload() {
    if (native) return apply(await plugin.snapshot())
    return browserStore
  }

  async function syncSources() {
    if (!native) return browserStore
    const settings = getSources()
    const legacy = loadTrips().map(savedTripEntry)
    const next = await plugin.initialize({ legacy, settings })
    clearLegacyTrips()
    return apply(next)
  }

  useEffect(() => {
    if (!native) return
    let active = true
    const subscriptions = [
      plugin.addListener('changed', next => { if (active) apply(next) }),
      plugin.addListener('openTrip', ({ id }) => {
        if (!active) return
        onOpen(id)
        void reload().catch(error => { if (active) setError(error.message) })
      }),
    ]
    for (const subscription of subscriptions) {
      void subscription.catch(error => { if (active) setError(error.message) })
    }
    async function prepare() {
      try {
        await syncSources()
        if (active) {
          setError('')
          setReady(true)
        }
      } catch (failure) {
        if (active) setError(failure.message)
      }
    }
    void prepare()
    const foreground = () => { if (document.visibilityState === 'visible') void prepare() }
    document.addEventListener('visibilitychange', foreground)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', foreground)
      for (const subscription of subscriptions) void subscription.then(listener => listener.remove()).catch(() => {})
    }
  }, [])

  async function mutate(action, input) {
    if (!ready) throw new Error('正在读取本机行程，请稍候。')
    return apply(native ? await plugin[action](input) : browserMutation(action, input))
  }

  return {
    ...catalog, native, platform, ready, error, syncSources,
    save: trips => mutate('put', { entries: trips.map(savedTripEntry) }),
    remove: id => mutate('remove', { id }),
    removeAll: () => mutate('remove', { all: true }),
    update: (trip, version, alert) => mutate('refresh', { ...savedTripEntry(trip), version, alert }),
    setNotifications: enabled => mutate('notifications', { enabled }),
  }
}
