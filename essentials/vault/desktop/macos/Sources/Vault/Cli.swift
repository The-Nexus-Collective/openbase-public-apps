import AppKit
import Darwin
import Foundation
@preconcurrency import LocalAuthentication
import Security
import SwiftUI
import VaultText

@MainActor
enum CliIntegration {
    static var socketPath: String {
        #if VAULT_WALKTHROUGH
        if Walkthrough.active { return Walkthrough.cliSocket }
        #endif
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Group Containers/\(AutoFillSetup.group)/t/cli.sock").path
    }

    static var allowsSelf: Bool {
        #if VAULT_WALKTHROUGH
        return Walkthrough.active
        #else
        return false
        #endif
    }

    static var installCommand: String {
        "sudo mkdir -p /usr/local/bin && sudo ln -sf \"\(CliPeer.bundled)\" /usr/local/bin/obv"
    }
}

struct CliCaller: Sendable {
    let app: String
    let session: pid_t
    let bundle: String?
}

enum CliPeer {
    static let identifier = "one.openbase.vault.obv"
    static let bundled = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/obv").path

    static let team: String? = {
        var code: SecCode?
        var stored: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &code) == errSecSuccess, let code, SecCodeCopyStaticCode(code, [], &stored) == errSecSuccess, let stored,
              SecCodeCopySigningInformation(stored, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
        else { return nil }
        return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
    }()

    static func check(_ fd: Int32, allowsSelf: Bool) -> CliCaller? {
        var token = audit_token_t()
        var length = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &length) == 0 else { return nil }
        let pid = pid_t(bitPattern: token.val.5)
        let trusted = allowsSelf && pid == getpid() || signed(token) || team == nil && executable(pid).map(real) == real(bundled)
        guard trusted, let peer = SshPeer.identify(fd), peer.session > 0 else { return nil }
        return CliCaller(app: peer.app, session: peer.session, bundle: peer.bundle)
    }

    private static func signed(_ token: audit_token_t) -> Bool {
        guard let team else { return false }
        var token = token
        let attributes: [CFString: Any] = [kSecGuestAttributeAudit: withUnsafeBytes(of: &token) { Data($0) }]
        let text = "anchor apple generic and certificate leaf[subject.OU] = \"\(team)\" and identifier \"\(identifier)\""
        var code: SecCode?
        var requirement: SecRequirement?
        guard SecCodeCopyGuestWithAttributes(nil, attributes as CFDictionary, [], &code) == errSecSuccess, let code,
              SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess, let requirement
        else { return false }
        return SecCodeCheckValidity(code, [], requirement) == errSecSuccess
    }

    private static func executable(_ pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
        return String(cString: buffer)
    }

    private static func real(_ path: String) -> String {
        URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    }
}

@MainActor
final class CliSessions {
    static let idle: TimeInterval = 10 * 60
    static let longest: TimeInterval = 12 * 3600

    private var sessions: [pid_t: (started: Date, used: Date)] = [:]
    private var writers: [pid_t: (started: Date, used: Date)] = [:]

    func allows(_ session: pid_t, writing: Bool = false) -> Bool {
        let now = Date()
        guard let found = writing ? writers[session] : sessions[session] else { return false }
        guard now.timeIntervalSince(found.used) < Self.idle, now.timeIntervalSince(found.started) < Self.longest else {
            if writing { writers[session] = nil } else { sessions[session] = nil }
            return false
        }
        if writing { writers[session] = (found.started, now) } else { sessions[session] = (found.started, now) }
        return true
    }

    func approve(_ session: pid_t, writing: Bool = false) {
        let now = Date()
        sessions[session] = sessions[session] ?? (now, now)
        if writing { writers[session] = (now, now) }
    }

    func clear() {
        sessions.removeAll()
        writers.removeAll()
    }
}

