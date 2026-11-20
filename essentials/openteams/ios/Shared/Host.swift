import Foundation
import Security

/// Where the app and its share extension keep the engine's store, and how they start it. Both
/// open the same store in the App Group, so a message shared from another app shows in the app
/// at once and goes out from whichever of the two runs.
enum Host {
    private static var info: [String: Any] { Bundle.main.infoDictionary ?? [:] }

    private static func setting(_ key: String) -> String? {
        guard let value = info[key] as? String, !value.isEmpty, !value.hasPrefix("$(") else { return nil }
        return value
    }

    static var demo: Bool {
        ProcessInfo.processInfo.arguments.contains("--demo") || ProcessInfo.processInfo.environment["OPENTEAMS_DEMO"] == "1"
    }

    static var origin: String? {
        if let env = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"], !env.isEmpty { return env }
        return setting("OpenbaseOrigin")
    }

    static var group: String? { setting("OpenTeamsAppGroup") }

    static var pushSandbox: Bool { setting("OpenTeamsPushSandbox")?.uppercased() == "YES" }

    /// The bundle identifier of the app, also when asked from the share extension.
    static var appBundle: String {
        let id = Bundle.main.bundleIdentifier ?? "one.openbase.openteams"
        return id.hasSuffix(".share") ? String(id.dropLast(6)) : id
    }

    static var defaults: UserDefaults { group.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    private static var container: URL {
        if let group, let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) { return url }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
    }

    static func dataDir(demo: Bool) -> URL {
        let dir = container.appendingPathComponent(demo ? "OpenTeams-Demo" : "OpenTeams", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// A folder of its own for one file the person attaches; the engine moves the file into its
    /// outbox from there.
    static func incoming(demo: Bool) -> URL {
        let dir = dataDir(demo: demo).appendingPathComponent("incoming", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func engine(demo: Bool) -> Engine {
        setLanguage(tag: appLanguage)
        return Engine(config: Config(dataDir: dataDir(demo: demo).path, demo: demo, origin: origin))
    }

    /// The account stays in the keychain readable after the first unlock since the phone
    /// started, so a push or a finished upload that wakes the app while the phone is locked does
    /// not find it signed out. A new keychain entry starts out readable only while unlocked.
    static func relaxKeychain() {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "one.openbase.desktop"]
        let change: [String: Any] = [kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
        _ = SecItemUpdate(query as CFDictionary, change as CFDictionary)
    }

    /// Copies a file the person picked into a folder of its own for the engine. An image in a
    /// format other apps and browsers cannot show (HEIC) becomes a JPEG on the way.
    static func adopt(_ source: URL, name: String? = nil, demo: Bool) -> NewFile? {
        let dir = incoming(demo: demo)
        var fileName = sanitized(name ?? source.lastPathComponent)
        if Images.needsJPEG(source) {
            fileName = (fileName as NSString).deletingPathExtension + ".jpg"
            let target = dir.appendingPathComponent(fileName)
            if Images.writeJPEG(from: source, to: target) { return NewFile(path: target.path, name: fileName) }
            fileName = sanitized(name ?? source.lastPathComponent)
        }
        let target = dir.appendingPathComponent(fileName)
        do {
            try FileManager.default.copyItem(at: source, to: target)
            return NewFile(path: target.path, name: fileName)
        } catch {
            return nil
        }
    }

    static func adopt(data: Data, name: String, demo: Bool) -> NewFile? {
        let target = incoming(demo: demo).appendingPathComponent(sanitized(name))
        do {
            try data.write(to: target)
            return NewFile(path: target.path, name: target.lastPathComponent)
        } catch {
            return nil
        }
    }

    private static func sanitized(_ name: String) -> String {
        let cleaned = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? L("File") : cleaned
    }
}
