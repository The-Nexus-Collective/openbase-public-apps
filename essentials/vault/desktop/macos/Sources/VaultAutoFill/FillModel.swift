import Foundation
import Security

enum Want {
    case password
    case code
}

enum FillRequest {
    case record(String, user: String, host: String)
    case list([ServiceId])
}

enum Outcome {
    case password(String, String)
    case code(String)
    case cancelled
    case missing
}

enum Stage: Equatable {
    case unlock
    case working
    case picking
}

private let group = "group.one.openbase.vault"

private func makeAutoFill() -> AutoFill? {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    let task = SecTaskCreateFromSelf(nil)
    let groups = task.flatMap { SecTaskCopyValueForEntitlement($0, "keychain-access-groups" as CFString, nil) as? [String] }
    return AutoFill(dataDir: container.path, accessGroup: groups?.first)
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
    private var picker: FillPicker?
    private var done = false

    @Published var accounts: [FillAccount] = []
    @Published var workspace: String?
    @Published var stage = Stage.unlock
    @Published var problem: String?
    @Published var query = "" { didSet { if oldValue != query { reload() } } }
    @Published var rows: [FillRow] = []
    @Published var chosen: String?

    init(request: FillRequest, want: Want, finish: @escaping (Outcome) -> Void) {
        self.request = request
        self.want = want
        self.finish = finish
    }

    var account: FillAccount? { accounts.first { $0.workspace == workspace } }

    var subject: String {
        switch request {
        case .record(_, let user, let host):
            user.isEmpty ? host : "\(user) · \(host)"
        case .list:
            want == .code ? "Choose a one-time code" : "Choose a login"
        }
    }

    func begin() {
        guard let autofill else {
            problem = "Vault for Mac isn't set up for AutoFill on this Mac."
            return
        }
        accounts = autofill.accounts()
        switch request {
        case .record(let record, _, _):
            let id = String(record.prefix { $0 != "/" })
            guard accounts.contains(where: { $0.workspace == id }) else {
                problem = "Open Vault for Mac and unlock this workspace once to fill from it."
                return
            }
            workspace = id
        case .list:
            workspace = accounts.first?.workspace
            if accounts.isEmpty { problem = "Open Vault for Mac and unlock a workspace once to fill from it." }
        }
        if account?.touchId == true { unlock(.touchId) }
    }

    func unlockWithPassword(_ password: String) {
        guard !password.isEmpty else { return }
        unlock(.password(password: password))
    }

    func unlockWithTouchId() {
        unlock(.touchId)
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
                case .list:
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
        switch result {
        case .success(let box):
            if let outcome = box.value as? Outcome {
                complete(outcome)
            } else if let picker = box.value as? FillPicker {
                self.picker = picker
                stage = .picking
                reload()
            }
        case .failure(let error):
            stage = .unlock
            switch error {
            case .Cancelled:
                problem = nil
            case .NeedsPassword:
                problem = "Enter your master password."
            case .WrongPassword:
                problem = "That master password is not right."
            case .Refused(let message):
                problem = message
            }
        }
    }

    func reload() {
        guard let picker, case .list(let services) = request else { return }
        let all = picker.rows(services: services, query: query)
        rows = all.filter { want == .code ? $0.hasCode : $0.hasPassword }
        if !rows.contains(where: { $0.record == chosen }) { chosen = rows.first?.record }
    }

    func fill(_ record: String? = nil) {
        guard let picker, let record = record ?? chosen else { return }
        do {
            switch want {
            case .password:
                let fill = try picker.password(record: record)
                complete(.password(fill.username, fill.password))
            case .code:
                complete(.code(try picker.oneTimeCode(record: record)))
            }
        } catch {
            self.picker = nil
            rows = []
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
        picker?.close()
        picker = nil
        rows = []
        finish(outcome)
    }

    private static func text(_ error: FillError) -> String {
        switch error {
        case .Cancelled: "Cancelled."
        case .NeedsPassword: "Enter your master password."
        case .WrongPassword: "That master password is not right."
        case .Refused(let message): message
        }
    }
}
