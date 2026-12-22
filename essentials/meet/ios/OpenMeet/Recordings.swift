import SwiftUI

struct RecordingsSection: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let room: RoomView
    @State private var loading = false
    @State private var problem: String?

    var body: some View {
        if room.recordingNow || room.hasRecording || room.transcriptCapture != nil || room.transcriptPending {
            Section(L("Recordings")) {
                if room.recordingNow { Label(L("Recording"), systemImage: "record.circle").foregroundStyle(.red) }
                if let recording = room.recording {
                    if model.demo {
                        Text(L("Video playback is unavailable in the demo."))
                    } else {
                        Button(action: play) { Label(L("Play"), systemImage: "play.circle") }.disabled(loading)
                        Text(recording.name).font(.caption).foregroundStyle(.secondary)
                    }
                } else if room.hasRecording {
                    Text(L("Recording unavailable."))
                }
                if let problem { Text(problem).foregroundStyle(.red) }
                if room.transcriptPending { Text(L("Preparing transcript…")) }
                if let capture = room.transcriptCapture {
                    NavigationLink(L("Transcript")) {
                        TranscriptView(key: room.key, capture: capture, partial: room.transcriptPartial).id(capture)
                    }
                }
            }
        }
    }

    private func play() {
        loading = true
        problem = nil
        let key = room.key
        Task {
            defer { loading = false }
            do {
                let link = try await model.engine.ask { try $0.recordingLink(key: key) }
                guard let url = URL(string: link), url.scheme == "https", url.host != nil else {
                    problem = L("Recording unavailable.")
                    return
                }
                openURL(url) { if !$0 { problem = L("Recording unavailable.") } }
            } catch { problem = error.words }
        }
    }
}

private struct TranscriptView: View {
    @Environment(AppModel.self) private var model
    let key: String
    let capture: String
    let partial: Bool
    @State private var lines: [TranscriptLine] = []
    @State private var next: UInt32? = 0
    @State private var loading = false
    @State private var problem: String?

    var body: some View {
        List {
            if partial { Text(L("This transcript is incomplete.")) }
            ForEach(lines.indices, id: \.self) { i in
                VStack(alignment: .leading) {
                    Text(lines[i].speaker).font(.headline)
                    Text(lines[i].text).textSelection(.enabled)
                }
            }
            if let problem { Text(problem).foregroundStyle(.red) }
            if loading { ProgressView() }
            else if next != nil { Button(L("Load more")) { Task { await load() } } }
            else if lines.isEmpty { Text(L("No transcript available.")) }
        }
        .navigationTitle(L("Transcript"))
        .task { if lines.isEmpty { await load() } }
    }

    private func load() async {
        guard let from = next, !loading else { return }
        loading = true
        defer { loading = false }
        let (key, capture) = (key, capture)
        do {
            let page = try await model.engine.ask { try $0.transcriptPage(key: key, capture: capture, from: from) }
            lines += page.lines
            next = page.next
            problem = nil
        } catch { problem = error.words }
    }
}
