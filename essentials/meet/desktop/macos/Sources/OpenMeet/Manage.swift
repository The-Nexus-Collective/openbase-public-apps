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
                if room.canEdit {
                    Menu(content: actions) { Image(systemName: "ellipsis.circle") }
                        .menuStyle(.borderlessButton)
                        .menuIndicator(.hidden)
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
                        .toggleStyle(.checkbox)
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
        .frame(width: 420, height: 440)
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

/// Getting people outside the workspace in: the invitation by mail and dialling in by phone.
struct OutsideRows: View {
    @Environment(AppModel.self) private var model
    let room: RoomView
    @State private var mails = false

    var body: some View {
        if room.canEdit && room.guestLink != nil {
            Button { mails = true } label: { Label(L("Invite by email …"), systemImage: "envelope") }
                .sheet(isPresented: $mails) { MailSheet(key: room.key).environment(model) }
        }
        if room.canEdit {
            Toggle(isOn: Binding(get: { room.dialIn != nil }, set: { model.engine.dialIn(key: room.key, open: $0, renew: false) })) {
                Text(L("Dial-in by phone"))
                Text(L("Callers dial a number and type the PIN; they join without the waiting room."))
            }
        }
        if let dialIn = room.dialIn {
            DialInRows(dialIn: dialIn)
            if room.canEdit {
                Button { model.engine.dialIn(key: room.key, open: true, renew: true) } label: {
                    Label(L("New PIN"), systemImage: "arrow.triangle.2.circlepath")
                }
            }
        }
    }
}

/// Sends the guest link and the dial-in from the person's own mailbox.
private struct MailSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let key: String
    @State private var addresses = ""
    @State private var note = ""
    @State private var problem: String?
    @State private var sending = false

    var body: some View {
        NavigationStack {
            Form {
                if let problem { Text(problem).foregroundStyle(.red) }
                Section {
                    TextField(L("Email addresses"), text: $addresses, prompt: Text(L("name@example.com, …")), axis: .vertical)
                    TextField(L("Message (optional)"), text: $note, axis: .vertical).lineLimit(3...8)
                } footer: {
                    Text(L("Sends the guest link and dial-in from your mailbox."))
                }
            }
            .navigationTitle(L("Invite by email"))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Send"), action: send)
                        .disabled(sending || addresses.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 440, height: 300)
    }

    private func send() {
        sending = true
        let (key, addresses, note) = (key, addresses, note)
        Task {
            do {
                try await model.engine.ask { try $0.mailGuests(key: key, addresses: addresses, note: note) }
                dismiss()
            } catch {
                problem = error.words
                sending = false
            }
        }
    }
}

/// What is left of a meeting's earlier calls: its recording, and who was in when.
struct AfterwardsSection: View {
    @Environment(AppModel.self) private var model
    let room: RoomView
    @State private var history = false

    var body: some View {
        Section {
            if let recording = room.recording {
                RecordingRow(key: room.key, title: room.title.isEmpty ? room.code : room.title, recording: recording)
            }
            Button { history = true } label: { Label(L("History"), systemImage: "clock.arrow.circlepath") }
                .sheet(isPresented: $history) { HistorySheet(room: room).environment(model) }
            // The panel these apps have beside the call is the workspace's, in the browser.
            if room.addons, let link = URL(string: room.link) {
                Link(destination: link) { Label(L("Apps in this meeting"), systemImage: "puzzlepiece.extension") }
            }
        }
    }
}

private struct HistorySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let room: RoomView
    @State private var past: [PastMeetingView]?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Form {
                if let problem {
                    Text(problem).foregroundStyle(.red)
                } else if let past, past.isEmpty {
                    Text(L("No meeting has taken place in this room yet.")).foregroundStyle(.secondary)
                } else if let past {
                    ForEach(past, id: \.id) { call in
                        Section {
                            ForEach(Array(call.people.enumerated()), id: \.offset) { _, person in
                                LabeledContent(person.name) { Text(stay(person)).monospacedDigit() }
                            }
                        } header: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Date(seconds: call.started).formatted(date: .complete, time: .shortened))
                                Text(summary(call)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .navigationTitle(L("History"))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
            }
        }
        .formStyle(.grouped)
        .frame(width: 460, height: 480)
        .task {
            let key = room.key
            do {
                past = try await model.engine.ask { try $0.pastMeetings(key: key) }
            } catch {
                problem = error.words
            }
        }
    }

    private func summary(_ call: PastMeetingView) -> String {
        let length = call.ended.map { lengthText(seconds: $0 - call.started) } ?? L("In progress")
        return [length, L("up to %@ at once", call.peak.formatted())].joined(separator: " · ")
    }

    private func stay(_ person: PastPersonView) -> String {
        let times = [person.joined, person.left].compactMap { $0 }.map { Date(seconds: $0).formatted(date: .omitted, time: .shortened) }.joined(separator: " – ")
        return switch person.kind {
        case .guest: [L("Guest"), times].joined(separator: " · ")
        case .phone: [L("By phone"), times].joined(separator: " · ")
        default: times
        }
    }
}

/// "1 h 20 min", as the person's language writes it.
func lengthText(seconds: Int64) -> String {
    Duration.seconds(max(60, seconds)).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
}
