import AVFoundation
import AppKit
import SwiftUI

/// The call in a window of its own, dark as in Teams: before going in, while waiting to be
/// let in, and in it with everyone's video, the controls in a glass bar under them and the people
/// or the chat in a panel at the side. The meeting's name, how long the call runs, the recording
/// and the panels are in the toolbar. Closing the window keeps the call going; the main window
/// then shows it at the top of its sidebar.
struct CallWindow: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @Environment(\.dismissWindow) private var dismissWindow

    var body: some View {
        Group {
            if let meeting = model.meeting {
                CallContent(meeting: meeting)
                    .navigationTitle(meeting.title)
                    .navigationSubtitle(meeting.workspace)
            } else {
                Color.clear
            }
        }
        .background(Color(white: 0.07))
        .preferredColorScheme(.dark)
        // A window the system brings back on start, without a call, closes again.
        .onAppear { if model.meeting == nil { dismissWindow(id: "call") } }
        .onChange(of: model.showsCall) { _, shows in
            if !shows { dismissWindow(id: "call") }
        }
        .onChange(of: model.meeting?.phase, initial: true) { board.follow(model.meeting) }
        .onDisappear { if model.showsCall { model.showsCall = false } }
    }
}

extension Board {
    /// Notes when the person got into the call, for the time the call window and the sidebar
    /// show; forgets it once the call is over.
    func follow(_ meeting: MeetingView?) {
        switch meeting?.phase {
        case .live?, .reconnecting?:
            if inCallSince == nil { inCallSince = .now }
        default:
            inCallSince = nil
        }
    }
}

private struct CallContent: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let meeting: MeetingView

    var body: some View {
        switch meeting.phase {
        case .prejoin:
            MacPrejoin(meeting: meeting)
        case .live, .reconnecting:
            HStack(spacing: 8) {
                VStack(spacing: 0) {
                    if meeting.phase == .reconnecting {
                        Text(callState(meeting))
                            .font(.callout)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 6)
                            .background(Color.orange.opacity(0.85), in: Capsule())
                            .padding(.top, 4)
                    }
                    Stage(meeting: meeting)
                        .overlay(alignment: .bottomLeading) { Reactions(reactions: meeting.reactions) }
                    Controls(meeting: meeting)
                        .padding(.top, 4)
                        .padding(.bottom, 16)
                }
                if let panel = board.panel {
                    SidePanel(panel: panel, meeting: meeting)
                        .frame(width: 320)
                        .padding([.top, .bottom, .trailing], 8)
                }
            }
            .toolbar { CallToolbar(meeting: meeting) }
        default:
            Waiting(meeting: meeting)
        }
    }
}

/// How long the call runs, whether it is recorded, and the people and chat panels.
private struct CallToolbar: ToolbarContent {
    @Environment(Board.self) private var board
    let meeting: MeetingView

    var body: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            HStack(spacing: 10) {
                if let capture = meeting.captureLabel {
                    Label(capture, systemImage: meeting.recording == .on ? "record.circle" : "waveform")
                        .labelStyle(.titleAndIcon)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.red)
                }
                if let since = board.inCallSince {
                    Text(since, style: .timer)
                        .font(.callout.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            // Text in a toolbar item gets no inset of its own; without one it touches the glass's edge.
            .padding(.horizontal, 8)
        }
        ToolbarItemGroup(placement: .primaryAction) {
            toggle(.people, "person.2", L("People"), badge: meeting.lobby.count)
            toggle(.chat, "bubble.left.and.bubble.right", L("Chat"), badge: Int(meeting.unread))
        }
    }

    private func toggle(_ panel: CallPanel, _ symbol: String, _ label: String, badge count: Int) -> some View {
        let open = board.panel == panel
        return Button { board.panel = open ? nil : panel } label: {
            Label(label, systemImage: open ? symbol + ".fill" : symbol)
        }
        .badge(count)
        .help(label)
        .accessibilityAddTraits(open ? .isSelected : [])
    }
}

/// The people or the chat beside the stage, in a panel of its own with a header to close it.
private struct SidePanel: View {
    @Environment(Board.self) private var board
    let panel: CallPanel
    let meeting: MeetingView

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(panel == .people ? L("People") : L("Chat")).font(.headline)
                Spacer()
                Button { board.panel = nil } label: { Image(systemName: "xmark") }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(L("Close"))
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 14)
            .frame(height: 44)
            switch panel {
            case .people: PeopleList(meeting: meeting).scrollContentBackground(.hidden)
            case .chat: ChatPanel()
            }
        }
        .background(Color(white: 0.14), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(.white.opacity(0.1), lineWidth: 0.5))
    }
}

