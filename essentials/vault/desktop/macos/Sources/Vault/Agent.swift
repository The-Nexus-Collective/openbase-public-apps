import AppKit
import Darwin
import Foundation
@preconcurrency import LocalAuthentication
import Security
import VaultText

enum SshAsk: String, CaseIterable {
    case application
    case session
    case request
}

@MainActor
enum SshAgent {
    static var socketPath: String {
        #if VAULT_WALKTHROUGH
        if Walkthrough.active { return Walkthrough.agentSocket }
        #endif
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Group Containers/\(AutoFillSetup.group)/t/agent.sock").path
    }

    static var configFile: String {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/Vault/ssh/agent.toml").path
    }

    static func configText() -> String? {
        #if VAULT_WALKTHROUGH
        if Walkthrough.active { return Walkthrough.agentConfig }
        #endif
        return try? String(contentsOfFile: configFile, encoding: .utf8)
    }

    static var config: String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let path = socketPath.hasPrefix(home + "/") ? "~" + socketPath.dropFirst(home.count) : socketPath
        return "Host *\n  IdentityAgent \"\(path)\""
    }
}

struct SshPeer: Sendable {
    let app: String
    let id: String
    let session: pid_t
    var bundle: String?

    static func identify(_ fd: Int32) -> SshPeer? {
        var token = audit_token_t()
        var length = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &length) == 0 else { return nil }
        let pid = pid_t(bitPattern: token.val.5)
        let audit: [CFString: Any] = [kSecGuestAttributeAudit: withUnsafeBytes(of: &token) { Data($0) }]
        let session = getsid(pid)
        var current = pid
        for _ in 0..<32 {
            guard let path = executable(current) else { break }
            if let bundle = bundle(of: path), bundle != Bundle.main.bundlePath || current == getpid() {
                let attributes = current == pid ? audit : [kSecGuestAttributePid: NSNumber(value: current)]
                return SshPeer(app: name(of: bundle), id: identity(attributes, path: bundle), session: session, bundle: bundle)
            }
            guard let parent = BrowserPeer.parentPid(of: current), parent > 1, parent != current else { break }
            current = parent
        }
        guard let path = executable(pid) else { return nil }
        return SshPeer(app: (path as NSString).lastPathComponent, id: identity(audit, path: path), session: session)
    }

    private static func executable(_ pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
        return String(cString: buffer)
    }

    private static func bundle(of path: String) -> String? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        guard let index = parts.firstIndex(where: { $0.hasSuffix(".app") }) else { return nil }
        return parts[...index].joined(separator: "/")
    }

    private static func name(of bundle: String) -> String {
        let info = Bundle(path: bundle)?.localizedInfoDictionary ?? Bundle(path: bundle)?.infoDictionary
        let named = (info?["CFBundleDisplayName"] as? String) ?? (info?["CFBundleName"] as? String)
        return named.flatMap { $0.isEmpty ? nil : $0 } ?? ((bundle as NSString).lastPathComponent as NSString).deletingPathExtension
    }

    private static func identity(_ attributes: [CFString: Any], path: String) -> String {
        var code: SecCode?
        var stored: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopyGuestWithAttributes(nil, attributes as CFDictionary, [], &code) == errSecSuccess, let code,
              SecCodeCheckValidity(code, [], nil) == errSecSuccess,
              SecCodeCopyStaticCode(code, [], &stored) == errSecSuccess, let stored,
              SecCodeCopySigningInformation(stored, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let signed = info as? [String: Any],
              let team = signed[kSecCodeInfoTeamIdentifier as String] as? String, let identifier = signed[kSecCodeInfoIdentifier as String] as? String
        else { return "path:\(path)" }
        return "\(team)/\(identifier)"
    }
}

@MainActor
final class SshApprovals {
    private struct Grant {
        let app: String?
        let session: pid_t?
        let key: String
        let until: Date?
    }

    private var grants: [Grant] = []
    private var unlockedBy: (id: String, session: pid_t, at: Date)?

    func allows(_ peer: SshPeer, key: String) -> Bool {
        if let unlockedBy, unlockedBy.id == peer.id, unlockedBy.session == peer.session, Date().timeIntervalSince(unlockedBy.at) < 60 { return true }
        let ask = Preferences.sshAskFor
        guard ask != .request else { return false }
        let now = Date()
        grants.removeAll { $0.until.map { $0 <= now } == true }
        return grants.contains { $0.key == key && ($0.app == nil || $0.app == peer.id) && (ask == .application || $0.session == peer.session) }
    }

    func approve(_ peer: SshPeer, key: String, everyApp: Bool) {
        let ask = Preferences.sshAskFor
        guard ask != .request else { return }
        let seconds = Preferences.sshRememberSeconds
        grants.append(Grant(
            app: everyApp ? nil : peer.id, session: ask == .session ? peer.session : nil, key: key,
            until: seconds > 0 ? Date().addingTimeInterval(TimeInterval(seconds)) : nil
        ))
    }

