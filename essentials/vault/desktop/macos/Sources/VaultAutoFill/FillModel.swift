import AppKit
import Foundation
import Security
import VaultText
import VaultHardwareKey

enum Want {
    case password
    case code
}

struct PasskeyAsk {
    let rpId: String
    let clientDataHash: Data
    let allowed: [Data]
}

struct PasskeyNew {
    let rpId: String
    let userName: String
    let userHandle: Data
    let clientDataHash: Data
    let algorithms: [Int64]
    let excluded: [Data]
}

enum FillRequest {
    case record(String, user: String, host: String)
    case list([ServiceId])
    case passkey(String, credentialId: Data, user: String, ask: PasskeyAsk)
    case passkeyList([ServiceId], PasskeyAsk)
    case register(PasskeyNew)
}

enum Outcome {
    case password(String, String)
    case code(String)
    case assertion(PasskeyAssertion, rpId: String, clientDataHash: Data)
    case registration(PasskeyRegistration, PasskeyNew)
    case excluded
    case cancelled
    case missing
}

enum Stage: Equatable {
    case unlock
    case working
    case picking
    case creating
}

private let group = "group.one.openbase.vault"
let outboxNotification = "one.openbase.vault.passkeys"

private func chooseLanguage(_ container: URL?) {
    let saved = container.flatMap { try? String(contentsOf: $0.appendingPathComponent("language"), encoding: .utf8) }
    Language.shared.use(saved.flatMap { Language.pick([$0]) } ?? Language.system)
    setLabels(labels: Language.shared.table)
}

private func makeAutoFill() -> AutoFill? {
    let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    chooseLanguage(container)
    guard let container else { return nil }
    let task = SecTaskCreateFromSelf(nil)
    let groups = task.flatMap { SecTaskCopyValueForEntitlement($0, "keychain-access-groups" as CFString, nil) as? [String] }
    let require = UserDefaults(suiteName: group)?.object(forKey: "requirePasswordSeconds") as? Int ?? 14 * 86_400
    return AutoFill(dataDir: container.path, accessGroup: groups?.first, requirePasswordSeconds: UInt64(max(require, 0)))
}

private final class Box<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}

@MainActor
final class FillModel: ObservableObject {
    let request: FillRequest
    let want: Want
    private let finish: (Outcome) -> Void
    private let autofill = makeAutoFill()
    private let hardwareAuthorization = HardwareAuthorization()
    private var picker: FillPicker?
    private var done = false

    @Published var accounts: [FillAccount] = []
    @Published var workspace: String?
    @Published var stage = Stage.unlock
    @Published var problem: String?
    @Published var query = "" { didSet { if oldValue != query { reload() } } }
    @Published var rows: [FillRow] = []
    @Published var passkeys: [PasskeyRow] = []
    @Published var chosen: String?
    @Published var targets = PasskeyTargets(vaults: [], logins: [])
    @Published var vault: String? { didSet { if oldValue != vault { login = suggestedLogin() } } }
    @Published var login: String?

    init(request: FillRequest, want: Want, finish: @escaping (Outcome) -> Void) {
        self.request = request
        self.want = want
        self.finish = finish
    }

    var account: FillAccount? { accounts.first { $0.workspace == workspace } }
    var canUseSecurityKey: Bool { HardwareAuthorization.available && account?.securityKey != nil }

    var choosesWorkspace: Bool {
        switch request {
        case .list, .passkeyList, .register: true
        case .record, .passkey: false
        }
    }

    var title: String {
        if case .register = request { return tr("fill.savePasskeyTitle") }
        return tr("fill.title")
    }

    var subject: String {
        switch request {
        case .record(_, let user, let host):
            user.isEmpty ? host : "\(user) · \(host)"
        case .passkey(_, _, let user, let ask):
            user.isEmpty ? ask.rpId : "\(user) · \(ask.rpId)"
        case .passkeyList(_, let ask):
            tr("fill.signInTo", ["site": ask.rpId])
        case .register(let new):
            new.userName.isEmpty ? new.rpId : "\(new.userName) · \(new.rpId)"
        case .list:
            want == .code ? tr("fill.chooseCode") : tr("fill.chooseLogin")
        }
    }

    var newPasskey: PasskeyNew? {
        if case .register(let new) = request { return new }
        return nil
    }

