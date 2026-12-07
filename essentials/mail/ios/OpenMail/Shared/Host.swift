import Foundation
import Security

/// Where the app keeps the engine's store, and how it starts it.
enum Host {
    private static var info: [String: Any] { Bundle.main.infoDictionary ?? [:] }

    private static func setting(_ key: String) -> String? {
        guard let value = info[key] as? String, !value.isEmpty, !value.hasPrefix("$(") else { return nil }
        return value
    }

    static var demo: Bool {
        ProcessInfo.processInfo.arguments.contains("--demo") || ProcessInfo.processInfo.environment["OPENBASE_DEMO"] == "1"
    }

    static var origin: String? {
        if let env = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"], !env.isEmpty { return env }
        return setting("OpenbaseOrigin")
    }

    #if os(iOS)
    static var pushSandbox: Bool { setting("OpenbasePushSandbox")?.uppercased() == "YES" }
    #endif

    static var appBundle: String { Bundle.main.bundleIdentifier ?? "one.openbase.mail" }

    static var defaults: UserDefaults { .standard }

    static func dataDir(demo: Bool) -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = base.appendingPathComponent(demo ? "OpenMail-Demo" : "OpenMail", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func engine(demo: Bool) -> Engine {
        setLanguage(tag: appLanguage)
        return Engine(config: Config(dataDir: dataDir(demo: demo).path, demo: demo, origin: origin))
    }

    #if os(iOS)
    /// The account stays in the keychain readable after the first unlock since the phone
    /// started, so a push that wakes the app while the phone is locked does not find it signed
    /// out. A new keychain entry starts out readable only while unlocked.
    static func relaxKeychain() {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "one.openbase.desktop"]
        let change: [String: Any] = [kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
        _ = SecItemUpdate(query as CFDictionary, change as CFDictionary)
    }
    #endif

    /// Copies a file the person picked into a folder of its own; the engine moves it into its
    /// outbox from there.
    static func adopt(_ source: URL, demo: Bool) -> NewFile? {
        let dir = dataDir(demo: demo).appendingPathComponent("incoming", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let cleaned = source.lastPathComponent.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespacesAndNewlines)
        let name = cleaned.isEmpty ? L("File") : cleaned
        let target = dir.appendingPathComponent(name)
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        do {
            try FileManager.default.copyItem(at: source, to: target)
            return NewFile(path: target.path, name: name)
        } catch {
            return nil
        }
    }

    static func adopt(data: Data, name: String, demo: Bool) -> NewFile? {
        let dir = dataDir(demo: demo).appendingPathComponent("incoming", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let target = dir.appendingPathComponent(name)
        do {
            try data.write(to: target)
            return NewFile(path: target.path, name: name)
        } catch {
            return nil
        }
    }
}

/// The app's words in the language the system picked for it from the app's own (Localizable.strings,
/// keyed by the English text). Places are `%@`, or `%1$@` and `%2$@` where a language turns
/// them around; every value goes in as text.
func L(_ key: String, _ values: String...) -> String {
    let text = Bundle.main.localizedString(forKey: key, value: key, table: nil)
    return values.isEmpty ? text : String(format: text, arguments: values.map { $0 as CVarArg })
}

/// The language the app speaks, as the engine is told to speak it too.
var appLanguage: String { Bundle.main.preferredLocalizations.first ?? "en" }