@MainActor
protocol CliHost: AnyObject {
    var cliUnlocked: Bool { get }
    var cliAccount: [String: String]? { get }
    func approveCli(_ caller: CliCaller, writing: Bool, done: @escaping @Sendable (Bool) -> Void)
    func record(_ entry: ActivityEntry)
}

final class CliServer: @unchecked Sendable {
    private let path: String
    private let engine: Engine
    private let allowsSelf: Bool
    private weak var host: (any CliHost)?
    private let lock = NSLock()
    private let asking = NSLock()
    private var source: DispatchSourceRead?
    private var connections: Set<Int32> = []

    init(path: String, engine: Engine, host: any CliHost, allowsSelf: Bool) {
        self.path = path
        self.engine = engine
        self.host = host
        self.allowsSelf = allowsSelf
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
        Log.info("command-line integration listening")
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        guard let source else { return }
        self.source = nil
        source.cancel()
        unlink(path)
        for fd in connections { shutdown(fd, SHUT_RDWR) }
        Log.info("command-line integration stopped")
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
        let caller = CliPeer.check(fd, allowsSelf: allowsSelf)
        while let frame = Self.readFrame(fd) {
            let request = (try? JSONSerialization.jsonObject(with: frame)) as? [String: Any] ?? [:]
            let reply = caller.map { answer(request, caller: $0) }
                ?? ["error": "Vault answers only the obv inside Vault.app. Install it from Vault › Settings › Developer.", "code": "unknown_client"]
            guard let data = try? JSONSerialization.data(withJSONObject: reply), Self.writeFrame(fd, data), caller != nil else { return }
        }
    }

    private func answer(_ request: [String: Any], caller: CliCaller) -> [String: Any] {
        let op = request["op"] as? String
        let vault = request["vault"] as? String
        let references: [String]
        switch op {
        case "read":
            guard let reference = request["reference"] as? String else { return Self.invalid }
            references = [reference]
        case "resolve":
            guard let all = request["references"] as? [String], all.count <= 1000 else { return Self.invalid }
            references = all
        case "items", "whoami":
            references = []
        case "item":
            guard request["item"] is String else { return Self.invalid }
            references = []
        case "create":
            guard request["vault"] is String, request["title"] is String else { return Self.invalid }
            references = []
        case "edit", "delete":
            guard request["item"] is String else { return Self.invalid }
            references = []
        case "create_vault":
            guard request["name"] is String else { return Self.invalid }
            references = []
        default:
            return Self.invalid
        }
        let writing = op == "create" || op == "edit" || op == "delete" || op == "create_vault"
        if writing, !Preferences.cliWrites {
            let entry = ActivityEntry(kind: .cli, app: caller.app, request: Self.summary(request, references: references), allowed: false)
            DispatchQueue.main.async { MainActor.assumeIsolated { self.host?.record(entry) } }
            return ["error": "changing items from the command line is off; turn on Vault › Settings › Developer › “Let the command-line tool change items”",
                    "code": "writes_off"]
        }
        let generation = engine.accessGeneration()
        let locked = ["error": "Vault is locked", "code": "locked"]
        guard engine.accessIsCurrent(generation: generation) else { return locked }
        let allowed = approve(caller, writing: writing)
        let entry = ActivityEntry(kind: .cli, app: caller.app, request: Self.summary(request, references: references), allowed: allowed)
        DispatchQueue.main.async { MainActor.assumeIsolated { self.host?.record(entry) } }
        guard allowed else {
            Log.info("command-line integration: \(caller.app) was denied")
            return ["error": "Vault did not allow \(caller.app) to use it", "code": "denied"]
        }
        guard engine.accessIsCurrent(generation: generation), unlocked() else { return locked }
        switch op {
        case "whoami":
            let account = DispatchQueue.main.sync { MainActor.assumeIsolated { host?.cliAccount } }
            guard engine.accessIsCurrent(generation: generation) else { return locked }
            return account.map { ["account": $0] } ?? locked
        case "items", "item":
            do {
                let text = try engine.cliItems(item: request["item"] as? String, vault: vault)
                let found = try JSONSerialization.jsonObject(with: Data(text.utf8))
                guard engine.accessIsCurrent(generation: generation) else { return locked }
                return op == "items" ? ["items": found] : ["item": found]
            } catch let error as SecretRefError {
                let (code, message) = Self.describe(error)
                return ["error": message, "code": code]
            } catch {
                return ["error": error.localizedDescription, "code": "failed"]
            }
        case "create", "edit", "delete", "create_vault":
            do {
                let body = try JSONSerialization.data(withJSONObject: request)
                guard let text = String(data: body, encoding: .utf8) else { return Self.invalid }
                let saved = try engine.cliWrite(request: text)
                let found = try JSONSerialization.jsonObject(with: Data(saved.utf8))
                guard engine.accessIsCurrent(generation: generation) else { return locked }
                switch op {
                case "delete": return ["deleted": found]
                case "create_vault": return ["vault": found]
                default: return ["item": found]
                }
            } catch let error as SecretRefError {
                let (code, message) = Self.describe(error)
                return ["error": message, "code": code]
            } catch {
                return ["error": error.localizedDescription, "code": "failed"]
            }
        default:
            break
        }
        var values: [String] = []
        for reference in references {
            guard engine.accessIsCurrent(generation: generation) else { return locked }
            do {
                values.append(try engine.resolveSecretReference(reference: reference))
            } catch let error as SecretRefError {
                let (code, message) = Self.describe(error)
                return ["error": "\(reference): \(message)", "code": code]
            } catch {
                return ["error": "\(reference): \(error.localizedDescription)", "code": "failed"]
            }
        }
        guard engine.accessIsCurrent(generation: generation) else { return locked }
        return op == "read" ? ["value": values.first ?? ""] : ["values": values]
    }

