import SwiftUI

/// Who belongs to a meeting: the hosts change who helps them, and they and the co-hosts invite
/// colleagues and take invitations back.
struct PeopleSection: View {
    @Environment(AppModel.self) private var model
    let room: RoomView
    @State private var invites = false

    var body: some View {
        Section {
            LabeledContent(room.host, value: L("Host"))
            ForEach(room.cohosts, id: \.id) { person in
                row(person, L("Co-host")) {
                    Button(L("Remove as co-host")) { model.engine.setCohost(key: room.key, person: person.id, on: false) }
                }
            }
            ForEach(room.members, id: \.id) { person in
                row(person, nil) {
                    if room.role != .member {
                        Button(L("Make co-host")) { model.engine.setCohost(key: room.key, person: person.id, on: true) }
                    }
                    Button(L("Remove invitation"), role: .destructive) { model.engine.uninvite(key: room.key, person: person.id) }
                }
            }
            if room.canEdit {
                Button { invites = true } label: { Label(L("Invite colleagues …"), systemImage: "person.badge.plus") }
            }
        } header: {
            Text(L("People"))
        } footer: {
            if room.openToWorkspace {
                Text(L("Everyone in %@ may join", room.workspaceName))
            }
        }
        .sheet(isPresented: $invites) { InviteSheet(room: room).environment(model) }
    }

    private func row(_ person: RoomPersonView, _ role: String?, @ViewBuilder _ actions: () -> some View) -> some View {
        LabeledContent(person.name) {
            HStack(spacing: 8) {
                if let role { Text(role) }
                if room.canEdit && (role == nil || room.role != .member) {
                    Menu(content: actions) { Image(systemName: "ellipsis.circle") }
                        #if os(macOS)
                        .menuStyle(.borderlessButton)
                        .menuIndicator(.hidden)
                        #endif
                        .fixedSize()
                        .help(L("More"))
                        .accessibilityLabel(L("More"))
                }
            }
        }
    }
}

/// Colleagues of the workspace to invite, several at once.
private struct InviteSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let room: RoomView
    @State private var query = ""
    @State private var found: [RoomPersonView] = []
    @State private var chosen: [RoomPersonView] = []
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(L("Search"), text: $query, prompt: Text(L("Name or email address")))
                } footer: {
                    Text(L("Invited people see the meeting on their home page and come in without asking."))
                }
                if let problem { Text(problem).foregroundStyle(.red) }
                Section {
                    ForEach(chosen + found.filter { person in !chosen.contains { $0.id == person.id } }, id: \.id) { person in
                        Toggle(person.name, isOn: Binding(
                            get: { chosen.contains { $0.id == person.id } },
                            set: { on in if on { chosen.append(person) } else { chosen.removeAll { $0.id == person.id } } }
                        ))
                        #if os(macOS)
                        .toggleStyle(.checkbox)
                        #endif
                    }
                }
            }
            .navigationTitle(L("Invite colleagues"))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Invite")) {
                        model.engine.invite(key: room.key, people: chosen.map(\.id))
                        dismiss()
                    }
                    .disabled(chosen.isEmpty)
                }
            }
        }
        .formStyle(.grouped)
        .sheetSize(width: 420, height: 440)
        .task(id: query) { await search() }
    }

    private func search() async {
        if !query.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }
        guard !Task.isCancelled else { return }
        let (workspace, text) = (room.workspace, query.trimmingCharacters(in: .whitespaces))
        do {
            let people = try await model.engine.ask { try $0.findPeople(workspace: workspace, query: text) }
            guard !Task.isCancelled else { return }
            let there = Set((room.cohosts + room.members).map(\.id))
            found = people.filter { !there.contains($0.id) && $0.name != room.host }
            problem = nil
        } catch {
            if !Task.isCancelled { problem = error.words }
        }
    }
}
