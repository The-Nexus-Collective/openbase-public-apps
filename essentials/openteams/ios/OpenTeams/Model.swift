import AuthenticationServices
import Observation
import SwiftUI
import UIKit
import UserNotifications

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed. The
/// engine boots before the first frame: a known account, its last conversation and its messages
/// are there when the app draws for the first time.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    @ObservationIgnored private let bridge = Bridge()
    @ObservationIgnored private var signInSession: ASWebAuthenticationSession?
    @ObservationIgnored private let anchor = Anchor()

    var account: AccountView
    var sidebar: SidebarView
    var conversation: ConversationView?
    var thread: ConversationView?
    var search: SearchView
    /// The person's notifications in the workspace in front: Slack's Activity.
    var activity: ActivityView
    var threads: ThreadsView
    var saved: SavedView
    /// The call the person is in or going into: a huddle or a meeting.
    let call: CallModel
    /// The person's assistant: where it shows, its chats, the one open.
    var assistant: AssistantView
    /// A huddle ringing the person: a card above everything with a ring until it is gone.
    var ring: RingView?
    var browse: [BrowseView] = []
    var found: [PersonView] = []
    /// Whose profile is open, as the engine knows them now.
    var profile: ProfileView?
    /// Who reacted to a message, after a long press on one of its reactions.
    var reacted: Reacted?
    /// A finger is on a reaction: its long press opens `reacted`, so the message's own menu
    /// must not open over it.
    @ObservationIgnored var pressingReaction = false
    /// "Set status" is open.
    var editingStatus = false
    /// Catch up's stack of unread conversations is open.
    var catchingUp = false
    var notice: String?
    @ObservationIgnored var noticeSerial = 0
    var searching = false
    var demoPaused = false {
        didSet { engine.pauseDemo(paused: demoPaused) }
    }
    /// A message from another conversation, shown at the top while the app is in front.
    var banner: AlertView?
    @ObservationIgnored var bannerSerial = 0
    /// A conversation opened from outside the lists (a banner, a push, a search hit); the iPhone
    /// shows it in its tab. The serial tells opening the same conversation twice apart.
    var shown: Shown?
    @ObservationIgnored private var shownSerial = 0
    /// A push or a new direct conversation was opened; the conversation the engine selects next
    /// is the one to show.
    @ObservationIgnored var awaitingPush = false

    struct Shown: Equatable {
        let channel: String
        let serial: Int
    }

    /// A file of a message, opened in the system's preview.
    var preview: URL?
    /// The image shown over the screen, until closed.
    var viewing: ImageViewing?
    var active = true
    /// Unsent text per conversation, so leaving a conversation keeps what the person had begun.
    @ObservationIgnored var drafts: [String: Draft] = [:]

    struct Draft {
        var text: String
        var mentions: [String: PersonView]
    }

    init() {
        demo = Host.demo
        engine = Host.engine(demo: demo)
        account = engine.account()
        sidebar = engine.sidebar()
        conversation = engine.conversation()
        thread = engine.thread()
        search = engine.searchResults()
        activity = engine.activity()
        threads = engine.threads()
        saved = engine.saved()
        assistant = engine.assistant()
        call = CallModel(engine: engine)
        call.app = self
        bridge.model = self
        engine.listen(listener: bridge)
        if !demo { Uploads.shared.attach(engine) }
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                let wasReady = account.phase == .ready
                assign(\.account, engine.account())
                updateBadge()
                if account.phase == .ready && !wasReady && !demo {
                    Host.relaxKeychain()
                    Push.shared.start(self)
                }
            case .sidebar:
                let before = sidebar
                assign(\.sidebar, engine.sidebar())
                if let now = sidebar.selected, sidebar.opened > before.opened || awaitingPush && now != before.selected {
                    awaitingPush = false
                    show(channel: now)
                }
            case .conversation: assign(\.conversation, engine.conversation())
            case .thread: assign(\.thread, engine.thread())
            case .search: assign(\.search, engine.searchResults())
            case .browse: assign(\.browse, engine.browseResults())
            case .people:
                assign(\.found, engine.foundPeople())
                if let shown = profile, let now = engine.profile(person: shown.person.id) { assign(\.profile, now) }
            case .notice:
                if let text = engine.takeNotice() { say(text) }
            case .alert:
                let alerts = engine.takeAlerts()
                if active, let last = alerts.last { show(last) }
            case .meeting:
                call.refresh(engine.meeting())
                Calls.shared.meetingChanged(call.view)
            case .assistant:
                assign(\.assistant, engine.assistant())
                if let draft = engine.takeAssistantDraft() { put(draft) }
            case .activity: assign(\.activity, engine.activity())
            case .threads: assign(\.threads, engine.threads())
            case .saved: assign(\.saved, engine.saved())
            case .ring: ringChanged()
            }
        }
    }

    /// A message the assistant wrote goes into the composer it is for. Over the conversation the
    /// assistant steps aside, so the person sees the draft and sends it themselves.
    private func put(_ draft: AssistantDraft) {
        NotificationCenter.default.post(name: .assistantDraft, object: draft)
        if assistant.place == .beside && !draft.thread { engine.closeAssistant() }
    }

    // MARK: Assistant

    /// The route of the assistant's screen on a navigation stack, beside the conversations' ids.
    static let assistantRoute = "assistant:"

    /// The assistant has the main screen, a chat or every chat: the layouts show its screen then.
    var assistantInMain: Bool { assistant.place == .chat || assistant.place == .all }

    /// The assistant over the open conversation, while it sees what is open there.
    var assistantBeside: Bool {
        get { assistant.place == .beside }
        set { if !newValue && assistant.place == .beside { engine.closeAssistant() } }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    private func updateBadge() {
        guard !demo else { return }
        let total = account.workspaces.reduce(0) { $0 + Int($1.attention) }
        UNUserNotificationCenter.current().setBadgeCount(total)
    }

    /// Opens the profile of someone the workspace knows and has the engine read them again, so
    /// it shows their status of now.
    func showProfile(_ person: String) {
        guard let known = engine.profile(person: person) else { return }
        profile = known
        engine.showProfile(person: person)
    }

    /// Leaves the profile for the direct conversation with them: the one there is, or the new
    /// one once the engine has it.
    func message(_ person: String) {
        profile = nil
        if let row = rows.first(where: { $0.kind == .direct && $0.person?.id == person }) {
            engine.open(channel: row.id)
            show(channel: row.id)
        } else {
            engine.openDirect(people: [person])
        }
    }

    func say(_ text: String) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = text }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(4))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    private func show(_ alert: AlertView) {
        guard call.view == nil, !searching, !catchingUp, ring == nil else { return }
        bannerSerial += 1
        let serial = bannerSerial
        Haptics.tap()
        withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { banner = alert }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(4))
            if self.bannerSerial == serial { withAnimation(.snappy) { self.banner = nil } }
        }
    }

    func show(channel: String) {
        shownSerial += 1
        shown = Shown(channel: channel, serial: shownSerial)
    }

    func openBanner() {
        guard let banner else { return }
        engine.openAlert(alert: banner)
        show(channel: banner.channel)
        withAnimation(.snappy) { self.banner = nil }
    }

    // MARK: Lifecycle

    /// The engine's ring, unless the phone rings it as a call already: then the call screen is
    /// the ring.
    func ringChanged() {
        let next = engine.ring()
        Calls.shared.ringChanged(next)
        let shown = next.flatMap { Calls.shared.covers(workspace: $0.workspace, channel: $0.channel) ? nil : $0 }
        assign(\.ring, shown)
        if shown != nil { Ringtone.shared.start(inCall: call.view != nil) } else { Ringtone.shared.stop() }
    }

    func cameToFront() {
        active = true
        engine.wake()
        engine.setFocused(focused: true)
        if !demo { Host.relaxKeychain() }
    }

    func wentToBack() {
        active = false
        engine.setFocused(focused: false)
    }

    // MARK: Sign-in

    func signIn() {
        guard !demo, let address = engine.signInUrl(redirect: Self.signedInAddress), let url = URL(string: address) else {
            engine.signIn()
            return
        }
        openSignInSheet(url)
    }

    /// Signs in one more account, whose workspaces join the ones there are.
    func addWorkspace() {
        guard !demo, let address = engine.addWorkspaceUrl(redirect: Self.signedInAddress), let url = URL(string: address) else { return }
        openSignInSheet(url)
    }

    private static let signedInAddress = "openbase://openteams/signed-in"

    private func openSignInSheet(_ url: URL) {
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "openbase") { [weak self] callback, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.signInSession = nil
                if let callback, self.engine.finishSignIn(callback: callback.absoluteString) { return }
                self.engine.cancelSignIn()
            }
        }
        session.presentationContextProvider = anchor
        session.prefersEphemeralWebBrowserSession = false
        signInSession = session
        if !session.start() {
            signInSession = nil
            engine.cancelSignIn()
        }
    }

    // MARK: Conversations

    /// The conversations of the sidebar in its order.
    var rows: [RowView] {
        var seen = Set<String>()
        return sidebar.sections.flatMap(\.rows).filter { seen.insert($0.id).inserted }
    }

    var threadOpen: Bool {
        get { thread != nil && sidebar.showing == .conversation }
        set { if !newValue && thread != nil && sidebar.showing == .conversation { engine.closeThread() } }
    }

    /// The thread opened from Threads or Saved, over that list and not over the conversation behind it.
    var listThreadOpen: Bool {
        get { thread != nil && sidebar.showing != .conversation }
        set { if !newValue && thread != nil && sidebar.showing != .conversation { engine.closeThread() } }
    }

    static let threadsRoute = "list:threads"
    static let savedRoute = "list:saved"

    /// What a route of the lists shows: Threads, Saved, or a conversation.
    static func showing(_ route: String?) -> Showing {
        switch route {
        case threadsRoute: .threads
        case savedRoute: .saved
        default: .conversation
        }
    }

    /// What the engine shows in the main pane, as a route.
    var shownRoute: String? {
        switch sidebar.showing {
        case .threads: Self.threadsRoute
        case .saved: Self.savedRoute
        case .conversation: sidebar.selected
        }
    }

    func openFile(_ path: String) {
        preview = URL(fileURLWithPath: path)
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
            if let url = URL(string: url) { UIApplication.shared.open(url) }
        }
    }

    func openFile(path: String) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.openFile(path) }
        }
    }
}