    private static func summary(_ request: [String: Any], references: [String]) -> String {
        let vault = (request["vault"] as? String).map { " --vault \($0)" } ?? ""
        switch request["op"] as? String {
        case "read": return "obv read \(references.first ?? "")"
        case "resolve": return "obv run/inject: " + references.joined(separator: ", ")
        case "items": return "obv item list" + vault
        case "item": return "obv item get \(request["item"] as? String ?? "")" + vault
        case "create": return "obv item create \(request["title"] as? String ?? "")" + vault
        case "edit": return "obv item edit \(request["item"] as? String ?? "")" + vault
        case "delete": return "obv item delete \(request["item"] as? String ?? "")" + vault
        case "create_vault": return "obv vault create \(request["name"] as? String ?? "")"
        case "whoami": return "obv whoami"
        default: return ""
        }
    }

    private static let invalid: [String: Any] = ["error": "obv sent a request Vault does not understand", "code": "invalid_request"]

    private static func describe(_ error: SecretRefError) -> (String, String) {
        switch error {
        case .Invalid(let message): ("invalid_reference", message)
        case .Locked: ("locked", "Vault is locked")
        case .NotFound(let message): ("not_found", message)
        case .Ambiguous(let message): ("ambiguous", message)
        case .Unsupported(let message): ("unsupported", message)
        case .Failed(let message): ("failed", message)
        }
    }

    private func unlocked() -> Bool {
        DispatchQueue.main.sync { MainActor.assumeIsolated { host?.cliUnlocked ?? false } }
    }