    func unlocked(by peer: SshPeer) {
        unlockedBy = (peer.id, peer.session, Date())
    }

    func locked() {
        unlockedBy = nil
        if Preferences.sshRememberSeconds == 0 { grants.removeAll() }
    }

    func clear() {
        unlockedBy = nil
        grants.removeAll()
    }
}

@MainActor
protocol SshAgentHost: AnyObject {
    var agentUnlocked: Bool { get }
    func approveSsh(_ peer: SshPeer, _ item: SshAgentItem, done: @escaping @Sendable (Bool) -> Void)
    func unlockSsh(_ peer: SshPeer, done: @escaping @Sendable (Bool) -> Void)
    func sshConfig(problem: String?)
    func record(_ entry: ActivityEntry)
}

final class SshAgentServer: @unchecked Sendable {
    private let path: String
    private let engine: Engine
    private weak var host: (any SshAgentHost)?
    private let lock = NSLock()
    private let asking = NSLock()
    private var source: DispatchSourceRead?
    private var connections: Set<Int32> = []

    init(path: String, engine: Engine, host: any SshAgentHost) {
        self.path = path
        self.engine = engine
        self.host = host
    }

    var running: Bool {
        lock.lock()
        defer { lock.unlock() }
        return source != nil
    }

    func start() {
        stop()
        let directory = (path as NSString).deletingLastPathComponent
        try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        chmod(directory, 0o700)
        unlink(path)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8) + [0]
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else {
            close(fd)
            return
        }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        guard bound == 0, chmod(path, 0o600) == 0, listen(fd, 16) == 0, fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else {
            close(fd)
            unlink(path)
            return
        }
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .global(qos: .userInitiated))
        source.setEventHandler { [weak self] in self?.accept(fd) }
        source.setCancelHandler { close(fd) }
        lock.lock()
        self.source = source
        lock.unlock()
        source.resume()
        Log.info("ssh agent listening")
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        guard let source else { return }
        self.source = nil
        source.cancel()
        unlink(path)
        for fd in connections { shutdown(fd, SHUT_RDWR) }
        Log.info("ssh agent stopped")
    }

    private func accept(_ listener: Int32) {
        while true {
            let fd = Darwin.accept(listener, nil, nil)
            if fd < 0 { return }
            var on: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) & ~O_NONBLOCK)
            lock.lock()
            connections.insert(fd)
            lock.unlock()
            Thread { [self] in serve(fd) }.start()
        }
    }

    private func serve(_ fd: Int32) {
        defer {
            lock.lock()
            connections.remove(fd)
            close(fd)
            lock.unlock()
        }
        let peer = SshPeer.identify(fd)
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 16 * 1024)
        while true {
            let n = read(fd, &chunk, chunk.count)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { return }
            buffer.append(contentsOf: chunk[..<n])
            guard let frames = sshAgentSplit(buffer: buffer) else { return }
            buffer = Data(buffer.dropFirst(Int(frames.consumed)))
            for message in frames.messages {
                guard Self.write(fd, answer(message, peer: peer)) else { return }
            }
        }
    }

    private func answer(_ message: Data, peer: SshPeer?) -> Data {
        let generation = engine.accessGeneration()
        guard engine.accessIsCurrent(generation: generation) else { return sshAgentFailure() }
        let config = DispatchQueue.main.sync { MainActor.assumeIsolated { SshAgent.configText() } }
        var found = engine.sshAgentKeys(config: config)
        if found.items.isEmpty, found.problem == nil, let peer, !DispatchQueue.main.sync(execute: { MainActor.assumeIsolated { host?.agentUnlocked ?? false } }),
           ask({ host, done in host.unlockSsh(peer, done: done) })
        {
            found = engine.sshAgentKeys(config: config)
        }
        guard engine.accessIsCurrent(generation: generation) else { return sshAgentFailure() }
        let problem = found.problem
        if let problem { Log.info("ssh agent: agent.toml: \(problem)") }
        DispatchQueue.main.async { MainActor.assumeIsolated { self.host?.sshConfig(problem: problem) } }
        let items = found.items
        let keys = items.map(\.key)
        switch sshAgentRequest(message: message, keys: keys) {
        case .identities:
            return sshAgentReply(message: message, keys: keys)
        case .sign(let index):
            guard let peer, Int(index) < items.count else { return sshAgentFailure() }
            let item = items[Int(index)]
            let allowed = approve(peer, item)
            let entry = ActivityEntry(kind: .ssh, app: peer.app, request: item.title, allowed: allowed)
            DispatchQueue.main.async { MainActor.assumeIsolated { self.host?.record(entry) } }
            guard allowed else {
                Log.info("ssh agent: \(peer.app) was denied")
                return sshAgentFailure()
            }
            guard engine.accessIsCurrent(generation: generation) else { return sshAgentFailure() }
            return sshAgentReply(message: message, keys: [item.key])
        case .other:
            return sshAgentFailure()
        }
    }

    private func approve(_ peer: SshPeer, _ item: SshAgentItem) -> Bool {
        ask { host, done in host.approveSsh(peer, item, done: done) }
    }

    private func ask(_ question: @escaping @MainActor (any SshAgentHost, @escaping @Sendable (Bool) -> Void) -> Void) -> Bool {
        asking.lock()
        defer { asking.unlock() }
        let answer = Answer()
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                guard let host = self.host else { return answer.finish(false) }
                question(host) { answer.finish($0) }
            }
        }
        return answer.wait()
    }

    private static func write(_ fd: Int32, _ data: Data) -> Bool {
        data.withUnsafeBytes { raw in
            var offset = 0
            while offset < raw.count {
                let n = Darwin.write(fd, raw.baseAddress! + offset, raw.count - offset)
                if n < 0 && errno == EINTR { continue }
                if n <= 0 { return false }
                offset += n
            }
            return true
        }
    }
}