/// The window the sign-in sheet shows over.
final class Anchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first.map { UIWindow(windowScene: $0) } ?? UIWindow()
        }
    }
}

@MainActor
/// A message's reactions as they were at the long press, and the one pressed.
struct Reacted: Identifiable {
    let message: String
    let reactions: [ReactionView]
    let selected: String
    var id: String { message }
}

enum Haptics {
    private static let light = UIImpactFeedbackGenerator(style: .light)
    private static let selection = UISelectionFeedbackGenerator()

    static func tap() { light.impactOccurred() }
    static func pick() { selection.selectionChanged() }
}

extension MessageView {
    var plain: String { spans.map { $0.kind == .break ? "\n" : $0.text }.joined() }

    var pending: Bool {
        if case .delivered = delivery { return false }
        return true
    }
}

extension ConversationView {
    var direct: Bool { kind == .direct || kind == .group }
    /// The name in words: `#name` for a public channel; a private one is drawn with its lock
    /// (`headingText`), so it is the bare name here.
    var heading: String { direct || kind == .private ? title : "#\(title)" }
    /// The name as drawn in titles: a private channel shows its lock, as the lists do.
    var headingText: Text {
        kind == .private ? Text("\(Image(systemName: "lock.fill")) \(Text(verbatim: title))") : Text(verbatim: heading)
    }
}
