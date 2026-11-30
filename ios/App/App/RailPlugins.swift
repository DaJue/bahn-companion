import Capacitor
import UIKit
import UserNotifications

final class RailViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SavedTripsPlugin())
        bridge?.registerPluginInstance(SharedJourneyPlugin())
    }
}

enum TripInbox {
    static let open = Notification.Name("BahnOpenSavedTrip")
    static let imported = Notification.Name("BahnImportCalendar")
    private static var pendingTrip: String?
    private static var pendingCalendar: String?

    static func present(_ id: String) {
        pendingTrip = id
        NotificationCenter.default.post(name: open, object: nil)
    }

    static func accept(_ url: URL) -> Bool {
        guard url.isFileURL, url.pathExtension.lowercased() == "ics" else { return false }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let reader = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? reader.close() }
        guard let bytes = try? reader.read(upToCount: 150_001), bytes.count <= 150_000,
              let text = String(data: bytes, encoding: .utf8) else { return false }
        pendingCalendar = text
        NotificationCenter.default.post(name: imported, object: nil)
        return true
    }

    static func takeTrip() -> String? {
        defer { pendingTrip = nil }
        return pendingTrip
    }

    static func takeCalendar() -> String? {
        defer { pendingCalendar = nil }
        return pendingCalendar
    }
}

@objc(SharedJourneyPlugin)
final class SharedJourneyPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "SharedJourneyPlugin"
    let jsName = "SharedJourney"
    let pluginMethods: [CAPPluginMethod] = []
    private var observer: NSObjectProtocol?

    override func load() {
        observer = NotificationCenter.default.addObserver(forName: TripInbox.imported, object: nil, queue: .main) { [weak self] _ in
            self?.deliver()
        }
        DispatchQueue.main.async { [weak self] in self?.deliver() }
    }

    private func deliver() {
        if let calendar = TripInbox.takeCalendar() {
            notifyListeners("received", data: ["calendar": calendar], retainUntilConsumed: true)
        }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }
}

@objc(SavedTripsPlugin)
final class SavedTripsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "SavedTripsPlugin"
    let jsName = "SavedTrips"
    let pluginMethods: [CAPPluginMethod] = ["initialize", "snapshot", "put", "remove", "refresh", "notifications"].compactMap {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private let store = TripStore.shared
    private var observers = [NSObjectProtocol]()

    override func load() {
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: TripStore.changed, object: nil, queue: .main) { [weak self] _ in
                TripBackground.permission { [weak self] allowed in
                    guard let self else { return }
                    let snapshot = self.store.snapshot(allowed: allowed)
                    DispatchQueue.main.async { self.notifyListeners("changed", data: snapshot) }
                }
            },
            center.addObserver(forName: TripInbox.open, object: nil, queue: .main) { [weak self] _ in self?.openTrip() },
        ]
        DispatchQueue.main.async { [weak self] in self?.openTrip() }
    }

    private func openTrip() {
        if let id = TripInbox.takeTrip() { notifyListeners("openTrip", data: ["id": id], retainUntilConsumed: true) }
    }

    private func respond(_ call: CAPPluginCall) {
        TripBackground.shared.schedule()
        TripBackground.permission { [store] allowed in call.resolve(store.snapshot(allowed: allowed)) }
    }

    @objc func initialize(_ call: CAPPluginCall) {
        let legacy = call.options["legacy"] as? [TripJSON] ?? []
        let sources = call.options["settings"] as? [String: String] ?? [:]
        store.initialize(legacy: legacy, settings: sources)
        respond(call)
    }

    @objc func snapshot(_ call: CAPPluginCall) {
        respond(call)
    }

    @objc func put(_ call: CAPPluginCall) {
        store.put(call.options["entries"] as? [TripJSON] ?? [])
        respond(call)
    }

    @objc func remove(_ call: CAPPluginCall) {
        if call.getBool("all") == true {
            store.remove(id: nil)
        } else if let id = call.getString("id"), !id.isEmpty {
            store.remove(id: id)
        } else {
            call.reject("未选择要删除的行程。")
            return
        }
        respond(call)
    }

    @objc func refresh(_ call: CAPPluginCall) {
        store.refresh(call.options as? TripJSON ?? [:], background: false)
        respond(call)
    }

    @objc func notifications(_ call: CAPPluginCall) {
        let enable = call.getBool("enabled") == true
        store.enable(enable)
        guard enable else { respond(call); return }
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .notDetermined:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in self.respond(call) }
            case .denied:
                DispatchQueue.main.async {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                    self.respond(call)
                }
            default:
                self.respond(call)
            }
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }
}
