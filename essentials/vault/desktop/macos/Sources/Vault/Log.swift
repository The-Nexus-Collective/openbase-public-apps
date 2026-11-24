import AppKit
import os

enum Log {
    private static let system = Logger(subsystem: "one.openbase.vault", category: "app")
    private static let queue = DispatchQueue(label: "one.openbase.vault.log")
    private static let limit = 2_000_000
    private static let stamp: ISO8601DateFormatter = {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format
    }()

    static let folder = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/Vault", isDirectory: true)
    static let file = folder.appendingPathComponent("Vault.log")

    static func info(_ text: String) {
        system.info("\(text, privacy: .public)")
        queue.async { append("INFO  \(text)") }
    }

    static func error(_ text: String) {
        system.error("\(text, privacy: .public)")
        queue.async { append("ERROR \(text)") }
    }

    static func start() {
        let bundle = Bundle.main
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        UserDefaults.standard.register(defaults: ["NSApplicationCrashOnExceptions": true])
        NSSetUncaughtExceptionHandler { exception in
            let lines = ["EXCEPTION \(exception.name.rawValue): \(exception.reason ?? "")"] + exception.callStackSymbols
            Log.queue.sync { lines.forEach(Log.append) }
        }
        info("Vault \(version) (\(build)) started on macOS \(ProcessInfo.processInfo.operatingSystemVersionString)")
    }

    static func reveal() {
        queue.sync {}
        if FileManager.default.fileExists(atPath: file.path) {
            NSWorkspace.shared.activateFileViewerSelecting([file])
        } else {
            NSWorkspace.shared.open(folder)
        }
    }

    private static func append(_ line: String) {
        let manager = FileManager.default
        try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
        if let size = try? manager.attributesOfItem(atPath: file.path)[.size] as? Int, size > limit {
            let old = folder.appendingPathComponent("Vault.1.log")
            try? manager.removeItem(at: old)
            try? manager.moveItem(at: file, to: old)
        }
        let data = Data("\(stamp.string(from: Date())) \(line)\n".utf8)
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            try? data.write(to: file, options: .atomic)
        }
    }
}
