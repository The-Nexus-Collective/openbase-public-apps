import SwiftUI

/// One of the person's meetings, with going in while it runs.
struct MeetingRow: View {
    @Environment(AppModel.self) private var model
    let row: MeetingRowView
    var occurrence: UpcomingView?

    var body: some View {
        AdaptiveRow {
            Image(systemName: row.live ? "video.fill" : "video")
                .foregroundStyle(row.live ? Color.green : Color.accentColor)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(occurrence?.title ?? (row.title.isEmpty ? row.code : row.title)).font(.body.weight(.medium)).fixedSize(horizontal: false, vertical: true)
                Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 4)
            if row.hasRecording {
                Image(systemName: "film").foregroundStyle(.secondary).accessibilityLabel(L("Recording"))
            }
            if row.live {
                Button(model.joinLabel(row.key)) { model.join(row.key) }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.action)
                    .controlSize(.small)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        var parts: [String] = []
        if row.live {
            let count = model.meeting.flatMap { $0.roomKey == row.key && $0.phase == .live ? $0.people.count : nil }
            parts.append(L("In the call: %@", (count ?? Int(row.inCall)).formatted()))
        } else if let occurrence {
            parts.append(whenText(start: occurrence.start, end: occurrence.end, allDay: occurrence.allDay))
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
/// code, one the Calendar app holds joins here through it, any other link opens outside.
struct UpcomingRow: View {
    @Environment(AppModel.self) private var model
    let item: UpcomingView

    var body: some View {
        Button(action: go) {
            HStack(spacing: 12) {
                Image(systemName: "calendar").foregroundStyle(Color.accentColor).frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.body.weight(.medium)).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
                    Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 4)
                if item.meeting != nil || item.code != nil || item.url != nil {
                    Image(systemName: item.url != nil && item.meeting == nil && item.code == nil && !item.calendarCall ? "arrow.up.right.square" : "chevron.right")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
            }
            // In a button the levels would follow the accent; the row reads as text.
            .foregroundStyle(Color.primary)
        }
        .accessibilityElement(children: .combine)
        // A selectable list takes the row's id as its tag, and an event's key is no meeting.
        .selectionDisabled()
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
        } else if item.url != nil || item.calendarCall {
            model.engine.joinUpcoming(key: item.key)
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
                    Button { create(join: false) } label: { Label(L("Create a link for later"), systemImage: "link") }
                    Button {
                        dismiss()
                        model.planning = Planning(workspace: workspace, title: title)
                    } label: { Label(L("Schedule in the calendar"), systemImage: "calendar.badge.plus") }
                } footer: {
                    Text(L("You host it. Colleagues join with the link or the code."))
                }
            }
            .navigationTitle(L("New meeting"))
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
            }
            .onAppear { if workspace.isEmpty { workspace = model.shownWorkspace ?? model.workspaces.first?.id ?? "" } }
        }
        .presentationDetents([.medium, .large])
        .sheetSize(width: 420, height: 350)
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
                        .codeField()
                        .focused($focused)
                        .submitLabel(.join)
                        .onSubmit(join)
                        .onChange(of: code) { model.joinError = nil }
                } footer: {
                    if let problem = model.joinError {
                        Text(problem).foregroundStyle(.red)
                    } else {
                        Text(L("The code is in the meeting's link."))
                    }
                }
                if model.workspaces.count > 1 {
                    Picker(L("Workspace"), selection: $workspace) {
                        ForEach(model.workspaces, id: \.id) { Text($0.name).tag($0.id) }
                    }
                }
            }
            .disabled(model.entering != nil)
            .overlay { if model.entering != nil { ProgressView() } }
            .onChange(of: workspace) { model.joinError = nil }
            .navigationTitle(L("Join with a code"))
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { model.engine.cancelEnter(); dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Join"), action: join).disabled(model.entering != nil || code.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if workspace.isEmpty { workspace = model.shownWorkspace ?? model.workspaces.first?.id ?? "" }
                model.joinError = nil
                focused = true
            }
        }
        .interactiveDismissDisabled(model.entering != nil)
        .presentationDetents([.medium, .large])
        .sheetSize(width: 420, height: 260)
    }

    private func join() {
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !workspace.isEmpty else { return }
        guard model.entering == nil else { return }
        guard validMeetingEntry(text: text) else {
            model.joinError = L("Enter a meeting code like abc-defg-hij or paste the full meeting link.")
            return
        }
        model.joinError = nil
        model.engine.enter(workspace: workspace, code: text, ask: false)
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
                .fixedSize(horizontal: false, vertical: true).truncationMode(.middle)
            Button(L("Cancel")) { model.engine.cancelEnter() }
        }
        .padding(28)
        .frame(minWidth: 320)
        .presentationDetents([.height(280)])
        .interactiveDismissDisabled()
    }
}

struct AdaptiveRow<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    @ViewBuilder let content: () -> Content

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 10))
        layout { content() }
    }
}
