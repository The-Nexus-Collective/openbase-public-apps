import AppKit
import SwiftUI

/// What the Mac does beside the engine while a call runs: it writes captions, goes straight into a
/// call when the person wants no preview, and keeps a small window over other programs while the
/// call's own window is out of sight.
@MainActor
final class CallDesk: NSObject, NSWindowDelegate {
    static let shared = CallDesk()
    private weak var model: AppModel?
    private var captions: Captions?
    private var session: UInt64?
    private var mini: NSPanel?
    /// Closed by the person: it stays away until the call's window was in sight again.
    private var dismissed = false
    private var check: Task<Void, Never>?

    override init() {
        super.init()
        // Read once, so the first call already has the background the person chose.
        _ = Backdrop.shared
        for name in [NSWindow.didChangeOcclusionStateNotification, NSWindow.didMiniaturizeNotification, NSWindow.willCloseNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(windowChanged), name: name, object: nil)
        }
        UserDefaults.standard.addObserver(self, forKeyPath: Captions.languageKey, options: [], context: nil)
    }

    func follow(_ meeting: MeetingView?, model: AppModel) {
        self.model = model
        listen()
        if let meeting, meeting.phase == .prejoin, session != meeting.session {
            session = meeting.session
            let wanted = model.preferences(meeting)
            if wanted.skipPreview { model.enterCall(microphone: wanted.microphone, camera: wanted.camera, devices: .shared) }
        }
        if meeting?.running == true { look() } else { hide() }
    }

    // MARK: Captions

    private func listen() {
        guard let model else { return }
        let captions = captions ?? Captions(engine: model.engine)
        self.captions = captions
        let on = model.meeting.map { $0.running && $0.listen && $0.microphone && !model.demo } ?? false
        captions.listen(on, microphone: model.meeting?.microphoneDevice, language: UserDefaults.standard.string(forKey: Captions.languageKey) ?? "") { [weak model] reason in
            model?.say(reason)
            model?.engine.meetingCaptions(on: false)
        }
    }

    override nonisolated func observeValue(forKeyPath keyPath: String?, of object: Any?, change: [NSKeyValueChangeKey: Any]?, context: UnsafeMutableRawPointer?) {
        Task { @MainActor in self.listen() }
    }

    // MARK: The small window

    @objc private func windowChanged(_ note: Notification) {
        if let window = note.object as? NSWindow, window !== mini { look() }
    }

    /// Looks once the windows settled: a window that opens or closes is out of sight for a moment.
    private func look() {
        check?.cancel()
        check = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled, let model, model.meeting?.running == true else { return }
            let window = NSApp.windows.first { $0.identifier?.rawValue.hasPrefix("call") == true }
            if let window, window.isVisible, !window.isMiniaturized, window.occlusionState.contains(.visible) {
                dismissed = false
                hide()
            } else if !dismissed {
                show(model)
            }
        }
    }

    private func show(_ model: AppModel) {
        guard mini == nil else { return }
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 320, height: 200),
            styleMask: [.titled, .closable, .fullSizeContentView, .nonactivatingPanel, .utilityWindow],
            backing: .buffered, defer: false)
        panel.title = L("Picture-in-picture")
        panel.titlebarAppearsTransparent = true
        panel.titleVisibility = .hidden
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.delegate = self
        let content = NSHostingController(rootView: MiniCall().environment(model))
        content.sizingOptions = []
        panel.contentViewController = content
        panel.setContentSize(NSSize(width: 320, height: 200))
        panel.setFrameAutosaveName("OpenMeetMiniCall")
        if !panel.setFrameUsingName("OpenMeetMiniCall"), let area = NSScreen.main?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: area.maxX - 340, y: area.maxY - 220))
        }
        panel.orderFrontRegardless()
        mini = panel
    }

    private func hide() {
        let panel = mini
        mini = nil
        panel?.close()
    }

    func windowWillClose(_ notification: Notification) {
        if let mini, notification.object as? NSWindow === mini {
            dismissed = true
            self.mini = nil
        }
    }

    /// Brings the call's window back in front.
    func front() {
        NSApp.activate()
        if let window = NSApp.windows.first(where: { $0.identifier?.rawValue.hasPrefix("call") == true && ($0.isVisible || $0.isMiniaturized) }) {
            window.deminiaturize(nil)
            window.makeKeyAndOrderFront(nil)
        } else {
            model?.showsCall = true
        }
    }
}

/// The call while its window is out of sight: the shared screen or who speaks, and the controls.
private struct MiniCall: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 0) {
            if let meeting = model.meeting {
                if let screen = meeting.stage {
                    VideoTile(key: screen, fill: false)
                } else if let person = meeting.featured {
                    Tile(person: person)
                } else {
                    Spacer()
                }
                if let capture = meeting.captureLabel {
                    Label(capture, systemImage: meeting.recording == .on ? "record.circle" : "waveform")
                        .font(.caption.bold()).foregroundStyle(.red).padding(.top, 4)
                }
                HStack(spacing: 8) {
                    button(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), tint: meeting.microphone ? nil : .red) {
                        model.engine.meetingMicrophone(on: !meeting.microphone)
                    }
                    button(meeting.camera ? "video.fill" : "video.slash.fill", meeting.camera ? L("Turn camera off") : L("Turn camera on"), tint: meeting.camera ? nil : .red) {
                        model.engine.meetingCamera(on: !meeting.camera)
                    }
                    if meeting.screen {
                        button("rectangle.on.rectangle.slash", L("Stop sharing"), tint: .green) { model.engine.meetingStopScreen() }
                    }
                    button("arrow.up.left.and.arrow.down.right", L("Show the call"), tint: nil) { CallDesk.shared.front() }
                    button("phone.down.fill", L("Leave"), tint: .red) { model.engine.leaveMeeting() }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
            }
        }
        .background(Color(white: 0.08))
        .ignoresSafeArea()
        .environment(\.colorScheme, .dark)
        .onTapGesture(count: 2) { CallDesk.shared.front() }
    }

    private func button(_ symbol: String, _ label: String, tint: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.callout)
                .frame(width: 34, height: 34)
                .background(tint ?? Color(white: 0.25), in: Circle())
                .foregroundStyle(.white)
                .contentShape(Circle())
        }
        .buttonStyle(Springy())
        .help(label)
        .accessibilityLabel(label)
    }
}
