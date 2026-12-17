import AppKit
import Darwin
import Foundation
import Security
import VaultText

enum Browsers {
    static let hostName = "one.openbase.vault"
    static let extensionOrigin = "chrome-extension://ckphgbcdlfdeknoepoemikedjbnffpfn/"
    static let team = "52HKTPL5SJ"
    static let hostRequirement = "anchor apple generic and certificate leaf[subject.OU] = \"\(team)\" and identifier \"one.openbase.vault.browser-host\""

    struct Known: Equatable, Sendable {
        let name: String
        let identifier: String
        let team: String

        var key: String { "\(team)/\(identifier)" }
        var requirement: String { "anchor apple generic and identifier \"\(identifier)\" and certificate leaf[subject.OU] = \"\(team)\"" }
    }

    static let known: [Known] = [
        Known(name: "Google Chrome", identifier: "com.google.Chrome", team: "EQHXZ8M8AV"),
        Known(name: "Google Chrome Beta", identifier: "com.google.Chrome.beta", team: "EQHXZ8M8AV"),
        Known(name: "Google Chrome Dev", identifier: "com.google.Chrome.dev", team: "EQHXZ8M8AV"),
        Known(name: "Google Chrome Canary", identifier: "com.google.Chrome.canary", team: "EQHXZ8M8AV"),
        Known(name: "Microsoft Edge", identifier: "com.microsoft.edgemac", team: "UBF8T346G9"),
        Known(name: "Brave", identifier: "com.brave.Browser", team: "KL8N8XSYF4"),
        Known(name: "Arc", identifier: "company.thebrowser.Browser", team: "S6N382Y83G"),
    ]

    // Chromium profiles can show the extension's unlock fallback, but the
    // generic bundle does not replace a verified distribution identity above.
    static let profileRoots = ["Google/Chrome", "Google/Chrome Beta", "Google/Chrome Dev", "Google/Chrome Canary", "Microsoft Edge", "BraveSoftware/Brave-Browser", "Arc/User Data", "Chromium"]

    static var support: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support") }

    static var socketPath: String {
        support.appendingPathComponent(Bundle.main.bundleIdentifier ?? "one.openbase.vault").appendingPathComponent("host.sock").path
    }

    static func writeManifests() {
        let host = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/vault-browser-host")
        guard FileManager.default.isExecutableFile(atPath: host.path) else { return }
        let manifest: [String: Any] = ["name": hostName, "description": "Vault for Mac", "path": host.path, "type": "stdio", "allowed_origins": [extensionOrigin]]
        guard let data = try? JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return }
        for root in profileRoots {
            let base = support.appendingPathComponent(root)
            guard FileManager.default.fileExists(atPath: base.path) else { continue }
            let folder = base.appendingPathComponent("NativeMessagingHosts")
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? data.write(to: folder.appendingPathComponent("\(hostName).json"), options: .atomic)
        }
    }
}

enum BrowserApprovals {
    private static let service = "one.openbase.vault.browser-approvals"

    static func stored(_ browser: Browsers.Known) -> Bool? {
        let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: browser.key, kSecReturnData: true]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return data == Data("allow".utf8)
    }

    static func store(_ browser: Browsers.Known, allowed: Bool) {
        forget(browser.key)
        let item: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: browser.key, kSecAttrLabel: browser.name,
            kSecValueData: Data((allowed ? "allow" : "deny").utf8), kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        SecItemAdd(item as CFDictionary, nil)
    }

    static func forget(_ key: String) {
        SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: key] as CFDictionary)
    }

    static func all() -> [(browser: Browsers.Known, allowed: Bool)] {
        Browsers.known.compactMap { browser in stored(browser).map { (browser, $0) } }
    }
}

struct BrowserPeer: Sendable {
    let browser: Browsers.Known?

