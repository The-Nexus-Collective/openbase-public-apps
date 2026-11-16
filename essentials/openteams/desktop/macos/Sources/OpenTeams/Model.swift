import AppKit
import Observation
import SwiftUI

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    private let bridge = Bridge()

    var account: AccountView
    var sidebar: SidebarView
    var conversation: ConversationView?
    var thread: ConversationView?
    var search: SearchView
    var browse: [BrowseView] = []
    var found: [PersonView] = []
    var notice: String?
    /// Bumped with every new notice, so an older one's timer does not hide it.
    var noticeSerial = 0

    init() {
        let args = ProcessInfo.processInfo.arguments
        demo = args.contains("--demo") || ProcessInfo.processInfo.environment["OPENTEAMS_DEMO"] == "1"
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = support.appendingPathComponent("OpenTeams", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let origin = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"]
        engine = Engine(config: Config(dataDir: dir.path, demo: demo, origin: origin))
        account = engine.account()
        sidebar = engine.sidebar()
        search = engine.searchResults()
        bridge.model = self
        engine.listen(listener: bridge)
        observeFocus()
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account: assign(\.account, engine.account())
            case .sidebar: assign(\.sidebar, engine.sidebar())
            case .conversation: assign(\.conversation, engine.conversation())
            case .thread: assign(\.thread, engine.thread())
            case .search: assign(\.search, engine.searchResults())
            case .browse: assign(\.browse, engine.browseResults())
            case .people: assign(\.found, engine.foundPeople())
            case .notice:
                if let text = engine.takeNotice() { say(text) }
            }
        }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    func say(_ text: String) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = text }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(5))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    private func observeFocus() {
        let center = NotificationCenter.default
        center.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.engine.setFocused(focused: true) }
        }
        center.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.engine.setFocused(focused: false) }
        }
    }

    var threadOpen: Bool {
        get { thread != nil }
        set { if !newValue { engine.closeThread() } }
    }
}

/// Hears the engine on its thread and hands over to the main thread.
final class Bridge: Listener, @unchecked Sendable {
    weak var model: AppModel?

    func changed(topics: [Topic]) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.refresh(topics) }
        }
    }

    func openUrl(url: String) {
        DispatchQueue.main.async {
            if let url = URL(string: url) { NSWorkspace.shared.open(url) }
        }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            .sRGB,
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

extension Span {
    /// The span as the composer holds it (mentions and links in the app's markup), for editing.
    var raw: String {
        switch kind {
        case .text, .everyone: return text
        case .bold: return "**\(text)**"
        case .code: return "`\(text)`"
        case .mention, .mentionMe: return "@[\(text.hasPrefix("@") ? String(text.dropFirst()) : text)](person:\(target))"
        case .link: return text == target ? target : "[\(text)](\(target))"
        case .break: return "\n"
        }
    }
}

extension MessageView {
    var raw: String { spans.map(\.raw).joined() }

    var pending: Bool {
        if case .delivered = delivery { return false }
        return true
    }
}
