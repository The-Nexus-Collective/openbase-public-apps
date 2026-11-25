import AuthenticationServices
import Foundation
import Security

enum AutoFillSetup {
    static let group = "group.one.openbase.vault"

    static func entitlement(_ name: String) -> [String]? {
        guard let task = SecTaskCreateFromSelf(nil) else { return nil }
        return SecTaskCopyValueForEntitlement(task, name as CFString, nil) as? [String]
    }

    static var container: URL? {
        guard entitlement("com.apple.security.application-groups")?.contains(group) == true else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    }

    static var available: Bool { container != nil && entitlement("keychain-access-groups")?.isEmpty == false }

    private static var legacy: URL {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        return support.appendingPathComponent("Vault", isDirectory: true)
    }

    static func dataDirectory() -> URL {
        guard let container else { return legacy }
        let manager = FileManager.default
        let old = (try? manager.contentsOfDirectory(at: legacy, includingPropertiesForKeys: nil)) ?? []
        for file in old where file.lastPathComponent.hasPrefix("vault-") && file.lastPathComponent.contains(".sqlite") {
            try? manager.removeItem(at: file)
        }
        return container
    }

    static func openSettings() {
        ASSettingsHelper.openCredentialProviderAppSettings { _ in }
    }

    static func turnOn() {
        if #available(macOS 15.0, *) {
            ASSettingsHelper.requestToTurnOnCredentialProviderExtension { _ in }
        } else {
            openSettings()
        }
    }

    static func enabled() async -> Bool {
        await ASCredentialIdentityStore.shared.state().isEnabled
    }
}

@MainActor
final class CredentialIdentities {
    private var known: [String: IdentitySet] = [:]
    private var waiting = false
    private var last: Task<Void, Never>?

    var active: Bool { AutoFillSetup.available && Preferences.fillsPasswords }

    func received(_ sets: [IdentitySet]) {
        guard active else { return }
        for set in sets { known[set.workspace] = set }
        publish(dropping: Set(sets.map(\.workspace)))
    }

    func keep(only workspaces: Set<String>) {
        guard active else { return }
        let gone = Set(known.keys).subtracting(workspaces)
        known = known.filter { workspaces.contains($0.key) }
        publish(dropping: gone, keepingOnly: workspaces)
    }

    func clear() {
        guard AutoFillSetup.available else { return }
        known = [:]
        waiting = false
        enqueue { try? await ASCredentialIdentityStore.shared.removeAllCredentialIdentities() }
    }

    func resume() {
        guard active, waiting, !known.isEmpty else { return }
        publish(dropping: [])
    }

    private func publish(dropping: Set<String>, keepingOnly allowed: Set<String>? = nil) {
        let fresh = known
        enqueue { [weak self] in
            let store = ASCredentialIdentityStore.shared
            guard await store.state().isEnabled else {
                self?.waiting = true
                return
            }
            var kept: [any ASCredentialIdentity] = []
            if #available(macOS 14.4, *) {
                let stored = await store.credentialIdentities(forService: nil, credentialIdentityTypes: [])
                let readable = stored.filter(Self.hasRecord)
                if readable.count < stored.count {
                    let kinds = Set(stored.filter { !Self.hasRecord($0) }.map { String(describing: type(of: $0)) })
                    Log.error("autofill: skipped \(stored.count - readable.count) stored identities without a record identifier: \(kinds.sorted().joined(separator: ", "))")
                }
                kept = readable.filter { identity in
                    guard let workspace = Self.workspace(of: identity.recordIdentifier) else { return false }
                    return fresh[workspace] == nil && !dropping.contains(workspace) && allowed.map { $0.contains(workspace) } ?? true
                }
            }
            let added = fresh.values.flatMap(Self.identities)
            Log.info("autofill: \(added.count) identities, \(fresh.values.reduce(0) { $0 + $1.passkeys.count }) passkeys")
            do {
                try await store.replaceCredentialIdentities(kept + added)
                self?.waiting = false
            } catch {
                self?.waiting = true
            }
        }
    }

    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = last
        last = Task { @MainActor in
            await previous?.value
            await work()
        }
    }

    private static func hasRecord(_ identity: any ASCredentialIdentity) -> Bool {
        (identity as AnyObject).responds(to: NSSelectorFromString("recordIdentifier"))
    }

    private static func workspace(of record: String?) -> String? {
        guard let record, let slash = record.firstIndex(of: "/") else { return nil }
        return String(record[..<slash])
    }

    private static func identities(_ set: IdentitySet) -> [any ASCredentialIdentity] {
        set.identities.flatMap(identities) + set.passkeys.map { passkey in
            ASPasskeyCredentialIdentity(
                relyingPartyIdentifier: passkey.rpId,
                userName: passkey.userName,
                credentialID: passkey.credentialId,
                userHandle: passkey.userHandle,
                recordIdentifier: passkey.record
            )
        }
    }

    private static func identities(_ row: CredentialIdentity) -> [any ASCredentialIdentity] {
        let service = ASCredentialServiceIdentifier(identifier: row.host, type: .domain)
        var out: [any ASCredentialIdentity] = []
        if row.hasPassword {
            out.append(ASPasswordCredentialIdentity(serviceIdentifier: service, user: row.username, recordIdentifier: row.record))
        }
        if row.hasOneTimeCode, #available(macOS 15.0, *) {
            out.append(ASOneTimeCodeCredentialIdentity(serviceIdentifier: service, label: row.username.isEmpty ? row.host : row.username, recordIdentifier: row.record))
        }
        return out
    }
}