    static func check(_ fd: Int32) -> BrowserPeer? {
        var token = audit_token_t()
        var length = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &length) == 0 else { return nil }
        let host = code([kSecGuestAttributeAudit: withUnsafeBytes(of: &token) { Data($0) }])
        guard let host, satisfies(host, Browsers.hostRequirement) else { return nil }
        let parent = parentPid(of: pid_t(bitPattern: token.val.5))
        let browser = parent.flatMap { code([kSecGuestAttributePid: NSNumber(value: $0)]) }
        return BrowserPeer(browser: browser.flatMap { found in Browsers.known.first { satisfies(found, $0.requirement) } })
    }

    private static func code(_ attributes: [CFString: Any]) -> SecCode? {
        var code: SecCode?
        return SecCodeCopyGuestWithAttributes(nil, attributes as CFDictionary, [], &code) == errSecSuccess ? code : nil
    }

    private static func satisfies(_ code: SecCode, _ text: String) -> Bool {
        var requirement: SecRequirement?
        guard SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess, let requirement else { return false }
        return SecCodeCheckValidity(code, [], requirement) == errSecSuccess
    }

    static func parentPid(of pid: pid_t) -> pid_t? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
        return info.kp_eproc.e_ppid
    }
}

@MainActor
protocol BrowserHost: AnyObject {
    var browserUnlocked: Bool { get }
    func approve(_ browser: Browsers.Known) -> Bool
    func requestBrowserUnlock(_ browser: Browsers.Known, targets: [BrowserUnlockTarget], valid: @escaping @Sendable () -> Bool,
                              done: @escaping @Sendable (BrowserUnlockResult) -> Void)
}

enum BrowserUnlockResult: Sendable {
    case unlocked(BrowserUnlockTarget)
    case cancelled, noMatch
}

private final class BrowserUnlockReply: @unchecked Sendable {
    let signal = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var result: BrowserUnlockResult = .cancelled

    func finish(_ result: BrowserUnlockResult) {
        lock.withLock { self.result = result }
        signal.signal()
    }

    var value: BrowserUnlockResult { lock.withLock { result } }
}

private final class BrowserConnection: @unchecked Sendable {
    let fd: Int32
    private let writing = NSLock()

    init(_ fd: Int32) { self.fd = fd }

    deinit { close(fd) }

    func disconnect() { _ = shutdown(fd, SHUT_RDWR) }

    var isOpen: Bool {
        var byte: UInt8 = 0
        let result = recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT)
        return result > 0 || (result < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR))
    }

    func send(_ body: Data) -> Bool {
        writing.withLock { BrowserServer.writeFrame(fd, body) }
    }
}

final class BrowserServer: @unchecked Sendable {
    private let path: String
    private let engine: Engine
    private weak var host: (any BrowserHost)?
    private var listener: Int32 = -1
    private let lock = NSLock()
    private var connections = BrowserConnections<BrowserConnection>()
    private let broadcasts = DispatchQueue(label: "vault-browser-broadcasts")

    init(path: String, engine: Engine, host: any BrowserHost) {
        self.path = path
        self.engine = engine
        self.host = host
    }

    func start() {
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
        guard bound == 0, chmod(path, 0o600) == 0, listen(fd, 8) == 0 else {
            close(fd)
            return
        }
        listener = fd
        Thread { [self] in acceptLoop() }.start()
    }

    func broadcast(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
        let targets = lock.withLock { connections.approved }
        // A slow reader must not block Settings or delay a revoke.
        broadcasts.async {
            for connection in targets { _ = connection.send(data) }
        }
    }

    func revoke(_ browser: String) {
        lock.withLock {
            for connection in connections.revoke(browser) { connection.disconnect() }
        }
    }

    private func authorized(_ connection: BrowserConnection) -> Bool {
        lock.withLock { connections.contains(connection) }
    }

