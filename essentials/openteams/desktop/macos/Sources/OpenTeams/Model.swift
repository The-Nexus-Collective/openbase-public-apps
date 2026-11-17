import AppKit
import Observation
import SwiftUI
import UserNotifications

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
    var assistant: AssistantView
    var browse: [BrowseView] = []
    var found: [PersonView] = []
    var notice: String?
    /// Bumped with every new notice, so an older one's timer does not hide it.
    var noticeSerial = 0
    /// The message whose text is being edited in place.
    var editing: String?
    var shortcuts = false
    /// Unsent text per conversation, so switching away keeps what the person had begun.
    @ObservationIgnored var drafts: [String: (text: String, mentions: [String: PersonView])] = [:]
    var switcher = false

    init() {
        let args = ProcessInfo.processInfo.arguments
        demo = args.contains("--demo") || ProcessInfo.processInfo.environment["OPENTEAMS_DEMO"] == "1"
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = support.appendingPathComponent("OpenTeams", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let origin = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"]
        setLanguage(tag: appLanguage)
        engine = Engine(config: Config(dataDir: dir.path, demo: demo, origin: origin))
        account = engine.account()
        sidebar = engine.sidebar()
        search = engine.searchResults()
        assistant = engine.assistant()
        bridge.model = self
        engine.listen(listener: bridge)
        observeFocus()
        Notifier.shared.start(self)
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                assign(\.account, engine.account())
                let total = account.workspaces.reduce(0) { $0 + $1.attention }
                NSApp.dockTile.badgeLabel = total > 0 ? (total > 99 ? "99+" : "\(total)") : nil
            case .sidebar: assign(\.sidebar, engine.sidebar())
            case .conversation: assign(\.conversation, engine.conversation())
            case .thread:
                let next = engine.thread()
                if (thread == nil) != (next == nil) {
                    withAnimation(Motion.reduced ? .easeOut(duration: 0.15) : .snappy(duration: 0.28)) { assign(\.thread, next) }
                } else {
                    assign(\.thread, next)
                }
            case .search: assign(\.search, engine.searchResults())
            case .browse: assign(\.browse, engine.browseResults())
            case .people: assign(\.found, engine.foundPeople())
            case .notice:
                if let text = engine.takeNotice() { say(text) }
            case .alert:
                for alert in engine.takeAlerts() { Notifier.shared.post(alert) }
            case .assistant:
                let next = engine.assistant()
                if (assistant.place == .beside) != (next.place == .beside) {
                    withAnimation(Motion.reduced ? .easeOut(duration: 0.15) : .snappy(duration: 0.28)) { assign(\.assistant, next) }
                } else {
                    assign(\.assistant, next)
                }
                if let draft = engine.takeAssistantDraft() {
                    NotificationCenter.default.post(name: .assistantDraft, object: draft)
                }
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

    /// The conversations of the sidebar in its order.
    var rows: [RowView] {
        var seen = Set<String>()
        return sidebar.sections.flatMap(\.rows).filter { seen.insert($0.id).inserted }
    }

    /// The conversation `step` places below (or above) the open one; with `unread` the next
    /// with something new.
    func move(_ step: Int, unread: Bool = false) {
        let rows = rows
        guard !rows.isEmpty else { return }
        let at = rows.firstIndex { $0.id == sidebar.selected } ?? -1
        var i = at
        for _ in 0..<rows.count {
            i = (i + step + rows.count) % rows.count
            if !unread || rows[i].unread > 0 || rows[i].mentions > 0 {
                engine.open(channel: rows[i].id)
                return
            }
        }
    }

    /// The column at the right: a thread, or the assistant beside the conversation.
    var sideOpen: Bool {
        get { thread != nil || assistant.place == .beside }
        set {
            guard !newValue else { return }
            if assistant.place == .beside { engine.closeAssistant() }
            if thread != nil { engine.closeThread() }
        }
    }

    var assistantInMain: Bool { assistant.place == .chat || assistant.place == .all }

    static let assistantNew = "assistant:new"
    static let assistantAll = "assistant:all"

    /// The sidebar's tag of the assistant (none) or of one of its chats.
    nonisolated static func assistantTag(_ chat: String?) -> String { chat.map { "assistant:chat:\($0)" } ?? "assistant" }

    /// What the sidebar shows selected.
    var selection: String? {
        switch assistant.place {
        case .chat: return assistant.chat.id.map { Self.assistantTag($0) } ?? Self.assistantNew
        case .all: return Self.assistantAll
        case .hidden, .beside: return sidebar.selected
        }
    }

    func select(_ tag: String) {
        if tag == Self.assistantNew { engine.newAssistantChat() }
        else if tag == Self.assistantAll { engine.allAssistantChats() }
        else if tag == Self.assistantTag(nil) { engine.openAssistant(chat: nil) }
        else if tag.hasPrefix("assistant:chat:") { engine.openAssistant(chat: String(tag.dropFirst("assistant:chat:".count))) }
        else { engine.open(channel: tag) }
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

    func openFile(path: String) {
        DispatchQueue.main.async {
            NSWorkspace.shared.open(URL(fileURLWithPath: path))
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
        case .text, .everyone, .match: return text
        case .bold: return "**\(text)**"
        case .italic: return "_\(text)_"
        case .strike: return "~~\(text)~~"
        case .code: return "`\(text)`"
        case .codeBlock: return "```\n\(text)\n```"
        case .quote: return "> "
        case .bullet: return "- "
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

extension ConversationView {
    var lastMine: String? { messages.last { $0.mine && !$0.deleted && !$0.notice && !$0.pending }?.id }
}
