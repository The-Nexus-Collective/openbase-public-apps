import Foundation

/// Carries the engine's file transfers in the system's background session: they go on while the
/// app is suspended or closed, and after the share extension has finished. The app and the
/// extension each have a session of their own (one session belongs to one process at a time);
/// whichever process hears an answer reports it to its engine, or keeps it in the App Group for
/// the next engine that starts.
final class Uploads: NSObject, Uploader, URLSessionDataDelegate, @unchecked Sendable {
    static let shared = Uploads()

    private static let doneKey = "uploads.done"
    private static let startedKey = "uploads.started"
    /// A transfer another process started and nobody heard of for this long counts as lost.
    private static let patience: TimeInterval = 30 * 60

    private let lock = NSLock()
    private var engine: Engine?
    private var sessions: [String: URLSession] = [:]
    private var bodies: [String: Data] = [:]
    private var finishing: [String: () -> Void] = [:]

    var ownIdentifier: String { (Bundle.main.bundleIdentifier ?? Host.appBundle) + ".uploads" }

    /// From now on answers go to `engine`; answers kept while no engine listened go there first.
    func attach(_ engine: Engine) {
        lock.lock()
        self.engine = engine
        lock.unlock()
        _ = session(ownIdentifier)
        engine.delegateUploads(uploader: self)
        for (id, answer) in kept() {
            engine.uploadDone(id: id, status: answer.status, body: answer.body)
            forget(id)
        }
    }

    /// The system woke the app for the transfers of a session (also the extension's).
    func handle(identifier: String, completion: @escaping () -> Void) {
        lock.lock()
        finishing[identifier] = completion
        lock.unlock()
        _ = session(identifier)
    }

    private func session(_ identifier: String) -> URLSession {
        lock.lock()
        defer { lock.unlock() }
        if let session = sessions[identifier] { return session }
        let config = URLSessionConfiguration.background(withIdentifier: identifier)
        config.sharedContainerIdentifier = Host.group
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.allowsExpensiveNetworkAccess = true
        config.allowsConstrainedNetworkAccess = true
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let session = URLSession(configuration: config, delegate: self, delegateQueue: queue)
        sessions[identifier] = session
        return session
    }

    // MARK: Uploader

    func upload(job: UploadJob) {
        if let answer = kept()[job.id] {
            report(job.id, answer.status, answer.body)
            return
        }
        let session = session(ownIdentifier)
        session.getAllTasks { [self] tasks in
            if tasks.contains(where: { $0.taskDescription == job.id && $0.state != .canceling }) { return }
            if let started = startedAt(job.id), Date().timeIntervalSince(started) < Self.patience { return }
            start(job, in: session)
        }
    }

    private func start(_ job: UploadJob, in session: URLSession) {
        guard let url = URL(string: job.url) else {
            report(job.id, 0, "")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = job.method
        for header in job.headers { request.setValue(header.value, forHTTPHeaderField: header.name) }
        let task = session.uploadTask(with: request, fromFile: URL(fileURLWithPath: job.path))
        task.taskDescription = job.id
        task.countOfBytesClientExpectsToSend = Int64(job.size)
        task.countOfBytesClientExpectsToReceive = 4096
        markStarted(job.id)
        task.resume()
    }

    // MARK: URLSessionDataDelegate

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let id = dataTask.taskDescription else { return }
        lock.lock()
        bodies[id, default: Data()].append(data)
        lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = task.taskDescription else { return }
        lock.lock()
        let data = bodies.removeValue(forKey: id) ?? Data()
        lock.unlock()
        let status = error == nil ? UInt16(clamping: (task.response as? HTTPURLResponse)?.statusCode ?? 0) : 0
        report(id, status, String(decoding: data, as: UTF8.self))
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        guard let identifier = session.configuration.identifier else { return }
        lock.lock()
        let completion = finishing.removeValue(forKey: identifier)
        lock.unlock()
        if let completion { DispatchQueue.main.async(execute: completion) }
    }

    // MARK: Answers kept in the App Group

    private struct Answer {
        let status: UInt16
        let body: String
    }

    private func report(_ id: String, _ status: UInt16, _ body: String) {
        lock.lock()
        let engine = self.engine
        lock.unlock()
        if let engine {
            engine.uploadDone(id: id, status: status, body: body)
            forget(id)
        } else {
            keep(id, Answer(status: status, body: body))
        }
    }

    private func kept() -> [String: Answer] {
        let raw = Host.defaults.dictionary(forKey: Self.doneKey) as? [String: [String: Any]] ?? [:]
        return raw.compactMapValues { entry in
            guard let status = entry["status"] as? Int else { return nil }
            return Answer(status: UInt16(clamping: status), body: entry["body"] as? String ?? "")
        }
    }

    private func keep(_ id: String, _ answer: Answer) {
        var raw = Host.defaults.dictionary(forKey: Self.doneKey) ?? [:]
        raw[id] = ["status": Int(answer.status), "body": answer.body]
        Host.defaults.set(raw, forKey: Self.doneKey)
    }

    private func forget(_ id: String) {
        var done = Host.defaults.dictionary(forKey: Self.doneKey) ?? [:]
        if done.removeValue(forKey: id) != nil { Host.defaults.set(done, forKey: Self.doneKey) }
        var started = Host.defaults.dictionary(forKey: Self.startedKey) ?? [:]
        if started.removeValue(forKey: id) != nil { Host.defaults.set(started, forKey: Self.startedKey) }
    }

    private func startedAt(_ id: String) -> Date? {
        (Host.defaults.dictionary(forKey: Self.startedKey)?[id] as? Double).map(Date.init(timeIntervalSince1970:))
    }

    private func markStarted(_ id: String) {
        var started = Host.defaults.dictionary(forKey: Self.startedKey) ?? [:]
        let cutoff = Date().timeIntervalSince1970 - Self.patience * 4
        started = started.filter { ($0.value as? Double ?? 0) > cutoff }
        started[id] = Date().timeIntervalSince1970
        Host.defaults.set(started, forKey: Self.startedKey)
    }
}