    private func acceptLoop() {
        while true {
            let connection = accept(listener, nil, nil)
            if connection < 0 {
                if errno == EINTR { continue }
                return
            }
            var on: Int32 = 1
            setsockopt(connection, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            let client = BrowserConnection(connection)
            Thread { [self, client] in serve(client) }.start()
        }
    }

    private func serve(_ connection: BrowserConnection) {
        defer {
            connection.disconnect()
            lock.withLock { connections.remove(connection) }
        }
        guard let peer = BrowserPeer.check(connection.fd) else { return }
        var allowed: Bool?
        while let frame = Self.readFrame(connection.fd) {
            let envelope = (try? JSONSerialization.jsonObject(with: frame)) as? [String: Any] ?? [:]
            guard envelope["origin"] as? String == Browsers.extensionOrigin, let message = envelope["message"] as? [String: Any] else { return }
            let reply = answer(message, peer: peer, allowed: &allowed, connection: connection)
            guard let data = try? JSONSerialization.data(withJSONObject: reply), connection.send(data) else { return }
        }
    }

    private func answer(_ message: [String: Any], peer: BrowserPeer, allowed: inout Bool?, connection: BrowserConnection) -> [String: Any] {
        guard let browser = peer.browser else { return ["type": "unrecognized_browser"] }
        if allowed == nil {
            allowed = DispatchQueue.main.sync {
                MainActor.assumeIsolated {
                    if message["icon"] as? Bool == true {
                        guard BrowserApprovals.stored(browser) == true else { return false }
                    } else {
                        guard host?.approve(browser) == true else { return false }
                    }
                    lock.withLock { connections.add(connection, browser: browser.key) }
                    return true
                }
            }
        }
        guard allowed == true, authorized(connection) else { return ["type": "denied"] }
        let idle = Preferences.autoLockSeconds
        let unlocked = DispatchQueue.main.sync { MainActor.assumeIsolated { host?.browserUnlocked ?? false } }
        switch message["type"] as? String {
        case "hello", "status":
            return ["type": "status", "unlocked": unlocked, "idleSeconds": idle, "browser": browser.name]
        case "unlock", "unlock_interactive", "unlock_scoped", "unlock_scoped_interactive":
            let kind = message["type"] as? String
            let scoped = kind == "unlock_scoped" || kind == "unlock_scoped_interactive"
            let interactive = kind == "unlock_interactive" || kind == "unlock_scoped_interactive"
            let request = message["requestId"] as? String ?? ""
            let origin = scoped ? message["origin"] as? String ?? "" : ""
            guard !scoped || (!origin.isEmpty && UUID(uuidString: request) != nil),
                  let entries = message["people"] as? [[String: Any]], (1...20).contains(entries.count) else { return ["type": "no_match"] }
            let people = entries.compactMap { p -> BrowserPerson? in
                let workspace = scoped ? p["workspace"] as? String ?? "" : ""
                guard !scoped || !workspace.isEmpty, let id = p["personId"] as? String, !id.isEmpty,
                      let key = p["publicKey"] as? String, !key.isEmpty else { return nil }
                return BrowserPerson(workspace: workspace, origin: origin, personId: id, publicKey: key)
            }
            guard people.count == entries.count, scoped || people.count == 1,
                  !scoped || Set(people.map(\.workspace)).count == people.count else { return ["type": "no_match"] }
            let generation = engine.accessGeneration()
            var found = unlocked ? engine.browserIdentities(people: people) : []
            if found.isEmpty, interactive {
                let deadline = ProcessInfo.processInfo.systemUptime + 105
                let valid: @Sendable () -> Bool = { [weak self] in
                    guard let self, ProcessInfo.processInfo.systemUptime < deadline,
                          connection.isOpen, self.authorized(connection) else { return false }
                    return self.engine.accessIsCurrent(generation: generation)
                }
                let targets = engine.browserUnlockTargets(people: people)
                guard !targets.isEmpty else { return ["type": "no_match"] }
                let pending = BrowserUnlockReply()
                DispatchQueue.main.async { [weak self] in
                    MainActor.assumeIsolated {
                        guard valid(), let host = self?.host else { pending.finish(.cancelled); return }
                        host.requestBrowserUnlock(browser, targets: targets, valid: valid) { result in pending.finish(result) }
                    }
                }
                // This runs on the browser connection's thread, never the main actor.
                guard pending.signal.wait(timeout: .now() + 105) == .success else { return ["type": "expired"] }
                guard valid() else { return ["type": "cancelled"] }
                switch pending.value {
                case .cancelled: return ["type": "cancelled"]
                case .noMatch: return ["type": "no_match"]
                case .unlocked(let target):
                    guard targets.contains(target) else { return ["type": "cancelled"] }
                    found = engine.browserApproved(target: target, generation: generation)
                }
                guard valid() else { return ["type": "cancelled"] }
            } else if !unlocked {
                return ["type": "needs_unlock"]
            }
            guard authorized(connection), connection.isOpen else { return ["type": "denied"] }
            guard engine.accessIsCurrent(generation: generation),
                  DispatchQueue.main.sync(execute: { MainActor.assumeIsolated { host?.browserUnlocked ?? false } }) else {
                return ["type": "needs_unlock"]
            }
            guard !found.isEmpty else { return ["type": "no_match"] }
            let identities = found.map { ["workspace": $0.workspace, "personId": $0.personId, "secret": $0.secret] }
            return ["type": "identities", "identities": identities, "requestId": request, "origin": origin, "idleSeconds": idle]
        default:
            return ["type": "unknown"]
        }
    }

    private static func readExactly(_ fd: Int32, _ count: Int) -> Data? {
        var data = Data(count: count)
        var offset = 0
        while offset < count {
            let n = data.withUnsafeMutableBytes { read(fd, $0.baseAddress! + offset, count - offset) }
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { return nil }
            offset += n
        }
        return data
    }

    private static func readFrame(_ fd: Int32) -> Data? {
        guard let header = readExactly(fd, 4) else { return nil }
        let length = header.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
        guard length > 0, length <= 64 * 1024 else { return nil }
        return readExactly(fd, Int(length))
    }

    fileprivate static func writeFrame(_ fd: Int32, _ body: Data) -> Bool {
        var length = UInt32(body.count).littleEndian
        let frame = withUnsafeBytes(of: &length) { Data($0) } + body
        return frame.withUnsafeBytes { raw in
            var offset = 0
            while offset < raw.count {
                let n = write(fd, raw.baseAddress! + offset, raw.count - offset)
                if n < 0 && errno == EINTR { continue }
                if n <= 0 { return false }
                offset += n
            }
            return true
        }
    }
}

@MainActor
extension AppModel: BrowserHost {
    var browserUnlocked: Bool { !engine.account().unlockedWorkspaces.isEmpty }

