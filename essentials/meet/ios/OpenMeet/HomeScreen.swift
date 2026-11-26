import SwiftUI
import UIKit

/// The meetings of every workspace in one list: running ones, what the calendars hold next, and
/// the person's meetings.
struct HomeScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        List(selection: $model.selected) {
            if !model.live.isEmpty {
                Section(L("Live now")) {
                    ForEach(model.live, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
            if !model.home.upcoming.isEmpty {
                Section(L("Coming up")) {
                    ForEach(model.home.upcoming, id: \.key) { UpcomingRow(item: $0) }
                }
            }
            if !model.others.isEmpty {
                Section(L("Your meetings")) {
                    ForEach(model.others, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
        }
        .listStyle(.insetGrouped)
        .overlay {
            if model.home.meetings.isEmpty && model.home.upcoming.isEmpty {
                if model.home.loading {
                    ProgressView()
                } else if let error = model.home.error {
                    ContentUnavailableView(L("Could not load the meetings."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ContentUnavailableView(L("No meetings yet"), systemImage: "video", description: Text(L("Start a meeting or join one with its code.")))
                }
            }
        }
        .refreshable { model.engine.refresh() }
        .navigationTitle("OpenMeet")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Section(model.account.name) {
                        ForEach(model.account.workspaces, id: \.id) { workspace in
                            Label(workspace.name, systemImage: workspace.state == .ready ? "building.2" : "exclamationmark.triangle")
                        }
                    }
                    Button(role: .destructive) { model.engine.signOut() } label: {
                        Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
                    }
                } label: {
                    Image(systemName: "person.crop.circle")
                }
                .accessibilityLabel(L("Account"))
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Button { model.showsJoin = true } label: { Label(L("Join with a code"), systemImage: "keyboard") }
                    .labelStyle(.titleAndIcon)
                Spacer()
                Button { model.showsNew = true } label: { Label(L("New meeting"), systemImage: "video.badge.plus") }
                    .labelStyle(.titleAndIcon)
                    .buttonStyle(.borderedProminent)
                    .disabled(model.workspaces.isEmpty)
            }
        }
    }
}

/// One of the person's meetings, with going in while it runs.
private struct MeetingRow: View {
    @Environment(AppModel.self) private var model
    let row: MeetingRowView

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: row.live ? "video.fill" : "video")
                .foregroundStyle(row.live ? Color.green : Color.accentColor)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title.isEmpty ? row.code : row.title).font(.body.weight(.medium)).lineLimit(1)
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            if row.hasRecording {
                Image(systemName: "film").foregroundStyle(.secondary).accessibilityLabel(L("Recording"))
            }
            if row.live {
                Button(L("Join")) { model.join(row.key) }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
                    .controlSize(.small)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        var parts: [String] = []
        if row.live {
            parts.append(L("In the call: %@", row.inCall.formatted()))
        } else if let start = row.start, let end = row.end {
            parts.append(whenText(start: start, end: end))
        } else {
            parts.append(row.code)
        }
        switch row.role {
        case .host: parts.append(L("Host"))
        case .cohost: parts.append(L("Co-host"))
        case .member: break
        }
        if !row.origin.isEmpty { parts.append(row.origin) }
        return parts.joined(separator: " · ")
    }
}

/// A video meeting from the person's calendars: their own opens, an invitation joins by its
/// code, any other link opens outside.
private struct UpcomingRow: View {
    @Environment(AppModel.self) private var model
    let item: UpcomingView

    var body: some View {
        Button(action: go) {
            HStack(spacing: 12) {
                Image(systemName: "calendar").foregroundStyle(Color.accentColor).frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.body.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                    Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                if item.meeting != nil || item.code != nil || item.url != nil {
                    Image(systemName: item.url != nil && item.meeting == nil && item.code == nil ? "arrow.up.right.square" : "chevron.right")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        var parts = [whenText(start: item.start, end: item.end, allDay: item.allDay)]
        if let label = item.label, !label.isEmpty { parts.append(label) }
        if !item.origin.isEmpty { parts.append(item.origin) }
        return parts.joined(separator: " · ")
    }

    private func go() {
        if let key = item.meeting {
            model.selected = key
        } else if let code = item.code {
            model.engine.enter(workspace: item.workspace, code: code, ask: false)
        } else if let link = item.url, let url = URL(string: link) {
            UIApplication.shared.open(url)
        }
    }
}

/// A new meeting the person hosts, in one of their workspaces; at once or for later.
struct NewMeetingSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var workspace = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField(L("Title (optional)"), text: $title)
                if model.workspaces.count > 1 {
                    Picker(L("Workspace"), selection: $workspace) {
                        ForEach(model.workspaces, id: \.id) { Text($0.name).tag($0.id) }
                    }
                }
                Section {
                    Button { create(join: true) } label: { Label(L("Start now"), systemImage: "video.fill") }
                    Button { create(join: false) } label: { Label(L("Create for later"), systemImage: "link") }
                }
            }
            .navigationTitle(L("New meeting"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
            }
            .onAppear { if workspace.isEmpty { workspace = model.workspaces.first?.id ?? "" } }
        }
        .presentationDetents([.medium, .large])
    }

    private func create(join: Bool) {
        guard !workspace.isEmpty else { return }
        model.engine.create(workspace: workspace, title: title.trimmingCharacters(in: .whitespacesAndNewlines), join: join)
        dismiss()
    }
}

/// Getting into a meeting by its code or link.
struct JoinSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var code = ""
    @State private var workspace = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(L("abc-defg-hij or a link"), text: $code)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.asciiCapable)
                        .focused($focused)
                        .submitLabel(.join)
                        .onSubmit(join)
                } footer: {
                    Text(L("The code is in the meeting's link."))
                }
                if model.workspaces.count > 1 {
                    Picker(L("Workspace"), selection: $workspace) {
                        ForEach(model.workspaces, id: \.id) { Text($0.name).tag($0.id) }
                    }
                }
            }
            .navigationTitle(L("Join with a code"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Join"), action: join).disabled(code.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if workspace.isEmpty { workspace = model.workspaces.first?.id ?? "" }
                focused = true
            }
        }
        .presentationDetents([.medium])
    }

    private func join() {
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !workspace.isEmpty else { return }
        model.engine.enter(workspace: workspace, code: text, ask: false)
        dismiss()
    }
}

/// While the app or a host decides whether the person may come in.
struct EnteringSheet: View {
    @Environment(AppModel.self) private var model
    let entering: EnterView

    var body: some View {
        VStack(spacing: 16) {
            switch entering.state {
            case .asking, .waiting:
                ProgressView().controlSize(.large)
                Text(entering.state == .asking ? L("Getting you in …") : L("Waiting for a host to let you in …"))
                    .multilineTextAlignment(.center)
            case .declined:
                Image(systemName: "hand.raised.slash").font(.system(size: 44)).foregroundStyle(.secondary)
                Text(L("A host did not let you in.")).multilineTextAlignment(.center)
                Button(L("Ask again")) { model.engine.enter(workspace: entering.workspace, code: entering.code, ask: true) }
                    .buttonStyle(.borderedProminent)
            }
            Text(entering.code).font(.callout.monospaced()).foregroundStyle(.secondary)
            Button(L("Cancel")) { model.engine.cancelEnter() }
        }
        .padding(28)
        .presentationDetents([.height(280)])
        .interactiveDismissDisabled()
    }
}
