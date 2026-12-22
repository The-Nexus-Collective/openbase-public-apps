import AVKit
import SwiftUI

/// The recordings of the person's meetings, the newest first.
struct RecordingsWindow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let rooms = model.home.meetings.filter(\.hasRecording).sorted { $0.recent > $1.recent }
        Form {
            if !rooms.isEmpty {
                Section {
                    ForEach(rooms, id: \.key) { room in
                        RecordingRow(key: room.key, title: room.title.isEmpty ? room.code : room.title, detail: room.origin.isEmpty ? nil : room.origin) {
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
    }
}

/// One recording: watching it, saving it as a file and, in the list of all, opening its meeting.
struct RecordingRow: View {
    @Environment(AppModel.self) private var model
    let key: String
    let title: String
    var recording: RecordingView?
    var detail: String?
    var open: (() -> Void)?
    @State private var watched: Watched?
    @State private var busy = false

    struct Watched: Identifiable {
        let id: URL
    }

    var body: some View {
        LabeledContent {
            HStack(spacing: 6) {
                if busy { ProgressView().controlSize(.small) }
                Button(L("Play"), systemImage: "play.fill") { Task { watched = await link().map(Watched.init) } }
                Button(L("Download"), systemImage: "arrow.down.circle") { Task { await save() } }
                if let open { Button(L("Open meeting"), systemImage: "arrow.up.forward.app", action: open) }
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .disabled(busy)
        } label: {
            Label {
                Text(open == nil ? L("Recording") : title)
                if let detail = detail ?? size { Text(detail).font(.caption).foregroundStyle(.secondary) }
            } icon: {
                Image(systemName: "film")
            }
        }
        .sheet(item: $watched) { Player(title: title, url: $0.id) }
    }

    private var size: String? {
        guard let recording else { return nil }
        let size = Int64(recording.size).formatted(.byteCount(style: .file))
        return recording.at.map { L("%1$@ · %2$@", Date(seconds: $0).formatted(date: .abbreviated, time: .shortened), size) } ?? size
    }

    private func link() async -> URL? {
        busy = true
        defer { busy = false }
        let key = key
        do {
            return URL(string: try await model.engine.ask { try $0.recordingLink(key: key) })
        } catch {
            model.say(error.words)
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
            let (fetched, answer) = try await URLSession.shared.download(from: url)
            guard (answer as? HTTPURLResponse).map({ $0.statusCode == 200 }) ?? true else { throw URLError(.badServerResponse) }
            // Stage on the destination volume so even a failed cross-volume copy keeps the original.
            let files = FileManager.default
            let folder = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: file, create: true)
            defer { try? files.removeItem(at: folder) }
            let staged = folder.appendingPathComponent("recording")
            try files.moveItem(at: fetched, to: staged)
            if files.fileExists(atPath: file.path) {
                _ = try files.replaceItemAt(file, withItemAt: staged)
            } else {
                try files.moveItem(at: staged, to: file)
            }
            model.say(L("Saved"))
        } catch {
            model.say(error.words)
        }
    }
}

private struct Player: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let url: URL
    @State private var player: AVPlayer?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.headline).lineLimit(1)
                Spacer()
                Button(L("Done")) { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(12)
            VideoPlayer(player: player)
        }
        .frame(minWidth: 720, minHeight: 460)
        .onAppear {
            player = AVPlayer(url: url)
            player?.play()
        }
        .onDisappear { player?.pause() }
    }
}
