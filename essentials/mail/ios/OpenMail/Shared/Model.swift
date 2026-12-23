import AuthenticationServices
import Observation
import SwiftUI
#if os(iOS)
import UIKit
import UserNotifications
#else
import AppKit
#endif

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    @ObservationIgnored private let bridge = Bridge()
    @ObservationIgnored private var signInSession: ASWebAuthenticationSession?
    @ObservationIgnored private let anchor = Anchor()

    var account: AccountView
    var mailboxes: MailboxesView
    var list: ListView
    var message: MessageView?
    var suggestions: [SuggestionView] = []
    var settings: SettingsView
    /// The Drive folder picker, while something of the open mail is saved to Drive.
    var drive: DriveView?
    /// What the Drive folder picker saves.
    var driveItem: DriveItem?
    var notice: Notice?
    var pendingDeletion: [MessageRef] = []
    @ObservationIgnored private var noticeSerial = 0

    /// The list in the sidebar's selection; it follows what the engine shows.
    var place: Place? = .allInboxes
    /// The mail open in the reader.
    var selected: MessageRef?
    var composing: ComposeDraft?
    var preview: URL?
    var active = true

    init() {
        demo = Host.demo
        engine = Host.engine(demo: demo)
        account = engine.account()
        mailboxes = engine.mailboxes()
        list = engine.list()
        message = engine.message()
        settings = engine.settings()
        bridge.model = self
        engine.listen(listener: bridge)
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                let wasReady = account.phase == .ready
                assign(\.account, engine.account())
                updateBadge()
                #if os(iOS)
                if account.phase == .ready && !wasReady && !demo {
                    Host.relaxKeychain()
                    Push.shared.start(self)
                }
                #else
                _ = wasReady
                #endif
            case .mailboxes:
                assign(\.mailboxes, engine.mailboxes())
            case .list:
                let now = engine.list()
                assign(\.list, now)
                if place != now.place { place = now.place }
            case .message:
                let now = engine.message()
                assign(\.message, now)
                if selected != now?.reference { selected = now?.reference }
            case .notice:
                if let feedback = engine.takeFeedback() { say(feedback.text, undoMove: feedback.undoMove) }
            case .suggestions:
                assign(\.suggestions, engine.suggestions())
            case .compose:
                if let draft = engine.takeCompose() { composing = draft }
            case .settings:
                assign(\.settings, engine.settings())
            case .drive:
                assign(\.drive, engine.drive())
            }
        }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    /// The unread mail of every inbox on the app's icon, also of the workspaces not shown.
    private func updateBadge() {
        guard !demo else { return }
        let unread = account.workspaces.reduce(0) { $0 + Int($1.unread) }
        #if os(iOS)
        UNUserNotificationCenter.current().setBadgeCount(unread)
        #else
        NSApp.dockTile.badgeLabel = unread > 0 ? String(unread) : nil
        #endif
    }

    // MARK: Workspaces

    /// The workspaces Mail can show.
    var workspaces: [WorkspaceView] { account.workspaces.filter { $0.state != .unavailable } }

    /// The workspace in front, whose mail alone shows; none while the mail of all does.
    var workspace: WorkspaceView? { workspaces.first { $0.id == account.current } }

    /// Unread mail in the workspaces not shown.
    var unreadElsewhere: Int {
        guard let workspace else { return 0 }
        return workspaces.filter { $0.id != workspace.id }.reduce(0) { $0 + Int($1.unread) }
    }

    func say(_ text: String, unsend: String? = nil, seconds: Double = 4, undoMove: UInt64? = nil) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = Notice(text: text, unsend: unsend, undoMove: undoMove) }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    // MARK: Sending

    /// Sends what the composer holds; while it waits to go out, the notice can take it back.
    func send(session: String, mail: OutgoingMail) {
        let key = engine.sendMail(session: session, mail: mail)
        let wait = settings.undoSeconds
        if wait > 0 { say(L("Sending …"), unsend: key, seconds: Double(wait)) }
    }

    func unsend(_ key: String) {
        withAnimation(.snappy) { notice = nil }
        engine.unsend(key: key)
    }

    // MARK: Lists and mail

    func show(_ place: Place) {
        guard place != list.place else { return }
        selected = nil
        engine.show(place: place)
    }

    /// Opens a mail in the reader; a draft opens in the composer instead.
    func open(_ reference: MessageRef?) {
        if let reference {
            if list.items.contains(where: { $0.draft && $0.reference == reference }) {
                selected = message?.reference
                engine.openDraft(reference: reference)
            } else if reference != message?.reference {
                engine.open(reference: reference)
            }
        } else if message != nil {
            engine.closeMessage()
        }
    }

    func compose(_ mode: ComposeMode) {
        composing = engine.compose(mode: mode)
    }

    func write(to address: String) {
        composing = engine.composeTo(address: address)
    }

    /// Where the open mail's conversation stands in the list, and its neighbours.
    var position: (index: Int, count: Int)? {
        guard let reference = message?.reference,
              let index = list.items.firstIndex(where: { $0.members.contains(reference) }) else { return nil }
        return (index, list.items.count)
    }

    /// Opens the conversation above (-1) or below (+1) the open one in the list.
    func step(_ by: Int) {
        guard let position else { return }
        let next = position.index + by
        guard list.items.indices.contains(next) else { return }
        let row = list.items[next]
        if row.draft { return }
        selected = row.reference
    }

    // MARK: The open mail

    func saveToDrive(_ item: DriveItem) {
        driveItem = item
        engine.browseDrive(folder: nil)
    }

    func trash(_ references: [MessageRef]) {
        if engine.needsConfirmation(references: references) {
            pendingDeletion = references
        } else {
            engine.moveToTrash(references: references)
        }
    }

    func act(_ action: MailAction) {
        guard let message else { return }
        let references = [message.reference]
        switch action {
        case .reply: compose(.reply)
        case .replyAll: compose(.replyAll)
        case .forward: compose(.forward)
        case .archive: engine.archive(references: references)
        case .trash: trash(references)
        case .unread: engine.setSeen(references: references, seen: false)
        case .flag: engine.setFlagged(references: references, flagged: !message.flagged)
        case .spam: message.role == .junk ? engine.moveToInbox(references: references) : engine.reportSpam(references: references)
        }
    }

    /// The sender the composer may choose from, with the one of the draft first.
    var senders: [SenderView] { engine.senders() }

    /// Which account and workspace a mail lies in, for the lists and the reader that join several
    /// accounts; the engine's `text` stands when the mailboxes don't know the account yet.
    func origin(of reference: MessageRef, text: String) -> MailOrigin? {
        guard !text.isEmpty else { return nil }
        let sections = mailboxes.sections
        guard let index = sections.firstIndex(where: { $0.workspace == reference.workspace }) else { return MailOrigin(text: text) }
        let section = sections[index]
        let account = reference.mailbox.split(separator: ":").first.map(String.init)
        guard let owner = section.accounts.first(where: { a in a.folders.contains { $0.id == reference.mailbox } })
            ?? section.accounts.first(where: { $0.id == account }) else { return MailOrigin(text: text) }
        guard sections.count > 1 else { return MailOrigin(text: owner.name) }
        return MailOrigin(text: owner.name, workspace: section.name, tint: MailOrigin.tints[index % MailOrigin.tints.count])
    }

    func origin(of row: MailRow) -> MailOrigin? { origin(of: row.reference, text: row.origin) }

    func folder(of reference: MessageRef) -> FolderView? {
        mailboxes.sections.first { $0.workspace == reference.workspace }?.accounts
            .lazy.compactMap { account in account.folders.first { $0.id == reference.mailbox } }.first
    }

    /// The folders of the mail's account the person can move it to.
    func folders(of reference: MessageRef) -> [FolderView] {
        let account = reference.mailbox.split(separator: ":").first.map(String.init)
        let accounts = mailboxes.sections.first { $0.workspace == reference.workspace }?.accounts ?? []
        let owner = accounts.first { a in a.folders.contains { $0.id == reference.mailbox } }
            ?? accounts.first { $0.id == account }
        return (owner?.folders ?? []).filter { $0.id != reference.mailbox && $0.role != .drafts && $0.role != .trash }
    }

    /// The signature block below what is written from a workspace, as the engine starts it.
    func signatureBlock(_ workspace: String?) -> String {
        let signature = settings.workspaces.first { $0.workspace == workspace }?.signature.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return signature.isEmpty ? "" : "\n\n-- \n\(signature)"
    }

    // MARK: Lifecycle

    func cameToFront() {
        active = true
        engine.wake()
        #if os(iOS)
        if !demo { Host.relaxKeychain() }
        #endif
    }

    func wentToBack() {
        active = false
        engine.flush()
    }

    // MARK: Sign-in

    private static let redirect = "openbase://openmail/signed-in"

    func signIn() {
        guard !demo, let address = engine.signInUrl(redirect: Self.redirect) else { return }
        openSignInSheet(address) { [engine] in engine.cancelSignIn() }
    }

    /// Signs in to one more workspace; the others stay, also when the sheet is closed.
    func addWorkspace() {
        guard !demo, let address = engine.addWorkspaceUrl(redirect: Self.redirect) else { return }
        openSignInSheet(address) {}
    }

    private func openSignInSheet(_ address: String, cancelled: @escaping () -> Void) {
        guard signInSession == nil, let url = URL(string: address) else { return }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "openbase") { [weak self] callback, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.signInSession = nil
                if let callback, self.engine.finishSignIn(callback: callback.absoluteString) { return }
                cancelled()
            }
        }
        session.presentationContextProvider = anchor
        session.prefersEphemeralWebBrowserSession = false
        signInSession = session
        if !session.start() {
            signInSession = nil
            cancelled()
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
            #if os(iOS)
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first.map { UIWindow(windowScene: $0) } ?? UIWindow()
            #else
            return NSApp.keyWindow ?? NSApp.windows.first ?? NSWindow()
            #endif
        }
    }
}

struct Notice: Equatable {
    let text: String
    /// The key of a sent mail the notice can still take back.
    var unsend: String?
    var undoMove: UInt64?
}

enum MailAction {
    case reply, replyAll, forward, archive, trash, unread, flag, spam
}

extension ComposeDraft: Identifiable {
    public var id: String {
        let ref = draft ?? reply
        return "\(mode)-\(ref.map { "\($0.workspace)/\($0.mailbox)/\($0.uid)" } ?? "new")"
    }
}

extension MessageRef: Identifiable {
    public var id: String { "\(workspace)/\(mailbox)/\(uid)" }
}

extension Date {
    init(seconds: Int64) { self.init(timeIntervalSince1970: TimeInterval(seconds)) }
}

/// Today the time, this week the weekday, otherwise the date, as Mail shows it.
func shortDate(_ seconds: Int64) -> String {
    let date = Date(seconds: seconds)
    let calendar = Calendar.current
    if calendar.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
    if calendar.isDateInYesterday(date) { return L("Yesterday") }
    if let days = calendar.dateComponents([.day], from: date, to: .now).day, days < 7 { return date.formatted(.dateTime.weekday(.wide)) }
    return date.formatted(date: .numeric, time: .omitted)
}
