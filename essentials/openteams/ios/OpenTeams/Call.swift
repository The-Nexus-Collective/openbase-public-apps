import AVFoundation
import Observation
import SwiftUI
import UIKit

enum CallLayout: String, CaseIterable, Identifiable {
    case gallery, speaker
    var id: String { rawValue }
    var title: String { self == .gallery ? L("Gallery") : L("Speaker view") }
    var symbol: String { self == .gallery ? "square.grid.2x2" : "rectangle.inset.topright.filled" }
}

enum CallPanel: String, Identifiable {
    case chat, people
    var id: String { rawValue }
}

/// The call the person is in or going into, a huddle or a meeting: the screen over the app, the
/// bar above it while they read elsewhere, and the phone's camera and sound following the engine.
/// The engine runs the call itself (LiveKit's WebRTC); sharing the screen is left out on the phone.
@Observable
@MainActor
final class CallModel {
    let engine: Engine
    let camera = Camera()
    @ObservationIgnored weak var app: AppModel?

    var view: MeetingView?
    /// The call fills the screen; otherwise a bar above the app shows it.
    var open = false
    var panel: CallPanel?
    var layout = CallLayout(rawValue: UserDefaults.standard.string(forKey: "meetingLayout") ?? "") ?? .gallery {
        didSet { UserDefaults.standard.set(layout.rawValue, forKey: "meetingLayout") }
    }
    var blur = UserDefaults.standard.bool(forKey: "meetingBlur") {
        didSet {
            UserDefaults.standard.set(blur, forKey: "meetingBlur")
            camera.blur = blur
        }
    }
    var front = UserDefaults.standard.object(forKey: "meetingFrontCamera") as? Bool ?? true {
        didSet {
            UserDefaults.standard.set(front, forKey: "meetingFrontCamera")
            restartCamera()
        }
    }
    /// What the person chose before going in.
    var microphone = true
    var cameraOn = UserDefaults.standard.bool(forKey: "meetingCamera")
    /// The camera could not start (no permission or none there).
    var cameraProblem = false
    /// The own tile shows the camera.
    var cameraLive = false
    /// The sound comes from the loudspeaker, not the earpiece.
    var loudspeaker = true

    @ObservationIgnored private var inviting = false
    @ObservationIgnored private var cameraWanted = false
    @ObservationIgnored private var cameraTask: Task<Void, Never>?
    @ObservationIgnored private var audioOn = false

    init(engine: Engine) {
        self.engine = engine
        camera.blur = blur
    }

    var isIn: Bool { view.map { $0.phase == .live || $0.phase == .reconnecting } ?? false }

    func refresh(_ next: MeetingView?) {
        let was = view
        if view != next { view = next }
        audio(next)
        if let next, let was, next.handsRaised > was.handsRaised { HandSound.play() }
        guard let next else {
            open = false
            panel = nil
            inviting = false
            setCamera(false, publish: false)
            return
        }
        if was == nil {
            open = true
            loudspeaker = true
            // A huddle is heard and not seen until the person turns the camera on; a meeting starts as the last one went in.
            cameraOn = !next.huddle && UserDefaults.standard.bool(forKey: "meetingCamera")
        }
        if inviting, let link = next.guestLink {
            inviting = false
            UIPasteboard.general.string = link
            app?.say(L("The guest link is copied – whoever opens it waits until you let them in."))
        }
        follow(next)
    }

    func join() {
        Task { @MainActor in
            var allowed = true
            if app?.demo != true { allowed = await AVAudioApplication.requestRecordPermission() }
            if microphone && !allowed {
                app?.say(L("Without access to the microphone the others cannot hear you – allow it in Settings under OpenTeams."))
            }
            if view?.huddle != true { UserDefaults.standard.set(cameraOn, forKey: "meetingCamera") }
            engine.joinMeeting(choice: JoinChoice(
                microphone: microphone && allowed, camera: cameraOn && !cameraProblem,
                microphoneDevice: nil, speakerDevice: nil))
        }
    }

    func invite() {
        if let link = view?.guestLink {
            UIPasteboard.general.string = link
            app?.say(L("The guest link is copied."))
        } else {
            inviting = true
            engine.meetingInvite()
        }
    }

    /// A huddle's chat is the thread of its line in the conversation, as in Slack: the call goes
    /// to the bar above the app and the thread opens, and what is written stays in the
    /// conversation after the call. A meeting's chat is its panel.
    func chat() {
        guard let view, view.huddle, let channel = view.channel else {
            panel = .chat
            return
        }
        open = false
        engine.openHuddleThread()
        app?.show(channel: channel)
    }

    func toggleMicrophone() {
        guard let view, isIn else { return }
        engine.meetingMicrophone(on: !view.microphone)
    }

    func toggleCamera() {
        guard let view, isIn else { return }
        engine.meetingCamera(on: !view.camera)
    }

    func toggleHand() {
        guard let view, isIn else { return }
        engine.meetingHand(raised: !view.hand)
    }

