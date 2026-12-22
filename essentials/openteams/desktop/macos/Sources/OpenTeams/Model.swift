import AppKit
import Observation
import SwiftUI
import UserNotifications

struct DraftKey: Hashable {
    let workspace: String?
    let person: String?
    let channel: String
    let parent: String?
}

struct ComposerDraft {
    var text = ""
    var mentions: [String: PersonView] = [:]
    var alsoInChannel = false
}

struct Drafts {
    private var saved: [DraftKey: ComposerDraft] = [:]

    subscript(key: DraftKey) -> ComposerDraft? { saved[key] }

    mutating func keep(_ draft: ComposerDraft, for key: DraftKey) {
        // Copying a reply to the timeline needs a fresh choice on every visit.
        saved[key] = draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? nil : ComposerDraft(text: draft.text, mentions: draft.mentions)
    }

    mutating func take(_ key: DraftKey) -> ComposerDraft {
        saved.removeValue(forKey: key) ?? ComposerDraft()
    }
}

/// What the sidebar column lists, as the rail's Home, DMs and Activity choose it.
enum Place: Hashable {
    case home, direct, activity
}

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    var requestReset = false
    var paused = false
    let meeting: MeetingModel
    private let bridge = Bridge()

    var account: AccountView
    var sidebar: SidebarView
    var conversation: ConversationView?
    var thread: ConversationView?
    var search: SearchView
    var assistant: AssistantView
    var activity: ActivityView
    var threads: ThreadsView
    var saved: SavedView
    var place = Place.home
    var browse: [BrowseView] = []
    var found: [PersonView] = []
    /// Whose card is up beside the picture or name the pointer rests on, as the engine knows
    /// them now.
    var card: ProfileView?
    /// Whose whole profile the column at the right shows, before a thread or the assistant,
    /// while `profileOpen`.
    var profile: ProfileView?
    var profileOpen = false
    var notice: String?
    /// Bumped with every new notice, so an older one's timer does not hide it.
    var noticeSerial = 0
    /// The message whose text is being edited in place.
    var editing: String?
    var editingThread = false
    /// The image shown over the window, until closed.
    var viewing: ImageViewing?
    var shortcuts = false
    /// Unsent text per conversation, so switching away keeps what the person had begun.
    var drafts = Drafts()
    func destination(_ channel: String, parent: String? = nil) -> DraftKey {
        DraftKey(workspace: account.current, person: account.person?.id, channel: channel, parent: parent)
    }

    var switcher = false
    /// The title bar and the results panel share the same search.
    var searchQuery = ""
    var filters = SearchFilters()
    var searchChoice: String?
    var searchOpen = false
    /// macOS keeps Teams from alerting or from badging its Dock icon (System Settings,
    /// Notifications), so new messages go unnoticed while the window is away.
    var notificationsBlocked = false
    /// "Not now" on the hint about it: hidden until the app starts again, so it keeps asking.
    var notificationsHintClosed = false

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
        meeting = MeetingModel(engine: engine)
        account = engine.account()
        sidebar = engine.sidebar()
        search = engine.searchResults()
        assistant = engine.assistant()
        activity = engine.activity()
        threads = engine.threads()
        saved = engine.saved()
        bridge.model = self
        meeting.app = self
        engine.listen(listener: bridge)
        observeFocus()
        observeIdle()
        if !demo { Notifier.shared.start(self) }
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                assign(\.account, engine.account())
                // As in Slack: mentions and direct messages as a count, other unread as a dot.
                let total = account.workspaces.reduce(0) { $0 + $1.attention }
                NSApp.dockTile.badgeLabel = total > 0 ? (total > 99 ? "99+" : "\(total)")
                    : account.workspaces.contains(where: \.unread) ? "•" : nil
            case .sidebar: assign(\.sidebar, engine.sidebar())
            case .conversation: assign(\.conversation, engine.conversation())
            case .thread:
                let next = engine.thread()
                // Another thread was opened: it takes the column from the profile.
                if let next, next.root?.id != thread?.root?.id { profileOpen = false }
                Motion.instantly { assign(\.thread, next) }
            case .search: assign(\.search, engine.searchResults())
            case .browse: assign(\.browse, engine.browseResults())
            case .people:
                assign(\.found, engine.foundPeople())
                // Someone the workspace in front does not know (another workspace) closes both.
                if let shown = card { assign(\.card, engine.profile(person: shown.person.id)) }
                if profileOpen, let shown = profile {
                    if let now = engine.profile(person: shown.person.id) { assign(\.profile, now) } else { closeProfile() }
                }
            case .notice:
                if let text = engine.takeNotice() { say(text) }
            case .alert:
                for alert in engine.takeAlerts() where !demo { Notifier.shared.post(alert) }
            case .assistant:
                let next = engine.assistant()
                if next.place == .beside && assistant.place != .beside { profileOpen = false }
                Motion.instantly { assign(\.assistant, next) }
                if let draft = engine.takeAssistantDraft() {
                    NotificationCenter.default.post(name: .assistantDraft, object: draft)
                }
            case .meeting: meeting.refresh()
            case .activity: assign(\.activity, engine.activity())
            case .threads: assign(\.threads, engine.threads())
            case .saved: assign(\.saved, engine.saved())
            case .ring: Ringer.shared.show(engine.ring(), model: self)
            }
        }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    /// Puts up the card of someone the workspace knows and has the engine read them again, so
    /// it shows their status of now; false for someone it does not know.
    func showCard(_ person: String) -> Bool {
        guard let known = engine.profile(person: person) else { return false }
        card = known
        engine.showProfile(person: person)
        return true
    }

    /// Opens the whole profile of someone the workspace knows in the column at the right.
    func openProfile(_ person: String) {
        guard let known = engine.profile(person: person) else { return }
        // The column opens only when nothing is in it yet; over a thread the profile just takes its place.
        Motion.instantly {
            profile = known
            profileOpen = true
        }
        engine.showProfile(person: person)
    }

    /// Closes the profile; the column closes with it unless a thread or the assistant is under it.
    func closeProfile() {
        guard profileOpen else { return }
        Motion.instantly { profileOpen = false }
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

    @ObservationIgnored private var focusObservers: [NSObjectProtocol] = []
    @ObservationIgnored private var idleTimer: Timer?

    deinit {
        idleTimer?.invalidate()
        for token in focusObservers { NotificationCenter.default.removeObserver(token) }
    }

    private func observeFocus() {
        let center = NotificationCenter.default
        focusObservers.append(center.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.engine.setFocused(focused: true) }
        })
        focusObservers.append(center.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.engine.setFocused(focused: false) }
        })
    }

    /// Tells the engine how long the computer has not been touched, so the person shows as away
    /// after a while without it, also while another program is in front.
    private func observeIdle() {
        let anyInput = CGEventType(rawValue: ~0)!
        let say = { [weak self] in
            self?.engine.setIdle(seconds: CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput))
        }
        say()
        let timer = Timer(timeInterval: 30, repeats: true) { _ in say() }
        idleTimer = timer
        timer.tolerance = 5
        RunLoop.main.add(timer, forMode: .common)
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
            if !unread || rows[i].isNew {
                engine.open(channel: rows[i].id)
                return
            }
        }
    }

    /// The column at the right: someone's profile, a thread, or the assistant beside the
    /// conversation.
    var sideOpen: Bool { profileOpen || thread != nil || assistant.place == .beside }

    /// The open conversation is in the main pane, not a list or the assistant in its place.
    var conversationInMain: Bool { !assistantInMain && sidebar.showing == .conversation }

    var assistantInMain: Bool { assistant.place == .chat || assistant.place == .all }

    static let threadsTag = "list:threads"
    static let savedTag = "list:saved"
    static let assistantNew = "assistant:new"
    static let assistantAll = "assistant:all"

    /// The sidebar's tag of the assistant (none) or of one of its chats.
    nonisolated static func assistantTag(_ chat: String?) -> String { chat.map { "assistant:chat:\($0)" } ?? "assistant" }

    /// What the sidebar shows selected.
    var selection: String? {
        switch assistant.place {
        case .chat: return assistant.chat.id.map { Self.assistantTag($0) } ?? Self.assistantNew
        case .all: return Self.assistantAll
        case .hidden, .beside:
            switch sidebar.showing {
            case .threads: return Self.threadsTag
            case .saved: return Self.savedTag
            case .conversation: return sidebar.selected
            }
        }
    }

    func select(_ tag: String) {
        if tag == Self.threadsTag { engine.show(showing: .threads) }
        else if tag == Self.savedTag { engine.show(showing: .saved) }
        else if tag == Self.assistantNew { engine.newAssistantChat() }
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

extension ShapeStyle where Self == Color {
    /// What messages are read and written on. The system's own background takes on the colour of
    /// the desktop picture in dark mode, which greys it under the text; this one does not.
    static var page: Color { Color(nsColor: .textBackgroundColor) }
}

extension MessageView {
    var pending: Bool {
        if case .delivered = delivery { return false }
        return true
    }
}