    var chosenVault: PasskeyVault? { targets.vaults.first { $0.id == vault } }
    var vaultLogins: [PasskeyLogin] { targets.logins.filter { $0.vault == vault } }
    var replacing: Bool { vaultLogins.first { $0.item == login }?.hasPasskey == true }

    func begin() {
        guard let autofill else {
            problem = tr("fill.notSetUp")
            return
        }
        accounts = autofill.accounts()
        switch request {
        case .record(let record, _, _), .passkey(let record, _, _, _):
            let id = String(record.prefix { $0 != "/" })
            guard accounts.contains(where: { $0.workspace == id }) else {
                problem = tr("fill.unlockWorkspaceOnce")
                return
            }
            workspace = id
        case .list, .passkeyList, .register:
            workspace = accounts.first?.workspace
            if accounts.isEmpty { problem = tr("fill.unlockAnyOnce") }
        }
        if account?.touchId == true { unlock(.touchId) }
    }

    func switchPickerWorkspace(to id: String?) {
        guard !done, stage == .picking, choosesWorkspace, let id, id != workspace,
              accounts.contains(where: { $0.workspace == id }) else { return }
        // Each picker owns one unlocked workspace. Never reuse that session
        // or keep its rows visible when asking to unlock another one.
        picker?.close()
        picker = nil
        rows = []
        passkeys = []
        chosen = nil
        query = ""
        problem = nil
        workspace = id
        stage = .unlock
    }

    func unlockWithPassword(_ password: String) {
        guard !password.isEmpty else { return }
        unlock(.password(password: password))
    }

    func unlockWithTouchId() {
        unlock(.touchId)
    }

    func unlockWithSecurityKey() {
        guard canUseSecurityKey, !done, stage == .unlock, let workspace,
              let credential = account?.securityKey, let window = NSApp.keyWindow else { return }
        stage = .working
        problem = nil
        Task { @MainActor in
            do {
                var response = try await hardwareAuthorization.assert(id: credential.id, salt: credential.salt, window: window)
                defer { response.resetBytes(in: 0..<response.count) }
                guard !done, self.workspace == workspace, stage == .working else { return }
                stage = .unlock
                unlock(.hardware(id: credential.id, prf: response))
            } catch {
                guard !done, self.workspace == workspace else { return }
                stage = .unlock
                if !HardwareAuthorization.cancelled(error) { problem = tr("securityKey.failed") }
            }
        }
    }

    private func unlock(_ how: FillUnlock) {
        guard let autofill, let workspace, stage == .unlock else { return }
        stage = .working
        problem = nil
        let request = request
        let want = want
        let work = Box((autofill, how))
        Task.detached(priority: .userInitiated) {
            let (autofill, how) = work.value
            let result: Result<Box<Any>, FillError>
            do {
                switch request {
                case .record(let record, _, _):
                    switch want {
                    case .password:
                        let fill = try autofill.password(record: record, unlock: how)
                        result = .success(Box(Outcome.password(fill.username, fill.password)))
                    case .code:
                        result = .success(Box(Outcome.code(try autofill.oneTimeCode(record: record, unlock: how))))
                    }
                case .passkey(let record, let credentialId, _, let ask):
                    let signed = try autofill.signPasskey(record: record, credentialId: credentialId, rpId: ask.rpId, clientDataHash: ask.clientDataHash, unlock: how)
                    result = .success(Box(Outcome.assertion(signed, rpId: ask.rpId, clientDataHash: ask.clientDataHash)))
                case .list, .passkeyList, .register:
                    result = .success(Box(try autofill.browse(workspace: workspace, unlock: how)))
                }
            } catch let error as FillError {
                result = .failure(error)
            } catch {
                result = .failure(.Refused(message: error.localizedDescription))
            }
            await MainActor.run { self.unlocked(result) }
        }
    }

    private func unlocked(_ result: Result<Box<Any>, FillError>) {
        guard !done else { if let box = try? result.get(), let picker = box.value as? FillPicker { picker.close() }; return }
        switch result {
        case .success(let box):
            if let outcome = box.value as? Outcome {
                complete(outcome)
            } else if let picker = box.value as? FillPicker {
                self.picker = picker
                if let new = newPasskey {
                    prepareCreate(picker, new)
                } else {
                    stage = .picking
                    reload()
                }
            }
        case .failure(let error):
            stage = .unlock
            problem = error == .Cancelled ? nil : Self.text(error)
        }
    }

