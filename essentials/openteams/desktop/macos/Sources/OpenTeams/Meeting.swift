import AppKit
import AVFoundation
import Observation
import SwiftUI

enum MeetingLayout: String, CaseIterable, Identifiable {
    case gallery, speaker
    var id: String { rawValue }
    var title: String { self == .gallery ? L("Gallery") : L("Speaker view") }
    var symbol: String { self == .gallery ? "square.grid.2x2" : "rectangle.inset.topright.filled" }
}

enum MeetingPanel: String, Identifiable {
    case chat, people
    var id: String { rawValue }
}

/// The meeting the person is in: its window, the mini window above everything while that is out of
/// sight, the Dock while in it, and the Mac's camera and speech recognition following the engine.
@Observable
@MainActor
final class MeetingModel: NSObject, NSWindowDelegate {
    let engine: Engine
    let camera = Camera()
    @ObservationIgnored private let captions: Captions
    @ObservationIgnored weak var app: AppModel?

    var view: MeetingView?
    var layout = MeetingLayout(rawValue: UserDefaults.standard.string(forKey: "meetingLayout") ?? "") ?? .gallery {
        didSet { UserDefaults.standard.set(layout.rawValue, forKey: "meetingLayout") }
    }
    var panel: MeetingPanel?
    /// The sheet that asks which screen or window to share is open.
    var choosingScreen = false
    var blur = UserDefaults.standard.bool(forKey: "meetingBlur") {
        didSet {
            UserDefaults.standard.set(blur, forKey: "meetingBlur")
            camera.blur = blur
        }
    }
    /// What the person chose before going in.
    var microphone = true
    var cameraOn = UserDefaults.standard.bool(forKey: "meetingCamera")
    var microphones: [DeviceView] = []
    var speakers: [DeviceView] = []
    var cameras: [Camera.Device] = []
    var microphoneDevice = UserDefaults.standard.string(forKey: "meetingMicrophone") {
        didSet {
            UserDefaults.standard.set(microphoneDevice, forKey: "meetingMicrophone")
            if let id = microphoneDevice, isIn { engine.meetingUseMicrophone(id: id) }
        }
    }
    var speakerDevice = UserDefaults.standard.string(forKey: "meetingSpeaker") {
        didSet {
            UserDefaults.standard.set(speakerDevice, forKey: "meetingSpeaker")
            if let id = speakerDevice, isIn { engine.meetingUseSpeaker(id: id) }
        }
    }
    var cameraDevice = UserDefaults.standard.string(forKey: "meetingCameraDevice") {
        didSet {
            UserDefaults.standard.set(cameraDevice, forKey: "meetingCameraDevice")
            restartCamera()
        }
    }
    /// The camera could not start (no permission or none there).
    var cameraProblem = false
    /// The own tile shows the camera.
    var cameraLive = false
    private var inviting = false

    @ObservationIgnored private var window: NSWindow?
    @ObservationIgnored private var mini: NSPanel?
    @ObservationIgnored private var closing = false
    @ObservationIgnored private var cameraWanted = false
    @ObservationIgnored private var cameraTask: Task<Void, Never>?
    @ObservationIgnored private var deviceObservers: [NSObjectProtocol] = []

    /// The meeting of the app, for the Dock's menu.
    static weak var current: MeetingModel?

