import Foundation
import VaultText

@MainActor
enum AppLanguage {
    private static let saved = "accountLanguage"

    static func apply(_ account: AccountView) {
        #if VAULT_WALKTHROUGH
        if Walkthrough.active { return use("en") }
        #endif
        let defaults = UserDefaults.standard
        switch account.phase {
        case .ready:
            if let code = account.locale, Language.supported.contains(code) { defaults.set(code, forKey: saved) }
        case .signedOut:
            defaults.removeObject(forKey: saved)
        case .starting, .signingIn:
            break
        }
        let chosen = defaults.string(forKey: saved)
        if let chosen {
            defaults.set([chosen], forKey: "AppleLanguages")
        } else {
            defaults.removeObject(forKey: "AppleLanguages")
        }
        use(chosen ?? Language.system)
    }

    private static func use(_ code: String) {
        let changed = Language.shared.code != code || !installed
        Language.shared.use(code)
        guard changed else { return }
        installed = true
        setLabels(labels: Language.shared.table)
        try? Data(Language.shared.code.utf8).write(to: AutoFillSetup.dataDirectory().appendingPathComponent("language"), options: .atomic)
    }

    private static var installed = false
}
