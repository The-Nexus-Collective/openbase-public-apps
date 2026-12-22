import AuthenticationServices
import AVFoundation
import Observation
import SwiftUI
#if os(iOS)
import UIKit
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
    /// The meeting the notice says is deleted, while it can still come back.
    var removed: String?
    @ObservationIgnored private var noticeSerial = 0

    /// The meeting open in the detail.
    var selected: String?
    var chatDraft = ""
    var showsCall = false
    var showsNew = false
    var showsJoin = false
    var planning: Planning?
    var joinError: String?
    #if os(iOS)
    var permissionProblem: String?
    #endif
    /// The workspace whose meetings show alone; nil shows those of every workspace. Only the
    /// Mac's rail sets it.
    var onlyWorkspace: String? = UserDefaults.standard.string(forKey: "workspace") {
        didSet { UserDefaults.standard.set(onlyWorkspace, forKey: "workspace") }
    }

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
                #if os(iOS)
                let wasReady = account.phase == .ready
                assign(\.account, engine.account())
                if account.phase == .ready && !wasReady && !demo {
                    Host.relaxKeychain()
                    Push.shared.start(self)
                }
                #else
                assign(\.account, engine.account())
                #endif
            case .home:
                assign(\.home, engine.home())
            case .room:
                let now = engine.room()
                assign(\.room, now)
                if selected != now?.key { selected = now?.key }
            case .entering:
                assign(\.entering, engine.entering())
                if showsJoin, (entering != nil && entering?.state != .asking) || engine.meeting() != nil {
                    showsJoin = false
                }
            case .meeting:
                let before = meeting
                let had = before != nil
                let now = engine.meeting()
                if before?.session != now?.session || now?.phase == .ended { chatDraft = "" }
                assign(\.meeting, now)
                if let now, let before, now.handsRaised > before.handsRaised { HandSound.play() }
                #if os(iOS)
                CallAudio.shared.follow(now)
                Camera.shared.follow(now, engine: engine)
                if let now, now.phase == .ended, !showsCall {
                    if before?.phase != .ended, let why = now.ended { say(why) }
                    engine.leaveMeeting()
                }
                #else
                CallDesk.shared.follow(now, model: self)
                if !demo { Camera.shared.follow(now, engine: engine) }
                #endif
                if now != nil && !had { showsCall = true }
                if now == nil { showsCall = false }
            case .notice:
                let removed = engine.takeRemoved()
                if let text = engine.takeNotice() {
                    if showsJoin { joinError = text } else { say(text, removed: removed) }
                }
            }
        }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    func say(_ text: String, removed: String? = nil) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) {
            notice = text
            self.removed = removed
        }
        Task { @MainActor in
            // Long enough to reach the button that brings a deleted meeting back.
            try? await Task.sleep(for: .seconds(removed == nil ? 4 : 8))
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

    func joinLabel(_ key: String) -> String {
        if let meeting, meeting.roomKey == key, meeting.running { return L("Return to call") }
        return L("Join")
    }

    /// Goes into a meeting's call, or back to the call when the person is in it already.
    func join(_ key: String) {
        #if os(macOS)
        if meeting?.roomKey == key && meeting?.phase != .ended {
            CallDesk.shared.front()
            return
        }
        #endif
        engine.startMeeting(key: key)
        if meeting != nil { showsCall = true }
    }

    /// Goes into the call with what the person chose. The system asks for the microphone first,
    /// so a refusal is told rather than leaving the others hearing nothing.
    /// The Mac names the microphone and speaker the person picked; nil leaves the system's.
    func enterCall(microphone: Bool, camera: Bool, microphoneDevice: String? = nil, speakerDevice: String? = nil) {
        let session = meeting?.session
        Task { @MainActor in
            var allowed = true
            if microphone && !demo { allowed = await AVCaptureDevice.requestAccess(for: .audio) }
            guard meeting?.session == session, meeting?.phase == .prejoin else { return }
            if microphone && !allowed {
                #if os(iOS)
                permissionProblem = L("Microphone access is off. Allow it in Settings to unmute.")
                #else
                say(L("Without access to the microphone the others cannot hear you. Allow it in the system's privacy settings."))
                #endif
            }
            engine.joinMeeting(choice: JoinChoice(microphone: microphone && allowed, camera: camera, microphoneDevice: microphoneDevice, speakerDevice: speakerDevice))
        }
    }

    var workspaces: [WorkspaceView] { account.workspaces.filter { $0.state == .ready } }

    /// `onlyWorkspace` while the account still has it; nil when every workspace shows.
    var shownWorkspace: String? {
        guard let id = onlyWorkspace, workspaces.contains(where: { $0.id == id }) else { return nil }
        return id
    }

    private func shows(_ workspace: String) -> Bool { shownWorkspace.map { $0 == workspace } ?? true }

    var multipleWorkspaces: Bool { account.workspaces.filter { $0.state != .unavailable }.count > 1 }

    func workspaceName(_ id: String) -> String {
        account.workspaces.first { $0.id == id }?.name ?? id
    }

    var live: [MeetingRowView] { home.meetings.filter { $0.live && shows($0.workspace) } }

    var others: [MeetingRowView] { home.meetings.filter { !$0.live && shows($0.workspace) } }

    var upcoming: [UpcomingView] { home.upcoming.filter { shows($0.workspace) } }

    // MARK: Lifecycle

    func cameToFront() {
        engine.wake()
        #if os(iOS)
        if !demo { Host.relaxKeychain() }
        #endif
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
            MainActor.assumeIsolated { Platform.open(link) }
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

    /// Buttons filled with the brand green carry white text: this shade stays readable in light
    /// and dark, where the accent itself turns light.
    static let action = Color(rgb: 0x15803D)
}

/// When a meeting is, as the lists and the detail show it.
func whenText(start: Int64, end: Int64, allDay: Bool = false) -> String {
    let from = Date(seconds: start)
    if allDay { return from.formatted(date: .abbreviated, time: .omitted) }
    let to = Date(seconds: end)
    let day = Calendar.current.isDateInToday(from) ? L("Today") : Calendar.current.isDateInTomorrow(from) ? L("Tomorrow") : from.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    return L("%1$@, %2$@", day, from.formatted(date: .omitted, time: .shortened) + " – " + to.formatted(date: .omitted, time: .shortened))
}