    init(engine: Engine) {
        self.engine = engine
        captions = Captions(engine: engine)
        super.init()
        Self.current = self
        camera.blur = blur
        let center = NotificationCenter.default
        for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
            deviceObservers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.loadDevices() }
            })
        }
    }

    var isIn: Bool { view.map { $0.phase == .live || $0.phase == .reconnecting } ?? false }

    func refresh() {
        let next = engine.meeting()
        let was = view
        if view != next { view = next }
        if let next, let was, next.handsRaised > was.handsRaised { HandSound.play() }
        guard let next else {
            close()
            return
        }
        if window == nil {
            // A huddle is heard and not seen until the person turns the camera on; a meeting starts as the last one went in.
            cameraOn = !next.huddle && UserDefaults.standard.bool(forKey: "meetingCamera")
            open(next)
            // A running huddle is joined without the prejoin pane: the control bar's device menus need the lists too.
            loadDevices()
        }
        window?.title = Self.title(of: next)
        if was?.phase != next.phase && next.phase == .prejoin { loadDevices() }
        if inviting, let link = next.guestLink {
            inviting = false
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(link, forType: .string)
            app?.say(L("The guest link is copied – whoever opens it waits until you let them in."))
        }
        follow(next)
        dock(next)
        if !isIn { hideMini() }
    }

    func join() {
        Task { @MainActor in
            var allowed = true
            if app?.demo != true { allowed = await AVCaptureDevice.requestAccess(for: .audio) }
            if microphone && !allowed {
                app?.say(L("Without access to the microphone the others cannot hear you – allow it in System Settings under Privacy."))
            }
            if view?.huddle != true { UserDefaults.standard.set(cameraOn, forKey: "meetingCamera") }
            engine.joinMeeting(choice: JoinChoice(
                microphone: microphone && allowed, camera: cameraOn && !cameraProblem,
                microphoneDevice: microphoneDevice, speakerDevice: speakerDevice))
        }
    }

    /// Goes into a conversation's huddle on the microphone and speaker the person chose.
    func huddle(channel: String) {
        engine.openHuddle(channel: channel, microphoneDevice: microphoneDevice, speakerDevice: speakerDevice)
    }

    /// Goes into the huddle of the direct conversation with someone, as from their profile.
    func huddle(with person: String) {
        engine.huddleWith(person: person, microphoneDevice: microphoneDevice, speakerDevice: speakerDevice)
    }

    /// Goes into the huddle ringing the person, as `huddle` does.
    func joinRing() {
        engine.joinRing(microphoneDevice: microphoneDevice, speakerDevice: speakerDevice)
    }

    func invite() {
        if let link = view?.guestLink {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(link, forType: .string)
            app?.say(L("The guest link is copied."))
        } else {
            inviting = true
            engine.meetingInvite()
        }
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

    func toggleScreen() {
        guard let view, isIn else { return }
        if view.screen {
            engine.meetingStopScreen()
        } else {
            // The choice is asked in the meeting's window, so it comes forward from the mini window or the Dock.
            front()
            choosingScreen = true
        }
    }

    func toggleCaptions() {
        guard let view, isIn else { return }
        engine.meetingCaptions(on: !view.captions)
    }

    func toggle(_ panel: MeetingPanel) {
        withAnimation(.snappy(duration: 0.22)) { self.panel = self.panel == panel ? nil : panel }
    }

    /// A huddle's chat is the thread of its line in the conversation, as in Slack: it opens beside
    /// the conversation in the main window, the call goes on in the mini window, and what is
    /// written stays in the conversation after the call. A meeting's chat is its panel.
    func chat() {
        guard view?.huddle == true else { return toggle(.chat) }
        engine.openHuddleThread()
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first { $0 !== window && !($0 is NSPanel) && $0.canBecomeMain }?.makeKeyAndOrderFront(nil)
    }

    func leave() {
        engine.leaveMeeting()
    }

    func front() {
        hideMini()
        NSApp.activate(ignoringOtherApps: true)
        window?.deminiaturize(nil)
        window?.makeKeyAndOrderFront(nil)
    }

    /// The microphones or speakers to choose from. A chosen one that is not plugged in stays chosen,
    /// so it is used again when it comes back (the call takes the system's meanwhile); on the Mac
    /// its id is its name.
    func choices(_ devices: [DeviceView], chosen: String?) -> [DeviceView] {
        guard let chosen, !devices.contains(where: { $0.id == chosen }) else { return devices }
        return devices + [DeviceView(id: chosen, name: chosen)]
    }

    func loadDevices() {
        microphones = engine.meetingMicrophones()
        speakers = engine.meetingSpeakers()
        cameras = Camera.devices
        if let id = cameraDevice, !cameras.contains(where: { $0.id == id }) { cameraDevice = nil }
    }

    // MARK: Following the engine

    private func follow(_ view: MeetingView) {
        let wanted = switch view.phase {
        case .live, .reconnecting: view.camera
        case .prejoin, .joining, .asking, .waiting, .connecting: cameraOn
        case .declined, .ended: false
        }
        setCamera(wanted, publish: isIn)
        captions.listen(app?.demo != true && isIn && view.listen && view.microphone) { [weak self] reason in
            self?.app?.say(reason)
            self?.engine.meetingCaptions(on: false)
        }
    }

    /// Runs the camera while wanted; the engine gets its frames while in the meeting.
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
                let started = await camera.start(device: cameraDevice)
                guard !Task.isCancelled, cameraWanted else { return }
                cameraProblem = !started
                cameraLive = started
                if !started {
                    app?.say(L("The camera cannot be turned on – allow it in System Settings under Privacy."))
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

    // MARK: Windows

    static func title(of view: MeetingView) -> String {
        view.huddle ? L("Huddle in %@", view.title) : view.title
    }

    private func open(_ view: MeetingView) {
        guard let app else { return }
        closing = false
        // A huddle is mostly voices: a smaller window than a meeting's.
        let size = view.huddle ? NSSize(width: 720, height: 480) : NSSize(width: 1120, height: 720)
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = Self.title(of: view)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(white: 0.08, alpha: 1)
        window.minSize = meetingWindowMinimum
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.fullScreenPrimary]
        let content = NSHostingController(rootView: MeetingRoot().environment(self).environment(app))
        content.sizingOptions = []
        window.contentViewController = content
        window.setFrameAutosaveName("OpenTeamsMeeting")
        if !window.setFrameUsingName("OpenTeamsMeeting") { window.center() }
        // A size saved before the minimum grew comes back at least as large as the minimum.
        if window.frame.width < meetingWindowMinimum.width || window.frame.height < meetingWindowMinimum.height {
            let size = NSSize(width: max(window.frame.width, meetingWindowMinimum.width), height: max(window.frame.height, meetingWindowMinimum.height))
            window.setFrame(NSRect(origin: window.frame.origin, size: size), display: false)
        }
        window.delegate = self
        self.window = window
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func close() {
        setCamera(false, publish: false)
        captions.listen(false) { _ in }
        hideMini()
        dock(nil)
        panel = nil
        choosingScreen = false
        inviting = false
        guard let window else { return }
        closing = true
        self.window = nil
        window.delegate = nil
        window.close()
    }

    func windowWillClose(_ notification: Notification) {
        guard !closing else { return }
        window = nil
        engine.leaveMeeting()
    }

    func windowDidMiniaturize(_ notification: Notification) { showMini() }
    func windowDidDeminiaturize(_ notification: Notification) { hideMini() }

    func windowDidChangeOcclusionState(_ notification: Notification) {
        guard let window else { return }
        if window.occlusionState.contains(.visible) { hideMini() } else if !window.isMiniaturized { showMini() }
    }

    func windowDidBecomeKey(_ notification: Notification) { hideMini() }

    /// The mini window while the meeting's window is out of sight: who speaks, and the controls.
    func showMini() {
        guard isIn, mini == nil, let app else { return }
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 320, height: 200),
            styleMask: [.titled, .closable, .fullSizeContentView, .nonactivatingPanel, .utilityWindow],
            backing: .buffered, defer: false)
        panel.titlebarAppearsTransparent = true
        panel.titleVisibility = .hidden
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.appearance = NSAppearance(named: .darkAqua)
        let content = NSHostingController(rootView: MiniMeeting().environment(self).environment(app))
        content.sizingOptions = []
        panel.contentViewController = content
        panel.setFrameAutosaveName("OpenTeamsMiniMeeting")
        if !panel.setFrameUsingName("OpenTeamsMiniMeeting"), let screen = NSScreen.main {
            let area = screen.visibleFrame
            panel.setFrameOrigin(NSPoint(x: area.maxX - 340, y: area.maxY - 220))
        }
        panel.orderFrontRegardless()
        mini = panel
    }

    func hideMini() {
        mini?.close()
        mini = nil
    }

    // MARK: Dock

    /// What the Dock shows: nothing, in a meeting, in a meeting muted.
    @ObservationIgnored private var docked = 0

    /// The Dock icon carries a meeting badge while the person is in one, red when muted.
    private func dock(_ view: MeetingView?) {
        let state = view.map { isIn ? ($0.microphone ? 1 : 2) : 0 } ?? 0
        guard state != docked else { return }
        docked = state
        NSApp.dockTile.contentView = state == 0 ? nil : DockBadge(muted: state == 2)
        NSApp.dockTile.display()
    }

    func dockMenu() -> NSMenu? {
        guard let view, isIn else { return nil }
        let menu = NSMenu()
        menu.addItem(withTitle: view.microphone ? L("Turn off microphone") : L("Turn on microphone"), action: #selector(dockMicrophone), keyEquivalent: "").target = self
        menu.addItem(withTitle: view.camera ? L("Turn off camera") : L("Turn on camera"), action: #selector(dockCamera), keyEquivalent: "").target = self
        menu.addItem(withTitle: view.screen ? L("Stop screen sharing") : L("Share screen"), action: #selector(dockScreen), keyEquivalent: "").target = self
        menu.addItem(withTitle: L("Back to the meeting"), action: #selector(dockFront), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: L("Leave meeting"), action: #selector(dockLeave), keyEquivalent: "").target = self
        return menu
    }

    @objc private func dockMicrophone() { toggleMicrophone() }
    @objc private func dockCamera() { toggleCamera() }
    @objc private func dockScreen() { toggleScreen() }
    @objc private func dockFront() { front() }
    @objc private func dockLeave() { leave() }
}

/// The app's icon with a camera badge, red with a crossed microphone while muted.
final class DockBadge: NSView {
    private let muted: Bool

    init(muted: Bool) {
        self.muted = muted
        super.init(frame: NSRect(x: 0, y: 0, width: 128, height: 128))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not from a nib") }

    override func draw(_ dirtyRect: NSRect) {
        NSApp.applicationIconImage.draw(in: bounds)
        let size = bounds.width * 0.42
        let badge = NSRect(x: bounds.maxX - size - 2, y: 2, width: size, height: size)
        (muted ? NSColor.systemRed : NSColor.systemGreen).setFill()
        NSBezierPath(ovalIn: badge).fill()
        NSColor.white.setStroke()
        let ring = NSBezierPath(ovalIn: badge.insetBy(dx: 1.5, dy: 1.5))
        ring.lineWidth = 3
        ring.stroke()
        let configuration = NSImage.SymbolConfiguration(pointSize: size * 0.45, weight: .bold).applying(.init(paletteColors: [.white]))
        if let symbol = NSImage(systemSymbolName: muted ? "mic.slash.fill" : "video.fill", accessibilityDescription: nil)?.withSymbolConfiguration(configuration) {
            let s = symbol.size
            symbol.draw(in: NSRect(x: badge.midX - s.width / 2, y: badge.midY - s.height / 2, width: s.width, height: s.height))
        }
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
