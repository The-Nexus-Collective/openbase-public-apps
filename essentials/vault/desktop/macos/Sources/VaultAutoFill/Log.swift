import os

enum Log {
    private static let system = Logger(subsystem: "one.openbase.vault", category: "autofill")

    static func info(_ text: String) {
        system.info("\(text, privacy: .public)")
    }

    static func error(_ text: String) {
        system.error("\(text, privacy: .public)")
    }
}