final class Answer: @unchecked Sendable {
    private let done = DispatchSemaphore(value: 0)
    private var approved = false

    func finish(_ approved: Bool) {
        self.approved = approved
        done.signal()
    }

    func wait() -> Bool {
        done.wait()
        return approved
    }
}

@MainActor
extension AppModel: SshAgentHost {
    var agentUnlocked: Bool { screen.state == .unlocked }

    func setSshAgent(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: Preferences.sshAgent)
        if on { sshAgent?.start() } else { sshAgent?.stop() }
    }

    func approveSsh(_ peer: SshPeer, _ item: SshAgentItem, done: @escaping @Sendable (Bool) -> Void) {
        let generation = engine.accessGeneration()
        guard engine.accessIsCurrent(generation: generation) else { return done(false) }
        let key = "\(item.vault)/\(item.item)"
        if sshApprovals.allows(peer, key: key) { return done(true) }
        #if VAULT_WALKTHROUGH
        if let approved = Walkthrough.sshApproval {
            if approved { sshApprovals.approve(peer, key: key, everyApp: false) }
            return done(approved)
        }
        #endif
        let title = Preferences.showsSshKeyNames ? tr("ssh.approveKey", ["app": peer.app, "key": item.title]) : tr("ssh.approve", ["app": peer.app])
        let ask = RequestAsk(
            app: peer.app, title: title, detail: tr("ssh.approveDetail"), approve: biometrics ? tr("ssh.approveTouchId") : tr("ssh.approveButton"), deny: tr("ssh.deny"),
            everyApp: Preferences.sshAskFor != .request
        )
        RequestPrompt.present(ask, from: peer.bundle, model: self) { outcome, next in
            let reply: @Sendable (Bool) -> Void = { allowed in
                done(allowed)
                DispatchQueue.main.async { next() }
            }
            guard self.engine.accessIsCurrent(generation: generation) else { return reply(false) }
            switch outcome {
            case .denied: reply(false)
            case .unlocked:
                self.sshApprovals.unlocked(by: peer)
                reply(true)
            case .approved(let everyApp): self.confirmSsh(peer, key: key, everyApp: everyApp, generation: generation, done: reply)
            }
        }
    }

    func unlockSsh(_ peer: SshPeer, done: @escaping @Sendable (Bool) -> Void) {
        let generation = engine.accessGeneration()
        guard engine.accessIsCurrent(generation: generation) else { return done(false) }
        guard !agentUnlocked else { return done(true) }
        let ask = RequestAsk(app: peer.app, title: tr("ssh.approveAny", ["app": peer.app]), detail: "", approve: tr("unlock"), deny: tr("ssh.deny"), everyApp: false, unlockOnly: true)
        RequestPrompt.present(ask, from: peer.bundle, model: self) { outcome, next in
            let reply: @Sendable (Bool) -> Void = { allowed in
                done(allowed)
                DispatchQueue.main.async { next() }
            }
            guard self.engine.accessIsCurrent(generation: generation) else { return reply(false) }
            switch outcome {
            case .denied: reply(false)
            case .unlocked:
                self.sshApprovals.unlocked(by: peer)
                reply(true)
            case .approved: reply(false)
            }
        }
    }

    func sshConfig(problem: String?) {
        if sshConfigProblem != problem { sshConfigProblem = problem }
    }

    private func confirmSsh(_ peer: SshPeer, key: String, everyApp: Bool, generation: UInt64, done: @escaping @Sendable (Bool) -> Void) {
        let context = LAContext()
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("ssh.reason", ["app": peer.app])) { approved, _ in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    withExtendedLifetime(context) {}
                    guard self.engine.accessIsCurrent(generation: generation) else { return done(false) }
                    if approved { self.sshApprovals.approve(peer, key: key, everyApp: everyApp) }
                    done(approved)
                }
            }
        }
    }
}
