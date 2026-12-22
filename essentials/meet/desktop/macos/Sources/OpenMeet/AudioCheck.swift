@preconcurrency import AVFoundation
import CoreAudio
import SwiftUI

/// The prejoin check is opt-in. Only the input level is read, and only while this view is visible.
struct AudioCheck: View {
    @Environment(AppModel.self) private var model
    @State private var checking = false
    @State private var level = 0.0
    @State private var player: AVAudioPlayer?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Button(checking ? L("Stop test") : L("Test microphone")) { checking.toggle() }
                Button(L("Test speaker")) { play() }
            }
            if checking {
                ProgressView(value: level).accessibilityLabel(L("Microphone"))
            }
            if let problem { Text(problem).font(.caption).foregroundStyle(.red) }
        }
        .task(id: checking ? (Devices.shared.usedMicrophone ?? "") : nil) {
            if checking { await measure() }
        }
        .onDisappear { player?.stop() }
    }

    private func measure() async {
        problem = nil
        let session = AVCaptureSession()
        let output = AVCaptureAudioDataOutput()
        if !model.demo {
            let allowed = await AVCaptureDevice.requestAccess(for: .audio)
            guard !Task.isCancelled else { return }
            guard allowed, let device = Devices.input(Devices.shared.usedMicrophone, engine: model.engine),
                  let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else {
                checking = false
                problem = L("Check the microphone and its permission in System Settings.")
                return
            }
            session.addInput(input)
            guard session.canAddOutput(output) else {
                checking = false
                problem = L("Could not test this device.")
                return
            }
            session.addOutput(output)
            await Task.detached { session.startRunning() }.value
        }
        defer {
            if !model.demo { Task.detached { session.stopRunning() } }
        }
        while !Task.isCancelled {
            if model.demo {
                level = 0.5 + 0.35 * sin(Date.now.timeIntervalSinceReferenceDate * 5)
            } else {
                guard session.isRunning else {
                    checking = false
                    problem = L("Could not test this device.")
                    return
                }
                let peak = output.connections.flatMap(\.audioChannels).map(\.averagePowerLevel).max() ?? -60
                level = min(1, max(0, (Double(peak) + 60) / 60))
            }
            do { try await Task.sleep(for: .milliseconds(90)) } catch { break }
        }
    }

    private func play() {
        problem = nil
        player?.stop()
        guard let url = MeetMedia.tone,
              let sound = try? AVAudioPlayer(contentsOf: url) else {
            problem = L("Could not test this device.")
            return
        }
        if !model.demo, let id = Devices.shared.usedSpeaker, id != "default" {
            guard let name = Devices.shared.speakers.first(where: { $0.id == id })?.name,
                  let uid = Self.outputUID(name) else {
                problem = L("Could not test this device.")
                return
            }
            sound.currentDevice = uid
            guard sound.currentDevice == uid else {
                problem = L("Could not test this device.")
                return
            }
        }
        player = sound
        if !sound.play() { problem = L("Could not test this device.") }
    }

    /// The player takes a Core Audio UID, whereas WebRTC lists the device name.
    private static func outputUID(_ name: String) -> String? {
        let system = AudioObjectID(kAudioObjectSystemObject)
        var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices, mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return nil }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &ids) == noErr else { return nil }
        func string(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
            var key = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
            var value: Unmanaged<CFString>?
            var length = UInt32(MemoryLayout.size(ofValue: value))
            guard AudioObjectGetPropertyData(id, &key, 0, nil, &length, &value) == noErr else { return nil }
            return value?.takeRetainedValue() as String?
        }
        let matching = ids.filter { id in
            var streams = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreams, mScope: kAudioDevicePropertyScopeOutput, mElement: 0)
            var bytes: UInt32 = 0
            return AudioObjectGetPropertyDataSize(id, &streams, 0, nil, &bytes) == noErr && bytes > 0
                && string(id, kAudioObjectPropertyName) == name
        }
        guard matching.count == 1, let id = matching.first else { return nil }
        return string(id, kAudioDevicePropertyDeviceUID)
    }
}