    private func prepareCreate(_ picker: FillPicker, _ new: PasskeyNew) {
        if !new.excluded.isEmpty, picker.hasExcluded(rpId: new.rpId, excluded: new.excluded) {
            Log.info("passkey registration: matched an excluded credential")
            complete(.excluded)
            return
        }
        targets = picker.passkeyTargets(rpId: new.rpId)
        Log.info("passkey registration: \(targets.vaults.count) vaults, \(targets.logins.count) logins")
        vault = targets.vaults.first { $0.personal }?.id ?? targets.vaults.first?.id
        login = suggestedLogin()
        if targets.vaults.isEmpty { problem = tr("fill.noPasskeyVault") }
        stage = .creating
    }

    private func suggestedLogin() -> String? {
        guard let new = newPasskey else { return nil }
        let free = vaultLogins.filter { !$0.hasPasskey }
        return (free.first { !new.userName.isEmpty && $0.username.caseInsensitiveCompare(new.userName) == .orderedSame } ?? (free.count == 1 ? free.first : nil))?.item
    }

    func create() {
        guard let picker, let new = newPasskey, let vault, stage == .creating else { return }
        do {
            let created = try picker.createPasskey(request: PasskeyCreate(
                vault: vault,
                login: login,
                rpId: new.rpId,
                userName: new.userName,
                userHandle: new.userHandle,
                clientDataHash: new.clientDataHash,
                algorithms: new.algorithms
            ))
            Log.info("passkey registration: created, \(login == nil ? "new login" : "added to a login")")
            complete(.registration(created, new))
        } catch {
            self.picker = nil
            stage = .unlock
            problem = (error as? FillError).map(Self.text) ?? error.localizedDescription
            Log.error("passkey registration: refused")
        }
    }

    func reload() {
        guard let picker else { return }
        switch request {
        case .list(let services):
            let all = picker.rows(services: services, query: query)
            rows = all.filter { want == .code ? $0.hasCode : $0.hasPassword }
        case .passkeyList(let services, let ask):
            let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
            passkeys = picker.passkeys(rpId: ask.rpId, allowed: ask.allowed).filter {
                needle.isEmpty || $0.title.lowercased().contains(needle) || $0.userName.lowercased().contains(needle)
            }
            rows = picker.rows(services: services, query: query).filter { $0.hasPassword }
        default:
            return
        }
        let ids = passkeys.map(Self.tag) + rows.map(\.record)
        if !ids.contains(where: { $0 == chosen }) { chosen = ids.first }
    }

    static func tag(_ row: PasskeyRow) -> String {
        "passkey:" + row.credentialId.base64EncodedString()
    }

    func fill(_ id: String? = nil) {
        guard let picker, let id = id ?? chosen else { return }
        do {
            if let row = passkeys.first(where: { Self.tag($0) == id }), case .passkeyList(_, let ask) = request {
                let signed = try picker.signPasskey(credentialId: row.credentialId, rpId: ask.rpId, clientDataHash: ask.clientDataHash)
                complete(.assertion(signed, rpId: ask.rpId, clientDataHash: ask.clientDataHash))
                return
            }
            switch want {
            case .password:
                let fill = try picker.password(record: id)
                complete(.password(fill.username, fill.password))
            case .code:
                complete(.code(try picker.oneTimeCode(record: id)))
            }
        } catch {
            self.picker = nil
            rows = []
            passkeys = []
            stage = .unlock
            problem = (error as? FillError).map(Self.text) ?? error.localizedDescription
        }
    }

    func cancel() {
        complete(.cancelled)
    }

    private func complete(_ outcome: Outcome) {
        guard !done else { return }
        done = true
        hardwareAuthorization.cancel()
        picker?.close()
        picker = nil
        rows = []
        passkeys = []
        finish(outcome)
    }

    private static func text(_ error: FillError) -> String {
        switch error {
        case .Cancelled: tr("fill.cancelled")
        case .NeedsPassword: tr("fill.needsPassword")
        case .WrongPassword: tr("fill.wrongPassword")
        case .Refused(let message): shown(message)
        }
    }
}
