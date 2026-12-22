import AVFoundation
import SwiftUI

extension Camera {
    var otherDevice: AVCaptureDevice? {
        let front = deviceID.flatMap(AVCaptureDevice.init(uniqueID:))?.position != .back
        return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .back : .front)
    }
}

extension AppModel {
    func toggleMicrophone(_ call: MeetingView) {
        if call.microphone || demo {
            engine.meetingMicrophone(on: !call.microphone)
            return
        }
        Task {
            let allowed = await AVCaptureDevice.requestAccess(for: .audio)
            guard meeting?.session == call.session else { return }
            if allowed { engine.meetingMicrophone(on: true) }
            else { permissionProblem = L("Microphone access is off. Allow it in Settings to unmute.") }
        }
    }

    func toggleCamera(_ call: MeetingView) {
        if call.camera {
            engine.meetingCamera(on: false)
            return
        }
        Task {
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard meeting?.session == call.session else { return }
            if !allowed { permissionProblem = L("Camera access is off. Allow it in Settings to share video.") }
            else if AVCaptureDevice.default(for: .video) == nil { permissionProblem = L("No camera available.") }
            else { engine.meetingCamera(on: true) }
        }
    }
}

extension View {
    func deviceAlert(_ model: AppModel) -> some View {
        alert(model.permissionProblem ?? "", isPresented: Binding(
            get: { model.permissionProblem != nil },
            set: { if !$0 { model.permissionProblem = nil } }
        )) {
            SettingsLink()
            Button(L("Cancel"), role: .cancel) {}
        }
    }
}

private struct SettingsLink: View {
    var body: some View {
        Button(L("Open Settings")) {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }
    }
}

/// A preview has only a local display layer. There is no sample buffer output or engine.
private final class PreviewSurface: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "openmeet.preview")
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var turning: NSKeyValueObservation?

    func start(_ device: AVCaptureDevice) -> Bool {
        guard let preview = layer as? AVCaptureVideoPreviewLayer,
              let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return false }
        session.addInput(input)
        preview.session = session
        preview.videoGravity = .resizeAspectFill
        rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: preview)
        turning = rotation?.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak preview] rotation, _ in
            let angle = rotation.videoRotationAngleForHorizonLevelPreview
            if let connection = preview?.connection, connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
        }
        queue.async { [session] in session.startRunning() }
        return true
    }

    func stop() {
        turning = nil
        queue.async { [session] in session.stopRunning() }
    }
}

private struct CameraPreview: UIViewRepresentable {
    let device: AVCaptureDevice
    let failed: () -> Void

    func makeUIView(context: Context) -> PreviewSurface {
        let view = PreviewSurface()
        if !view.start(device) { DispatchQueue.main.async { failed() } }
        return view
    }

    func updateUIView(_ uiView: PreviewSurface, context: Context) {}
    static func dismantleUIView(_ uiView: PreviewSurface, coordinator: ()) { uiView.stop() }
}

struct Prejoin: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    let meeting: MeetingView
    @AppStorage("joinMicrophone") private var microphone = true
    @AppStorage("joinCamera") private var camera = true
    @State private var device: AVCaptureDevice?
    @State private var problem: String?
    @State private var joining = false

    var body: some View {
        GeometryReader { area in
            let wide = area.size.width > area.size.height && area.size.width > 520
            HStack(spacing: 16) {
                if wide { preview }
                VStack(spacing: 12) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if !wide { preview.frame(height: max(160, area.size.height * 0.42)) }
                            Text(meeting.title).font(.title2.weight(.semibold))
                            if model.multipleWorkspaces { Text(meeting.workspace).foregroundStyle(.secondary) }
                            if !meeting.people.isEmpty {
                                Text(L("In the call: %@", meeting.people.map(\.name).formatted(.list(type: .and)))).font(.callout)
                            }
                            if let label = meeting.captureLabel { Text(label).foregroundStyle(.red) }
                            options
                        }
                    }
                    Button {
                        joining = true
                        model.enterCall(microphone: microphone, camera: camera && device != nil)
                    } label: {
                        Text(L("Join now")).font(.headline).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.action)
                    .disabled(joining || (camera && device == nil && problem == nil))
                }
                .frame(maxWidth: 480)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(16)
        .task(id: camera) { await checkCamera() }
        .onChange(of: phase) { if phase == .active && camera && device == nil { Task { await checkCamera() } } }
    }

    private var options: some View {
        VStack(alignment: .leading, spacing: 12) {
            Toggle(L("Microphone"), systemImage: "mic", isOn: $microphone)
            Divider()
            Toggle(L("Camera"), systemImage: "video", isOn: Binding(
                get: { camera && problem == nil },
                set: { on in
                    camera = on
                    if on && problem != nil { Task { await checkCamera() } }
                }
            ))
            if let problem {
                Text(problem).font(.callout)
                if AVCaptureDevice.authorizationStatus(for: .video) == .denied { SettingsLink() }
            }
            Divider()
            Button { HandSound.play() } label: { Label(L("Test speaker"), systemImage: "speaker.wave.2") }
        }
        .padding()
        .background(Color(white: 0.11), in: RoundedRectangle(cornerRadius: 24))
    }

    private var preview: some View {
        Color(white: 0.11)
            .overlay {
                if camera, let device, !joining {
                    CameraPreview(device: device) {
                        problem = L("No camera available.")
                        self.device = nil
                    }
                    .id(device.uniqueID)
                } else {
                    Image(systemName: "video.slash.fill").font(.largeTitle).accessibilityLabel(L("Camera off"))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if device != nil, let other = Camera.shared.otherDevice {
                    Button {
                        Camera.shared.deviceID = other.uniqueID
                        device = other
                    } label: {
                        Image(systemName: "camera.rotate").frame(width: 44, height: 44).background(.black.opacity(0.65), in: Circle())
                    }
                    .accessibilityLabel(L("Switch camera"))
                    .padding(10)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 24))
    }

    private func checkCamera() async {
        problem = nil
        guard camera else { device = nil; return }
        let allowed = await AVCaptureDevice.requestAccess(for: .video)
        guard !Task.isCancelled, camera, !joining else { return }
        guard allowed else {
            device = nil
            problem = L("Camera access is off. Allow it in Settings to share video.")
            return
        }
        device = Camera.shared.deviceID.flatMap(AVCaptureDevice.init(uniqueID:))
            ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
            ?? AVCaptureDevice.default(for: .video)
        if device == nil { problem = L("No camera available.") }
    }
}