    private func approve(_ caller: CliCaller, writing: Bool) -> Bool {
        asking.lock()
        defer { asking.unlock() }
        let answer = Answer()
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                guard let host = self.host else { return answer.finish(false) }
                host.approveCli(caller, writing: writing) { answer.finish($0) }
            }
        }
        return answer.wait()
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
        let length = header.reduce(0) { $0 << 8 | UInt32($1) }
        guard length > 0, length <= 1024 * 1024 else { return nil }
        return readExactly(fd, Int(length))
    }

    private static func writeFrame(_ fd: Int32, _ body: Data) -> Bool {
        let frame = withUnsafeBytes(of: UInt32(body.count).bigEndian) { Data($0) } + body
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
extension AppModel: CliHost {
    // CLI references target the selected workspace. Do not silently resolve them elsewhere.
    var cliUnlocked: Bool { screen.state == .unlocked }

    var cliAccount: [String: String]? {
        guard cliUnlocked, let current = account.current, let workspace = account.workspaces.first(where: { $0.id == current }) else { return nil }
        return ["person": account.person ?? "", "workspace": workspace.name, "workspace_id": workspace.id]
    }

    func setCliIntegration(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: Preferences.cli)
        cliSessions.clear()
        if on { cliServer?.start() } else { cliServer?.stop() }
    }

    func approveCli(_ caller: CliCaller, writing: Bool, done: @escaping @Sendable (Bool) -> Void) {
        let generation = engine.accessGeneration()
        guard engine.accessIsCurrent(generation: generation) else { return done(false) }
        if cliUnlocked && cliSessions.allows(caller.session, writing: writing) { return done(true) }
        #if VAULT_WALKTHROUGH
        if cliUnlocked, let approved = Walkthrough.cliApproval {
            if approved { cliSessions.approve(caller.session, writing: writing) }
            return done(approved)
        }
        #endif
        let title = writing ? tr("cli.approveWrite", ["app": caller.app]) : tr("cli.approve", ["app": caller.app])
        let detail = writing ? tr("cli.approveWriteDetail") : tr("cli.approveDetail")
        let ask = RequestAsk(
            app: caller.app, title: title, detail: detail,
            approve: biometrics ? tr("cli.approveTouchId") : tr("cli.approveButton"), deny: tr("cli.deny"), everyApp: false
        )
        RequestPrompt.present(ask, from: caller.bundle, model: self) { outcome, next in
            let reply: @Sendable (Bool) -> Void = { allowed in
                done(allowed)
                DispatchQueue.main.async { next() }
            }
            guard self.engine.accessIsCurrent(generation: generation) else { return reply(false) }
            switch outcome {
            case .denied: reply(false)
            case .unlocked:
                self.cliSessions.approve(caller.session, writing: writing)
                reply(true)
            case .approved:
                let context = LAContext()
                let reason = writing ? tr("cli.reasonWrite", ["app": caller.app]) : tr("cli.reason", ["app": caller.app])
                context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { approved, _ in
                    DispatchQueue.main.async {
                        MainActor.assumeIsolated {
                            withExtendedLifetime(context) {}
                            guard self.engine.accessIsCurrent(generation: generation) else { return reply(false) }
                            if approved { self.cliSessions.approve(caller.session, writing: writing) }
                            reply(approved)
                        }
                    }
                }
            }
        }
    }

    func copiesSecretReferences(in host: ItemHost) -> Bool {
        switch host {
        case .main: true
        case .window(let workspace): workspace == account.current
        }
    }

    func copySecretReference(_ field: Field, of item: ItemView) {
        let engine = self.engine
        let workspace = account.current
        let generation = engine.accessGeneration()
        let vault = item.vault
        let id = item.id
        Task { @MainActor [weak self] in
            let reference = await Task.detached {
                engine.secretReference(vault: vault, item: id, field: field)
            }.value
            guard let self, account.current == workspace, screen.state == .unlocked,
                  engine.accessIsCurrent(generation: generation) else { return }
            guard let reference else { return say(tr("notice.noSecretReference")) }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(reference, forType: .string)
            say(tr("notice.copied"))
        }
    }
}

struct CliInstallSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("cli.installTitle")).font(.headline)
            Text(tr("cli.installDetail")).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Text(CliIntegration.installCommand)
                .font(.system(.callout, design: .monospaced))
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 6))
            HStack {
                Spacer()
                Button(tr("copy")) {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(CliIntegration.installCommand, forType: .string)
                    model.say(tr("notice.copied"))
                }
                Button(tr("done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 520)
    }
}