    func toggleCaptions() {
        guard let view, isIn else { return }
        engine.meetingCaptions(on: !view.captions)
    }

    func toggleLoudspeaker() {
        loudspeaker.toggle()
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(loudspeaker ? .speaker : .none)
    }

    func leave() {
        engine.leaveMeeting()
    }

    // MARK: Following the engine

    /// The phone's sound while a call runs: speech in and out, Bluetooth and the loudspeaker
    /// allowed, and kept going when the screen locks (background audio). Off again once it ended.
    private func audio(_ view: MeetingView?) {
        let wanted = view.map { $0.phase != .ended && $0.phase != .declined && $0.phase != .prejoin } ?? false
        guard wanted != audioOn else { return }
        audioOn = wanted
        let session = AVAudioSession.sharedInstance()
        do {
            if wanted {
                try session.setCategory(.playAndRecord, mode: view?.huddle == true ? .voiceChat : .videoChat,
                                        options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
                try session.setActive(true)
            } else {
                try session.setActive(false, options: .notifyOthersOnDeactivation)
            }
        } catch {
            NSLog("OpenTeams call audio: \(error.localizedDescription)")
        }
    }

    private func follow(_ view: MeetingView) {
        let wanted = switch view.phase {
        case .live, .reconnecting: view.camera
        case .prejoin, .joining, .asking, .waiting, .connecting: cameraOn
        case .declined, .ended: false
        }
        setCamera(wanted, publish: isIn)
    }

    /// Runs the camera while wanted; the engine gets its frames while in the call.
    private func setCamera(_ on: Bool, publish: Bool) {
        let engine = engine
        var push: (@Sendable (UInt32, UInt32, UInt32, Data) -> Void)?
        if on && publish {
            push = { width, height, stride, data in
                engine.meetingPushCamera(width: width, height: height, stride: stride, bgra: data)
            }
        }
        camera.push = push
        guard on != cameraWanted else { return }
        cameraWanted = on
        cameraTask?.cancel()
        if on {
            cameraTask = Task { @MainActor in
                let started = await camera.start(front: front)
                guard !Task.isCancelled, cameraWanted else { return }
                cameraProblem = !started
                cameraLive = started
                if !started {
                    app?.say(L("The camera cannot be turned on – allow it in Settings under OpenTeams."))
                    if isIn { engine.meetingCamera(on: false) } else { cameraOn = false }
                }
            }
        } else {
            camera.stop()
            cameraLive = false
        }
    }

    private func restartCamera() {
        guard cameraWanted else { return }
        cameraWanted = false
        if let view { follow(view) }
    }

    static func state(of m: MeetingView) -> String {
        switch m.phase {
        case .prejoin, .joining, .asking, .waiting, .connecting: return L("Connecting …")
        case .reconnecting: return L("Connection lost – connecting again …")
        case .declined, .ended: return m.ended ?? (m.huddle ? L("The huddle ended") : L("The meeting has ended."))
        case .live: return m.huddle ? L(count: m.people.count, "%@ in the huddle") : L(count: m.people.count, "%@ in the meeting")
        }
    }
}

/// While a call runs and the person reads elsewhere: a bar above the app with what it is, the
/// microphone and leaving; a tap opens the whole call.
struct CallBar: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView

    var body: some View {
        HStack(spacing: 10) {
            Button { call.open = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: view.huddle ? "headphones" : "video.fill").foregroundStyle(.green)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(view.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(CallModel.state(of: view)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(view.huddle ? L("Opens the huddle") : L("Back to the meeting"))
            if call.isIn {
                Button { call.toggleMicrophone() } label: {
                    Image(systemName: view.microphone ? "mic.fill" : "mic.slash.fill")
                        .frame(width: 36, height: 36)
                        .background(view.microphone ? Color.secondary.opacity(0.18) : Color.red.opacity(0.9), in: Circle())
                        .foregroundStyle(view.microphone ? Color.primary : Color.white)
                }
                .accessibilityLabel(view.microphone ? L("Mute") : L("Unmute"))
            }
            Button { call.leave() } label: {
                Image(systemName: "phone.down.fill")
                    .frame(width: 36, height: 36)
                    .background(Color.red, in: Circle())
                    .foregroundStyle(.white)
            }
            .accessibilityLabel(L("Leave"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
    }
}

extension PersonView {
    /// Someone in a call drawn like anyone else: their picture, or their initials on their colour.
    init(_ p: MeetingPersonView) {
        self.init(id: p.identity, name: p.name, initials: p.initials, color: p.color, online: false, image: p.image, statusEmoji: "")
    }
}

/// The sound every Openbase.one call client plays when someone else raises a hand, through the call's audio route.
@MainActor
enum HandSound {
    private static let player = Bundle.main.url(forResource: "hand-raised", withExtension: "wav").flatMap { try? AVAudioPlayer(contentsOf: $0) }

    static func play() {
        guard let player else { return }
        player.currentTime = 0
        player.play()
    }
}
