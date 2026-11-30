import BackgroundTasks
import Foundation
import JavaScriptCore
import UserNotifications

final class TripBackground {
    static let shared = TripBackground()
    private let identifier = (Bundle.main.bundleIdentifier ?? "app.bahncompanion.mobile") + ".trip-update"
    private let queue = DispatchQueue(label: "app.bahncompanion.ios.trip-update", qos: .utility)

    private init() {}

    func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { [weak self] task in
            guard let self, let refresh = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self.handle(refresh)
        }
    }

    func schedule() {
        Self.permission { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self else { return }
                let scheduler = BGTaskScheduler.shared
                scheduler.cancel(taskRequestWithIdentifier: self.identifier)
                guard allowed, let next = TripStore.shared.nextCheck() else { return }
                let request = BGAppRefreshTaskRequest(identifier: self.identifier)
                request.earliestBeginDate = next
                try? scheduler.submit(request)
            }
        }
    }

    static func permission(_ completion: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            completion([.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus))
        }
    }

    private func handle(_ task: BGAppRefreshTask) {
        schedule()
        let runner = TripRunner()
        let result = TripTaskResult(task)
        task.expirationHandler = {
            runner.cancel()
            result.finish(false)
        }
        queue.async {
            result.finish(runner.run())
        }
    }
}

private final class TripTaskResult {
    private let task: BGAppRefreshTask
    private let lock = NSLock()
    private var finished = false

    init(_ task: BGAppRefreshTask) { self.task = task }

    func finish(_ success: Bool) {
        lock.lock()
        defer { lock.unlock() }
        guard !finished else { return }
        finished = true
        task.setTaskCompleted(success: success)
    }
}

private final class NoTripRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class TripRunner {
    private let store = TripStore.shared
    private let storeLock = NSLock()
    private let delegate = NoTripRedirects()
    private lazy var session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
    private let deadline = Date().addingTimeInterval(23)
    private var cancelled = false
    private var activeRequest: URLSessionDataTask?
    private let protectedHosts: Set<String> = [
        "www.bahn.de", "apis.deutschebahn.com", "bahnhoftafel.de", "developer.bahnhoftafel.de",
        "download.gtfs.de", "realtime.gtfs.de",
    ]

    private func allowed() -> Bool {
        storeLock.lock()
        defer { storeLock.unlock() }
        return !cancelled && Date() < deadline
    }

    func cancel() {
        storeLock.lock()
        defer { storeLock.unlock() }
        cancelled = true
        activeRequest?.cancel()
    }

    func run() -> Bool {
        let pending = store.pending()
        guard let entries = pending["entries"] as? [TripJSON], !entries.isEmpty else { return true }
        guard allowed(), let context = JSContext(),
              let scriptURL = Bundle.main.url(forResource: "trip-check-ios", withExtension: "js", subdirectory: "public"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else { return false }
        defer { session.invalidateAndCancel() }

        var success = false
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.timeZone = TimeZone(identifier: "Europe/Berlin")
        clock.dateFormat = "yyyy-MM-dd HH:mm:ss"

        let read: @convention(block) () -> String = { Self.json(pending) }
        let request: @convention(block) (String, String) -> String = { self.request($0, $1) }
        let isActive: @convention(block) (String, Int) -> Bool = { self.allowed() && self.store.isActive($0, $1) }
        let checked: @convention(block) (String, Int) -> Void = { if self.allowed() { self.store.checked($0, $1) } }
        let write: @convention(block) (String) -> Void = { value in
            if self.allowed(), let update = Self.dictionary(value) { self.store.refresh(update, background: true) }
        }
        let format: @convention(block) (Double) -> String = { clock.string(from: Date(timeIntervalSince1970: $0 / 1_000)) }
        let keepGoing: @convention(block) () -> Bool = { self.allowed() }
        let finish: @convention(block) (Bool) -> Void = { success = $0 }
        context.setObject(read, forKeyedSubscript: "bahnRead" as NSString)
        context.setObject(request, forKeyedSubscript: "bahnRequest" as NSString)
        context.setObject(isActive, forKeyedSubscript: "bahnIsActive" as NSString)
        context.setObject(checked, forKeyedSubscript: "bahnChecked" as NSString)
        context.setObject(write, forKeyedSubscript: "bahnWrite" as NSString)
        context.setObject(format, forKeyedSubscript: "bahnBerlin" as NSString)
        context.setObject(keepGoing, forKeyedSubscript: "bahnContinue" as NSString)
        context.setObject(finish, forKeyedSubscript: "bahnFinish" as NSString)
        context.evaluateScript("""
        globalThis.RailBackground = {
            read: bahnRead, request: bahnRequest, isActive: bahnIsActive, checked: bahnChecked,
            write: bahnWrite, berlin: bahnBerlin, shouldContinue: bahnContinue, finish: bahnFinish
        };
        """)
        context.evaluateScript(script, withSourceURL: scriptURL)
        return success
    }

    private func request(_ source: String, _ serialized: String) -> String {
        guard allowed(), let url = URL(string: source), url.scheme == "https",
              let host = url.host, protectedHosts.contains(host), url.user == nil, url.password == nil,
              url.port == nil || url.port == 443, let options = Self.dictionary(serialized) else { return #"{"status":403}"# }
        let method = options["method"] as? String ?? "GET"
        guard method == "GET" || method == "POST" else { return #"{"status":405}"# }
        let remaining = deadline.timeIntervalSinceNow
        guard remaining > 0.2 else { return #"{"status":408}"# }
        let timeout = min(remaining, max(1, Double(options["timeout"] as? Int ?? 8_500) / 1_000))
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        for (name, value) in options["headers"] as? [String: String] ?? [:] {
            let key = name.lowercased()
            if key == "accept" || key == "content-type"
                || (key == "authorization" && host == "developer.bahnhoftafel.de")
                || (["db-api-key", "db-client-id"].contains(key) && host == "apis.deutschebahn.com") {
                request.setValue(value, forHTTPHeaderField: name)
            }
        }
        if method == "POST", let value = options["body"] {
            guard let body = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed),
                  body.count <= 64_000 else { return #"{"status":413}"# }
            request.httpBody = body
        }

        let completion = TripRequestResult()
        let task = session.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 503
            var result: TripJSON = ["status": status]
            if (200..<300).contains(status), let data {
                if data.count > 24 * 1024 * 1024 { result = ["status": 413] }
                else {
                    result["data"] = options["type"] as? String == "bytes"
                        ? data.base64EncodedString() : String(decoding: data, as: UTF8.self)
                }
            }
            completion.finish(Self.json(result))
        }
        storeLock.lock()
        if cancelled {
            storeLock.unlock()
            task.cancel()
            return #"{"status":499}"#
        }
        activeRequest = task
        task.resume()
        storeLock.unlock()
        defer {
            storeLock.lock()
            activeRequest = nil
            storeLock.unlock()
        }
        guard let result = completion.wait(timeout: timeout) else {
            task.cancel()
            return #"{"status":408}"#
        }
        return result
    }

    private static func dictionary(_ source: String) -> TripJSON? {
        (try? JSONSerialization.jsonObject(with: Data(source.utf8))) as? TripJSON
    }

    private static func json(_ object: TripJSON) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
}

private final class TripRequestResult {
    private let completed = DispatchSemaphore(value: 0)
    private var result = ""

    func finish(_ value: String) {
        result = value
        completed.signal()
    }

    func wait(timeout: TimeInterval) -> String? {
        completed.wait(timeout: .now() + timeout) == .success ? result : nil
    }
}