/// The person's microphone, camera, hand, reactions and the host's menu, then leaving, in one
/// glass bar.
private struct Controls: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        HStack(spacing: 8) {
            round(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), tint: meeting.microphone ? nil : .red) {
                model.engine.meetingMicrophone(on: !meeting.microphone)
            }
            round(meeting.camera ? "video.fill" : "video.slash.fill", meeting.camera ? L("Turn camera off") : L("Turn camera on"), tint: meeting.camera ? nil : .red) {
                model.engine.meetingCamera(on: !meeting.camera)
            }
            round(meeting.hand ? "hand.raised.fill" : "hand.raised", meeting.hand ? L("Lower hand") : L("Raise hand"), tint: meeting.hand ? .yellow : nil) {
                model.engine.meetingHand(raised: !meeting.hand)
            }
            Menu {
                ForEach(meetingReactions(), id: \.self) { emoji in
                    Button(emoji) { model.engine.meetingReact(emoji: emoji) }
                }
            } label: {
                circle("face.smiling", tint: nil)
            }
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .fixedSize()
            .help(L("React"))
            .accessibilityLabel(L("React"))
            if meeting.moderator {
                Menu {
                    if meeting.recording != .off {
                        Button(meeting.recording == .on ? L("Stop recording") : L("Start recording")) {
                            model.engine.meetingRecord(on: meeting.recording != .on)
                        }
                    }
                    Button(L("End for everyone"), role: .destructive) { model.engine.meetingEndForAll() }
                } label: {
                    circle("ellipsis", tint: nil)
                }
                .menuStyle(.button)
                .buttonStyle(.plain)
                .menuIndicator(.hidden)
                .fixedSize()
                .help(L("More"))
                .accessibilityLabel(L("More"))
            }
            Divider()
                .frame(height: 26)
                .padding(.horizontal, 4)
            Button { model.engine.leaveMeeting() } label: {
                Label(L("Leave"), systemImage: "phone.down.fill")
                    .font(.body.weight(.semibold))
                    .padding(.horizontal, 18)
                    .frame(height: 44)
                    .background(Color.red, in: Capsule())
                    .foregroundStyle(.white)
            }
            .buttonStyle(Springy())
            .help(L("Leave"))
        }
        .padding(7)
        .glass(in: Capsule())
        .shadow(color: .black.opacity(0.35), radius: 14, y: 6)
    }

    private func circle(_ symbol: String, tint: Color?) -> some View {
        Image(systemName: symbol)
            .font(.title3)
            .frame(width: 44, height: 44)
            .background(tint ?? Color.white.opacity(0.14), in: Circle())
            .foregroundStyle(tint == nil ? Color.primary : tint == .yellow ? Color.black : Color.white)
            .contentShape(Circle())
    }

    private func round(_ symbol: String, _ label: String, tint: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { circle(symbol, tint: tint) }
            .buttonStyle(Springy())
            .help(label)
            .accessibilityLabel(label)
    }
}

