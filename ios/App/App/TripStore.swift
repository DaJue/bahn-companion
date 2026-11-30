import Foundation
import UserNotifications

typealias TripJSON = [String: Any]

private struct SavedTrip {
    let trip: TripJSON
    let version: Int
    let from: Double
    let until: Double
    var checked: Double

    init?(_ input: TripJSON, version: Int? = nil) {
        guard let trip = input["trip"] as? TripJSON,
              let id = trip["id"] as? String, !id.isEmpty,
              let legs = trip["legs"] as? [TripJSON], !legs.isEmpty else { return nil }
        self.trip = trip
        self.version = version ?? input["version"] as? Int ?? 0
        from = input["from"] as? Double ?? 0
        until = input["until"] as? Double ?? 0
        checked = input["checked"] as? Double ?? 0
    }

    var id: String { trip["id"] as? String ?? "" }
    var isExample: Bool { trip["demo"] as? Bool ?? false }
    var json: TripJSON { ["trip": trip, "version": version, "from": from, "until": until, "checked": checked] }
}

final class TripStore {
    static let shared = TripStore()
    static let changed = Notification.Name("BahnSavedTripsChanged")

    private let defaults = UserDefaults.standard
    private let center = UNUserNotificationCenter.current()
    private let lock = NSLock()
    private let storageKey = "bahn.ios.savedTrips.v1"
    private var entries = [SavedTrip]()
    private var settings = [String: String]()
    private var revision = 0
    private var initialized = false
    private var enabled = false

    private init() {
        if let data = defaults.data(forKey: storageKey),
           let state = (try? JSONSerialization.jsonObject(with: data)) as? TripJSON {
            entries = (state["entries"] as? [TripJSON] ?? []).compactMap { SavedTrip($0) }
            settings = state["settings"] as? [String: String] ?? [:]
            revision = state["revision"] as? Int ?? 0
            initialized = state["initialized"] as? Bool ?? false
            enabled = state["enabled"] as? Bool ?? false
        }
    }

    private var now: Double { Date().timeIntervalSince1970 * 1_000 }

    private func access<T>(_ block: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try block()
    }

    private func save(notify: Bool = true) {
        let state: TripJSON = [
            "entries": entries.map(\.json), "settings": settings, "revision": revision,
            "initialized": initialized, "enabled": enabled,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: state) else { return }
        defaults.set(data, forKey: storageKey)
        if notify {
            DispatchQueue.main.async { NotificationCenter.default.post(name: Self.changed, object: nil) }
        }
    }

    func snapshot(allowed: Bool) -> TripJSON {
        access {
            ["revision": revision, "trips": entries.map(\.trip),
             "versions": Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0.version) }),
             "enabled": enabled, "allowed": allowed]
        }
    }

    func initialize(legacy: [TripJSON], settings: [String: String]) {
        access {
            var changed = false
            if !initialized {
                revision += 1
                entries = unique(legacy, version: revision)
                initialized = true
                changed = true
            }
            if self.settings != settings {
                revision += 1
                self.settings = settings
                changed = true
            }
            if changed { save() }
        }
    }

    private func unique(_ incoming: [TripJSON], version: Int) -> [SavedTrip] {
        var seen = Set<String>()
        return incoming.compactMap { entry in
            guard let trip = SavedTrip(entry, version: version), seen.insert(trip.id).inserted else { return nil }
            return trip
        }
    }

    func put(_ incoming: [TripJSON]) {
        access {
            let version = revision + 1
            let fresh = unique(incoming, version: version)
            guard !fresh.isEmpty else { return }
            let ids = Set(fresh.map(\.id))
            entries = fresh + entries.filter { !$0.isExample && !ids.contains($0.id) }
            revision = version
            save()
        }
    }

    func remove(id: String?) {
        access {
            let removed = entries.filter { id == nil || $0.id == id }.map(\.id)
            guard !removed.isEmpty else { return }
            let identifiers = Set(removed)
            entries.removeAll { identifiers.contains($0.id) }
            revision += 1
            save()
            center.removePendingNotificationRequests(withIdentifiers: removed)
            center.removeDeliveredNotifications(withIdentifiers: removed)
        }
    }

    func enable(_ value: Bool) {
        access {
            guard enabled != value else { return }
            enabled = value
            revision += 1
            save()
            if !enabled {
                let ids = entries.map(\.id)
                center.removePendingNotificationRequests(withIdentifiers: ids)
                center.removeDeliveredNotifications(withIdentifiers: ids)
            }
        }
    }

    func nextCheck() -> Date? {
        access {
            guard enabled else { return nil }
            let current = now
            let start = entries.filter { !$0.isExample && $0.until >= current }
                .map(\.from).filter { $0 > 0 }.min()
            guard let start else { return nil }
            return Date(timeIntervalSince1970: max(start / 1_000, current / 1_000 + 15 * 60))
        }
    }

    func pending() -> TripJSON {
        access {
            let current = now
            let ready = enabled ? entries.filter { !$0.isExample && $0.from <= current && current <= $0.until } : []
            let sorted = ready.sorted { ($0.checked, $0.from) < ($1.checked, $1.from) }
            return ["entries": sorted.map(\.json), "settings": settings]
        }
    }

    func isActive(_ id: String, _ version: Int) -> Bool {
        access { enabled && entries.contains { $0.id == id && $0.version == version } }
    }

    func checked(_ id: String, _ version: Int) {
        access {
            guard let index = entries.firstIndex(where: { $0.id == id && $0.version == version }) else { return }
            entries[index].checked = now
            save(notify: false)
        }
    }

    func refresh(_ update: TripJSON, background: Bool) {
        access {
            guard !background || enabled,
                  var item = SavedTrip(update, version: revision + 1),
                  let version = update["version"] as? Int,
                  let index = entries.firstIndex(where: { $0.id == item.id && $0.version == version }) else { return }
            item.checked = now
            entries[index] = item
            revision += 1
            save()
            guard enabled, item.until >= now, let alert = update["alert"] as? TripJSON,
                  let route = alert["title"] as? String, let body = alert["body"] as? String, !body.isEmpty else { return }

            let content = UNMutableNotificationContent()
            content.title = "行程更新 · " + route
            content.body = body
            content.sound = .default
            content.userInfo = ["tripId": item.id]
            center.add(UNNotificationRequest(identifier: item.id, content: content, trigger: nil))
        }
    }
}
