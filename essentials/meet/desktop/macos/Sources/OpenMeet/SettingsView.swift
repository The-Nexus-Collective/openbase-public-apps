import SwiftUI

/// How the person goes into the calls of a workspace, kept by Meet for every device; for the
/// workspace's admins also which apps may write along and how long their sound stays.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var workspace = ""
    @State private var writers: TranscribersView?
    @State private var problem: String?

    /// 0 deletes the sound once the transcript is written.
    private static let days: [UInt32] = [0, 7, 30, 90, 365]

    var body: some View {
        Form {
            if model.workspaces.count > 1 {
                Picker(L("Workspace"), selection: $workspace) {
                    ForEach(model.workspaces, id: \.id) { Text($0.name).tag($0.id) }
                }
            }
            if let space = model.workspaces.first(where: { $0.id == workspace }) {
                joining(space)
            } else {
                Text(model.account.phase == .ready ? L("No meetings yet") : L("Sign in with OpenBase.one")).foregroundStyle(.secondary)
            }
            if let writers { admin(writers) }
        }
        .formStyle(.grouped)
        .frame(width: 500)
        .frame(minHeight: 320, maxHeight: 640)
        .onAppear { if workspace.isEmpty { workspace = model.shownWorkspace ?? model.workspaces.first?.id ?? "" } }
        .task(id: workspace) { await load() }
    }

    private func joining(_ space: WorkspaceView) -> some View {
        Section(L("When joining")) {
            Toggle(L("Camera on"), isOn: preference(space, \.camera))
            Toggle(L("Microphone on"), isOn: preference(space, \.microphone))
            Toggle(isOn: preference(space, \.skipPreview)) {
                Text(L("Join without the preview"))
                Text(L("Straight into the meeting with your default devices."))
            }
            Picker(L("Layout"), selection: preference(space, \.speakerLayout)) {
                Text(L("Tiles")).tag(false)
                Text(L("Speaker view")).tag(true)
            }
        }
    }

    @ViewBuilder
    private func admin(_ writers: TranscribersView) -> some View {
        Section {
            if writers.apps.isEmpty {
                Text(L("No app in the workspace asks for this.")).foregroundStyle(.secondary)
            }
            ForEach(writers.apps, id: \.id) { app in
                Toggle(app.name, isOn: Binding(get: { app.allowed }, set: { allow(app, $0) }))
            }
        } header: {
            Text(L("Apps that may transcribe meetings"))
        } footer: {
            Text(L("An allowed app can capture each person’s sound in meetings and turn it into a transcript. Everyone in the meeting then sees “Transcript”."))
        }
        Section {
            Picker(L("Keep the sound"), selection: Binding(get: { writers.soundDays }, set: keep)) {
                ForEach(Self.days + (Self.days.contains(writers.soundDays) ? [] : [writers.soundDays]), id: \.self) { Text(Self.name($0)).tag($0) }
            }
            if let problem { Text(problem).foregroundStyle(.red) }
        } footer: {
            Text(L("The sound of a transcript is deleted after this; the transcript stays.") + " " + L("Only workspace admins see and change this."))
        }
    }

    private static func name(_ days: UInt32) -> String {
        days == 0 ? L("Only until the transcript is done") : days == 365 ? L("One year") : L("%@ days", days.formatted())
    }

    private func preference(_ space: WorkspaceView, _ value: WritableKeyPath<JoinPreferences, Bool>) -> Binding<Bool> {
        Binding(get: { space.preferences[keyPath: value] }, set: {
            var new = space.preferences
            new[keyPath: value] = $0
            model.engine.savePreferences(workspace: space.id, preferences: new)
        })
    }

    /// Only the workspace's admins get an answer; for everyone else the section stays away.
    private func load() async {
        writers = nil
        problem = nil
        guard !workspace.isEmpty else { return }
        let workspace = workspace
        let answer = try? await model.engine.ask { try $0.transcribers(workspace: workspace) }
        if workspace == self.workspace { writers = answer }
    }

    private func allow(_ app: TranscriberView, _ allowed: Bool) {
        let workspace = workspace
        change { try $0.allowTranscriber(workspace: workspace, app: app.id, allowed: allowed) }
    }

    private func keep(_ days: UInt32) {
        let workspace = workspace
        change { try $0.keepSound(workspace: workspace, days: days) }
    }

    private func change(_ work: @escaping @Sendable (Engine) throws -> Void) {
        Task {
            var failure: String?
            do { try await model.engine.ask(work) } catch { failure = error.words }
            await load()
            problem = failure
        }
    }
}
