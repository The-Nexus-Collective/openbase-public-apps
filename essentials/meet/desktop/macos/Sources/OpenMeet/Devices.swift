import AVFoundation
import SwiftUI

/// The microphones, speakers and cameras of this Mac, and which ones the person uses in calls. A
/// pick stays for the next call; while one runs it switches at once.
@Observable
@MainActor
final class Devices {
    static let shared = Devices()

    private(set) var microphones: [DeviceView] = []
    private(set) var speakers: [DeviceView] = []
    private(set) var cameras: [AVCaptureDevice] = []
    /// Empty is the system's choice, kept under these names since the first version.
    var microphone = UserDefaults.standard.string(forKey: "microphoneDevice") ?? "" {
        didSet { UserDefaults.standard.set(microphone, forKey: "microphoneDevice") }
    }
    var speaker = UserDefaults.standard.string(forKey: "speakerDevice") ?? "" {
        didSet { UserDefaults.standard.set(speaker, forKey: "speakerDevice") }
    }
    var camera = UserDefaults.standard.string(forKey: "cameraDevice") ?? "" {
        didSet {
            UserDefaults.standard.set(camera, forKey: "cameraDevice")
            Camera.shared.deviceID = usedCamera
        }
    }
    @ObservationIgnored private var engine: Engine?

    private init() {
        for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { if let engine = Devices.shared.engine { Devices.shared.load(engine) } }
            }
        }
    }

    /// The call SDK identifies Mac devices by name. Never substitute the system
    /// microphone for an unavailable or ambiguous choice.
    static func input(_ microphone: String?, engine: Engine) -> AVCaptureDevice? {
        guard let microphone, microphone != "default" else { return .default(for: .audio) }
        let listed = engine.meetingDevices().microphones
        guard let selected = listed.first(where: { $0.id == microphone }),
              listed.filter({ $0.id != "default" && $0.name == selected.name }).count == 1 else { return nil }
        let devices = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
        let matches = devices.filter { $0.localizedName == selected.name }
        return matches.count == 1 ? matches.first : nil
    }

    func load(_ engine: Engine) {
        self.engine = engine
        let audio = engine.meetingDevices()
        microphones = audio.microphones
        speakers = audio.speakers
        cameras = Host.demo ? [] : AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices
    }

    /// A device kept from an earlier call, if it is still there; otherwise nil, the system's.
    var usedMicrophone: String? { microphones.contains { $0.id == microphone } ? microphone : nil }
    var usedSpeaker: String? { speakers.contains { $0.id == speaker } ? speaker : nil }
    var usedCamera: String? { cameras.contains { $0.uniqueID == camera } ? camera : nil }
}

extension AppModel {
    /// Into the call with the devices the person uses on this Mac.
    func enterCall(microphone: Bool, camera: Bool, devices: Devices) {
        devices.load(engine)
        Camera.shared.deviceID = devices.usedCamera
        enterCall(microphone: microphone, camera: camera, microphoneDevice: devices.usedMicrophone, speakerDevice: devices.usedSpeaker)
    }

    /// How the person goes into the calls of this meeting's workspace.
    func preferences(_ meeting: MeetingView) -> JoinPreferences {
        account.workspaces.first { $0.id == meeting.workspaceId }?.preferences
            ?? JoinPreferences(camera: true, microphone: true, skipPreview: false, speakerLayout: false)
    }
}

/// The microphone, speaker and camera as pickers: a form before going in, a menu in the call,
/// where the system's choice cannot be gone back to and shows only while nothing else is picked.
struct DevicePickers: View {
    @Environment(AppModel.self) private var model
    var inCall = false

    var body: some View {
        @Bindable var devices = Devices.shared
        Picker(L("Microphone"), selection: Binding(
            get: { devices.usedMicrophone ?? "" },
            set: { devices.microphone = $0; if inCall, !$0.isEmpty { model.engine.meetingUseMicrophone(id: $0) } }
        )) {
            system(devices.usedMicrophone)
            ForEach(devices.microphones, id: \.id) { Text($0.name).tag($0.id) }
        }
        Picker(L("Speaker"), selection: Binding(
            get: { devices.usedSpeaker ?? "" },
            set: { devices.speaker = $0; if inCall, !$0.isEmpty { model.engine.meetingUseSpeaker(id: $0) } }
        )) {
            system(devices.usedSpeaker)
            ForEach(devices.speakers, id: \.id) { Text($0.name).tag($0.id) }
        }
        if model.demo {
            LabeledContent(L("Camera"), value: L("Simulated devices"))
        } else {
            Picker(L("Camera"), selection: Binding(get: { devices.usedCamera ?? "" }, set: { devices.camera = $0 })) {
                Text(L("As set in the system")).tag("")
                ForEach(devices.cameras, id: \.uniqueID) { Text($0.localizedName).tag($0.uniqueID) }
            }
        }
    }

    @ViewBuilder
    private func system(_ used: String?) -> some View {
        if !inCall || used == nil { Text(L("As set in the system")).tag("") }
    }
}

/// What shows behind the person, for a form or a menu.
struct BackdropPicker: View {
    var body: some View {
        let backdrop = Backdrop.shared
        Picker(L("Background"), selection: Binding(
            get: { backdrop.choice },
            // The picture is picked first; cancelling leaves the choice as it was.
            set: { if $0 == Backdrop.own { Task { @MainActor in backdrop.pick() } } else { backdrop.choice = $0 } }
        )) {
            Text(L("No effect")).tag("")
            Text(L("Slight blur")).tag(Backdrop.slight)
            Text(L("Blur")).tag(Backdrop.strong)
            Divider()
            ForEach(Backdrop.pictures) { Text($0.name).tag($0.id) }
            Text(L("Your own picture …")).tag(Backdrop.own)
        }
    }
}
