import AuthenticationServices
import Observation
import SwiftUI
import UIKit

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    /// Calls run in the app; otherwise a meeting opens at its link in the browser.
    let callsHere: Bool
    @ObservationIgnored private let bridge = Bridge()
    @ObservationIgnored private var signInSession: ASWebAuthenticationSession?
    @ObservationIgnored private let anchor = Anchor()

    var account: AccountView
    var home: HomeView
    var room: RoomView?
    var entering: EnterView?
    var meeting: MeetingView?
    var notice: String?
    @ObservationIgnored private var noticeSerial = 0

    /// The meeting open in the detail.
    var selected: String?
    var showsCall = false
    var showsNew = false
    var showsJoin = false

    init() {
        demo = Host.demo
        engine = Host.engine(demo: demo)
        callsHere = engine.meetingsHere()
        account = engine.account()
        home = engine.home()
        room = engine.room()
        entering = engine.entering()
        meeting = engine.meeting()
        bridge.model = self
        engine.listen(listener: bridge)
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                let wasReady = account.phase == .ready
                assign(\.account, engine.account())
                if account.phase == .ready && !wasReady && !demo {
                    Host.relaxKeychain()
                    Push.shared.start(self)
                }
            case .home:
                assign(\.home, engine.home())
            case .room:
                let now = engine.room()
                assign(\.room, now)
                if selected != now?.key { selected = now?.key }
            case .entering:
                assign(\.entering, engine.entering())
            case .meeting:
                let before = meeting
                let had = before != nil
                let now = engine.meeting()
                assign(\.meeting, now)
                if let now, let before, now.handsRaised > before.handsRaised { HandSound.play() }
                CallAudio.shared.follow(now)
                Camera.shared.follow(now, engine: engine)
                if now != nil && !had { showsCall = true }
                if now == nil { showsCall = false }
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
            try? await Task.sleep(for: .seconds(4))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    // MARK: Meetings

    func open(_ key: String?) {
        if let key {
            if key != room?.key { engine.open(key: key) }
        } else if room != nil {
            engine.close()
        }
    }

    /// Goes into a meeting's call, or back to the call when the person is in it already.
    func join(_ key: String) {
        engine.startMeeting(key: key)
        if meeting != nil { showsCall = true }
    }

    var workspaces: [WorkspaceView] { account.workspaces.filter { $0.state == .ready } }

    var multipleWorkspaces: Bool { account.workspaces.filter { $0.state != .unavailable }.count > 1 }

    func workspaceName(_ id: String) -> String {
        account.workspaces.first { $0.id == id }?.name ?? id
    }

    var live: [MeetingRowView] { home.meetings.filter(\.live) }

    var others: [MeetingRowView] { home.meetings.filter { !$0.live } }

    // MARK: Lifecycle

    func cameToFront() {
        engine.wake()
        if !demo { Host.relaxKeychain() }
    }

    // MARK: Sign-in

    func signIn() {
        guard !demo, let address = engine.signInUrl(redirect: "openbase://openmeet/signed-in"), let url = URL(string: address) else { return }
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
            guard let link = URL(string: url) else { return }
            MainActor.assumeIsolated { UIApplication.shared.open(link) }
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

extension Date {
    init(seconds: Int64) { self.init(timeIntervalSince1970: TimeInterval(seconds)) }
}

extension Color {
    /// `0xRRGGBB` as the engine gives colors.
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

/// When a meeting is, as the lists and the detail show it.
func whenText(start: Int64, end: Int64, allDay: Bool = false) -> String {
    let from = Date(seconds: start)
    if allDay { return from.formatted(date: .abbreviated, time: .omitted) }
    let to = Date(seconds: end)
    let day = Calendar.current.isDateInToday(from) ? L("Today") : Calendar.current.isDateInTomorrow(from) ? L("Tomorrow") : from.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    return L("%1$@, %2$@", day, from.formatted(date: .omitted, time: .shortened) + " – " + to.formatted(date: .omitted, time: .shortened))
}