    func approve(_ browser: Browsers.Known) -> Bool {
        if let stored = BrowserApprovals.stored(browser) { return stored }
        NSApplication.shared.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = tr("browser.allowTitle", ["browser": browser.name])
        alert.informativeText = tr("browser.allowDetail")
        alert.addButton(withTitle: tr("browser.allow"))
        alert.addButton(withTitle: tr("browser.deny"))
        let allowed = alert.runModal() == .alertFirstButtonReturn
        BrowserApprovals.store(browser, allowed: allowed)
        return allowed
    }

    func requestBrowserUnlock(_ browser: Browsers.Known, targets: [BrowserUnlockTarget], valid: @escaping @Sendable () -> Bool,
                              done: @escaping @Sendable (BrowserUnlockResult) -> Void) {
        guard valid() else { return done(.cancelled) }
        refresh()
        guard let first = targets.first, targets.allSatisfy({ target in
            account.workspaces.contains(where: { $0.id == target.workspace }) && !account.unlockedWorkspaces.contains(target.workspace)
        }) else { return done(.noMatch) }
        let title = targets.count == 1
            ? tr("browser.unlockWorkspace", ["browser": browser.name, "workspace": first.name])
            : tr("browser.chooseTitle", ["browser": browser.name])
        let ask = RequestAsk(
            app: browser.name, title: title,
            detail: tr("browser.unlockDetail"), approve: tr("unlock"), deny: tr("cancel"), everyApp: false, unlockOnly: true,
            browserTargets: targets, browserValid: valid
        )
        RequestPrompt.present(ask, from: nil, model: self, valid: valid) { outcome, next in
            if case .unlocked(let target?) = outcome, valid(), targets.contains(target) { done(.unlocked(target)) }
            else { done(.cancelled) }
            next()
        }
    }
}
