import AVFoundation
import SwiftUI

/// The recording stays local until the person attaches it to the current draft.
struct VoiceRecording: View {
    let model: AppModel
    let attach: (URL) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".m4a")
    @State private var recorder: AVAudioRecorder?
    @State private var player: AVAudioPlayer?
    @State private var error: String?
    @State private var active = false
    @State private var ownsSession = false
    @State private var requesting = false

    var body: some View {
        VStack(spacing: 20) {
            Text(L("Voice message")).font(.headline)
            if let error { Text(error).multilineTextAlignment(.center) }
            if let recorder {
                Label(L("Recording…"), systemImage: "waveform").foregroundStyle(.red)
                Button(L("Stop")) { finish(recorder) }
            } else if let player {
                Button(L("Play recording")) {
                    player.currentTime = 0
                    player.play()
                }
                Button(L("Attach")) {
                    player.stop()
                    attach(url)
                    dismiss()
                }.buttonStyle(.borderedProminent)
            } else {
                Button(L("Start recording")) {
                    requesting = true
                    Task {
                        let allowed = await AVAudioApplication.requestRecordPermission()
                        requesting = false
                        guard active, model.call.view == nil, !model.call.open else { return }
                        do {
                            guard allowed else { throw CocoaError(.fileWriteNoPermission) }
                            let session = AVAudioSession.sharedInstance()
                            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
                            try session.setActive(true)
                            ownsSession = true
                            let audio = try AVAudioRecorder(url: url, settings: [
                                AVFormatIDKey: kAudioFormatMPEG4AAC,
                                AVSampleRateKey: 44100,
                                AVNumberOfChannelsKey: 1
                            ])
                            guard audio.record() else { throw CocoaError(.fileWriteUnknown) }
                            error = nil
                            recorder = audio
                            UIApplication.shared.isIdleTimerDisabled = true
                        } catch {
                            self.error = L("Recording unavailable. Check device permissions and end any active call.")
                        }
                    }
                }.disabled(requesting)
            }
            Button(L("Discard"), role: .destructive) { dismiss() }
        }
        .padding()
        .onAppear { active = true }
        // Only Attach and Discard end a recording: a swipe down or a locked phone must not lose it.
        .interactiveDismissDisabled(recorder != nil || player != nil)
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
            if let recorder { finish(recorder) }
            player?.pause()
        }
        .onChange(of: model.call.open) { _, open in if open { cleanup(); dismiss() } }
        .onDisappear { cleanup() }
    }

    private func finish(_ recording: AVAudioRecorder) {
        recording.stop()
        recorder = nil
        UIApplication.shared.isIdleTimerDisabled = false
        do {
            let preview = try AVAudioPlayer(contentsOf: url)
            guard preview.duration > 0 else { throw CocoaError(.fileReadCorruptFile) }
            player = preview
        } catch { self.error = L("Couldn’t save the recording. Try again.") }
    }

    private func cleanup() {
        guard active else { return }
        active = false
        UIApplication.shared.isIdleTimerDisabled = false
        recorder?.stop()
        player?.stop()
        if ownsSession, !model.call.open, model.call.view == nil {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        try? FileManager.default.removeItem(at: url)
    }
}
