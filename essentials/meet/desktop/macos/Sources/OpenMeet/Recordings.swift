import AVKit
import SwiftUI

enum MeetMedia {
    static let clip = resource("design-review", "mp4")
    static let tone = resource("hand-raised", "wav")

    private static func resource(_ name: String, _ ext: String) -> URL? {
        if let url = Bundle.main.url(forResource: name, withExtension: ext) { return url }
        #if DEBUG
        // swift run and the tests run without the resources that build.sh places in the app.
        let mac = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../..")
        let folder = ext == "wav" ? mac.appendingPathComponent("../../ios/OpenMeet") : mac
        return folder.appendingPathComponent(name).appendingPathExtension(ext).standardizedFileURL
        #else
        return nil
        #endif
    }
}

/// The recordings of the person's meetings, the newest first.
struct RecordingsWindow: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let rooms = model.home.meetings.filter { room in
            room.hasRecording && (model.shownWorkspace == nil || model.shownWorkspace == room.workspace)
        }.sorted { ($0.recordedAt ?? $0.recent) > ($1.recordedAt ?? $1.recent) }
        Form {
            if !rooms.isEmpty {
                Section {
                    ForEach(rooms, id: \.key) { room in
                        RecordingRow(key: room.key, title: room.title.isEmpty ? room.code : room.title,
                                     detail: room.origin, recordedAt: room.recordedAt, fileSize: room.recordingSize) {
                            board.query = ""
                            model.selected = room.key
                            openWindow(id: "main")
                        }
                    }
                }
            }
        }
        .formStyle(.grouped)
        .overlay {
            if rooms.isEmpty {
                ContentUnavailableView(L("No recordings yet"), systemImage: "film", description: Text(L("Hosts record a meeting with the record button in the call. Finished recordings show up here, and you are notified.")))
            }
        }
        .navigationTitle(L("Recordings"))
        .navigationSubtitle(model.shownWorkspace.map(model.workspaceName) ?? L("All workspaces"))
    }
}

/// One recording: watching it, saving it as a file and, in the list of all, opening its meeting.
struct RecordingRow: View {
    @Environment(AppModel.self) private var model
    let key: String
    let title: String
    var recording: RecordingView?
    var detail: String?
    var recordedAt: Int64?
    var fileSize: UInt64?
    var open: (() -> Void)?
    @State private var problem: String?
    @State private var watched: Watched?
    @State private var busy = false

    struct Watched: Identifiable {
        let id: URL
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "film").foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 3) {
                Text(open == nil ? L("Recording") : title)
                if !metadata.isEmpty { Text(metadata).font(.caption).foregroundStyle(.secondary) }
                if let problem { Text(problem).foregroundStyle(.red).font(.caption) }
            }
            Spacer()
            HStack(spacing: 12) {
                if busy { ProgressView().controlSize(.small) }
                Button(L("Play"), systemImage: "play.fill") { Task { watched = await link().map(Watched.init) } }
                    .help(L("Play"))
                Button(L("Download"), systemImage: "arrow.down.circle") { Task { await save() } }
                    .help(L("Download"))
                if let open {
                    Button(L("Open meeting"), systemImage: "arrow.up.forward.app", action: open)
                        .help(L("Open meeting"))
                }
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .disabled(busy)
        }
        .accessibilityElement(children: .contain)
        .sheet(item: $watched) { Player(title: title, url: $0.id, refresh: link) }
    }

    private var sample: URL? {
        model.demo ? MeetMedia.clip : nil
    }

    private var metadata: String {
        var parts = [String]()
        if let detail, !detail.isEmpty { parts.append(detail) }
        if let at = recording?.at ?? recordedAt { parts.append(Date(seconds: at).formatted(date: .abbreviated, time: .shortened)) }
        if let sample {
            parts.append(L("Demo recording"))
            parts.append(Duration.seconds(8).formatted(.units(width: .abbreviated)))
            if let bytes = try? sample.resourceValues(forKeys: [.fileSizeKey]).fileSize {
                parts.append(bytes.formatted(.byteCount(style: .file)))
            }
        } else if let bytes = recording?.size ?? fileSize {
            parts.append(Int64(clamping: bytes).formatted(.byteCount(style: .file)))
        }
        return parts.joined(separator: " · ")
    }

    private func link() async -> URL? {
        problem = nil
        if model.demo {
            if sample == nil { problem = L("Could not open this recording. Try again.") }
            return sample
        }
        busy = true
        defer { busy = false }
        let key = key
        do {
            let address = try await model.engine.ask { try $0.recordingLink(key: key) }
            guard let url = URL(string: address), ["https", "http"].contains(url.scheme) else { throw URLError(.badURL) }
            return url
        } catch {
            problem = L("Could not open this recording. Try again.")
            return nil
        }
    }

    private func save() async {
        guard let url = await link() else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = recording?.name ?? title.replacingOccurrences(of: "/", with: "-") + ".mp4"
        guard panel.runModal() == .OK, let file = panel.url else { return }
        busy = true
        defer { busy = false }
        do {
            // Stage on the destination volume so even a failed cross-volume copy keeps the original.
            let files = FileManager.default
            let folder = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: file, create: true)
            defer { try? files.removeItem(at: folder) }
            let staged = folder.appendingPathComponent("recording")
            if url.isFileURL {
                try files.copyItem(at: url, to: staged)
            } else {
                let (fetched, answer) = try await URLSession.shared.download(from: url)
                guard (answer as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                try files.moveItem(at: fetched, to: staged)
            }
            if files.fileExists(atPath: file.path) {
                _ = try files.replaceItemAt(file, withItemAt: staged)
            } else {
                try files.moveItem(at: staged, to: file)
            }
            model.say(L("Saved"))
        } catch {
            problem = L("The recording could not be saved.")
        }
    }
}

private struct Player: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let url: URL
    let refresh: () async -> URL?
    @State private var failed = false
    @State private var attempt = 0
    @State private var player: AVPlayer?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.headline).lineLimit(1)
                Spacer()
                Button(L("Done")) { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(12)
            if failed {
                ContentUnavailableView {
                    Label(L("Could not open this recording. Try again."), systemImage: "film")
                } actions: {
                    Button(L("Try again")) { attempt += 1 }
                }
            } else {
                VideoPlayer(player: player)
            }
        }
        .frame(minWidth: 720, minHeight: 460)
        .task(id: attempt) {
            failed = false
            let address = attempt == 0 ? url : await refresh()
            guard !Task.isCancelled, let address else { failed = true; return }
            let item = AVPlayerItem(url: address)
            let current = AVPlayer(playerItem: item)
            player = current
            current.play()
            for await status in item.publisher(for: \.status, options: [.initial, .new]).values {
                if status == .failed {
                    current.pause()
                    failed = true
                    break
                }
            }
        }
        .onDisappear { player?.pause() }
    }
}