/// Before going in, as in Teams: the camera beside the meeting, with the microphone, speaker
/// and camera to use. What the person picks stays for the next call.
private struct MacPrejoin: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView
    @State private var microphone = true
    @State private var camera = true
    @State private var devices = MeetingDevices(microphones: [], speakers: [])
    @State private var cameras: [AVCaptureDevice] = []
    @State private var cameraAllowed = AVCaptureDevice.authorizationStatus(for: .video) == .authorized
    @AppStorage("microphoneDevice") private var microphoneDevice = ""
    @AppStorage("speakerDevice") private var speakerDevice = ""
    @AppStorage("cameraDevice") private var cameraDevice = ""

    var body: some View {
        HStack(spacing: 36) {
            preview
                .aspectRatio(16 / 9, contentMode: .fit)
                .frame(minWidth: 320, maxWidth: 600)
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(meeting.title).font(.system(size: 26, weight: .semibold)).lineLimit(2)
                    Text(meeting.people.isEmpty ? meeting.workspace : L("In the call: %@", meeting.people.map(\.name).formatted(.list(type: .and))))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                Form {
                    Picker(L("Microphone"), selection: $microphoneDevice) {
                        Text(L("As set in the system")).tag("")
                        ForEach(devices.microphones, id: \.id) { Text($0.name).tag($0.id) }
                    }
                    Picker(L("Speaker"), selection: $speakerDevice) {
                        Text(L("As set in the system")).tag("")
                        ForEach(devices.speakers, id: \.id) { Text($0.name).tag($0.id) }
                    }
                    Picker(L("Camera"), selection: $cameraDevice) {
                        Text(L("As set in the system")).tag("")
                        ForEach(cameras, id: \.uniqueID) { Text($0.localizedName).tag($0.uniqueID) }
                    }
                }
                .formStyle(.columns)
                .frame(maxWidth: 360)
                if let capture = meeting.captureLabel {
                    Label(capture, systemImage: meeting.recording == .on ? "record.circle" : "waveform").foregroundStyle(.red).font(.callout)
                }
                HStack(spacing: 10) {
                    Button(action: join) {
                        Text(L("Join now")).fontWeight(.semibold).frame(minWidth: 120)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.green)
                    .keyboardShortcut(.defaultAction)
                    Button(L("Cancel")) { model.engine.leaveMeeting() }
                        .buttonBorderShape(.capsule)
                        .keyboardShortcut(.cancelAction)
                }
                .controlSize(.large)
            }
            .frame(minWidth: 260, maxWidth: 360, alignment: .leading)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            devices = model.engine.meetingDevices()
            cameras = AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices
            if !cameraAllowed && !model.demo && AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
                cameraAllowed = await AVCaptureDevice.requestAccess(for: .video)
            }
        }
    }

    private var preview: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color(white: 0.16))
            if camera && cameraAllowed && !model.demo {
                CameraPreview(deviceID: known(cameraDevice, in: cameras.map(\.uniqueID)))
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            } else {
                VStack(spacing: 10) {
                    Image(systemName: camera ? "video" : "video.slash").font(.system(size: 34, weight: .light))
                    if !camera { Text(L("Your camera is off")).foregroundStyle(.secondary) }
                }
                .padding(.bottom, 54)
            }
        }
        .overlay(alignment: .bottom) {
            HStack(spacing: 6) {
                switchButton(microphone ? "mic.fill" : "mic.slash.fill", microphone ? L("Mute") : L("Unmute"), on: microphone) { microphone.toggle() }
                switchButton(camera ? "video.fill" : "video.slash.fill", camera ? L("Turn camera off") : L("Turn camera on"), on: camera) { camera.toggle() }
            }
            .padding(6)
            .glass(in: Capsule())
            .padding(.bottom, 14)
        }
    }

    private func switchButton(_ symbol: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.title3)
                .frame(width: 40, height: 40)
                .background(on ? Color.white.opacity(0.14) : Color.red, in: Circle())
                .foregroundStyle(.white)
                .contentShape(Circle())
        }
        .buttonStyle(Springy())
        .help(label)
        .accessibilityLabel(label)
    }

    private func join() {
        Camera.shared.deviceID = known(cameraDevice, in: cameras.map(\.uniqueID))
        model.enterCall(
            microphone: microphone,
            camera: camera,
            microphoneDevice: known(microphoneDevice, in: devices.microphones.map(\.id)),
            speakerDevice: known(speakerDevice, in: devices.speakers.map(\.id))
        )
    }

    /// A device kept from an earlier call, if it is still there; otherwise the system's.
    private func known(_ id: String, in ids: [String]) -> String? {
        ids.contains(id) ? id : nil
    }
}

/// The camera as it sees the person, mirrored, before they go in.
private struct CameraPreview: NSViewRepresentable {
    let deviceID: String?

    func makeNSView(context: Context) -> PreviewView { PreviewView() }

    func updateNSView(_ view: PreviewView, context: Context) { view.show(deviceID) }

    static func dismantleNSView(_ view: PreviewView, coordinator: ()) { view.stop() }
}

final class PreviewView: NSView {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "openmeet.preview")
    private var shown: String??

    override init(frame: NSRect) {
        super.init(frame: frame)
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        self.layer = layer
        wantsLayer = true
    }

    required init?(coder: NSCoder) { nil }

    func show(_ id: String?) {
        guard shown != .some(id) else { return }
        shown = .some(id)
        let session = session
        let device = id.flatMap(AVCaptureDevice.init(uniqueID:)) ?? AVCaptureDevice.default(for: .video)
        session.beginConfiguration()
        session.inputs.forEach(session.removeInput)
        if let device, let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) {
            session.addInput(input)
        }
        session.commitConfiguration()
        if let connection = (layer as? AVCaptureVideoPreviewLayer)?.connection, connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = true
        }
        queue.async { if !session.isRunning { session.startRunning() } }
    }

    func stop() {
        let session = session
        queue.async { session.stopRunning() }
    }
}

extension View {
    /// The system's glass on macOS 26 and later, a material before.
    @ViewBuilder
    func glass(in shape: some Shape) -> some View {
        if #available(macOS 26.0, *) {
            glassEffect(.regular, in: shape)
        } else {
            background(.regularMaterial, in: shape)
        }
    }
}

/// A press that gives a little, as in Teams.
struct Springy: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.88 : 1)
            .animation(.spring(response: 0.22, dampingFraction: 0.55), value: configuration.isPressed)
    }
}
