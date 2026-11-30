import { handleRequest } from '../server/api.mjs'
import { savedTripEntry, tripUpdate } from '../server/trip-updates.mjs'

const bridge = globalThis.RailBackground

async function checkTrips() {
  const { entries, settings } = JSON.parse(bridge.read())
  const deadline = Date.now() + 200_000
  for (const { version, trip } of entries) {
    if (Date.now() >= deadline || bridge.shouldContinue?.() === false) break
    if (!bridge.isActive(trip.id, version)) continue
    const response = await handleRequest({ action: 'refresh', trip, settings })
    if (!response.data) {
      bridge.checked(trip.id, version)
      continue
    }
    const update = tripUpdate(trip, response.data)
    bridge.write(JSON.stringify({ ...savedTripEntry(update.trip), version, alert: update.alert }))
  }
}

if (bridge) void checkTrips().then(() => bridge.finish(true), () => bridge.finish(false))
