import SwiftUI

/// A meeting: going in, its links, who asks to come in, who belongs to it, and for its hosts its
/// settings.
struct RoomScreen: View {
    @Environment(AppModel.self) private var model
    @State private var confirmsRemove = false
    @State private var replacing = false
    @State private var confirmsEnd = false
    @State private var title = ""
    @FocusState private var editsTitle: Bool

    var body: some View {
        if let room = model.room {
            content(room)
                #if os(iOS)
                // The header carries the name in large; the bar stays empty, as in Calendar.
                .navigationTitle("")
                #else
                .navigationTitle(room.title.isEmpty ? room.code : room.title)
                #endif
                .inlineTitle()
                #if os(iOS)
                .toolbar {
                    if let url = URL(string: room.link) {
                        ToolbarItem(placement: .topBarTrailing) {
                            ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }
                                .accessibilityLabel(L("Share link with colleagues"))
                        }
                    }
                }
                #endif
                .onAppear { title = room.title }
                .onChange(of: room.title) { _, new in title = new }
        } else {
            ProgressView()
        }
    }

    private func content(_ room: RoomView) -> some View {
        Form {
            #if os(macOS)
            Section {
                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        let active = model.meeting.flatMap { $0.roomKey == room.key && $0.running ? $0 : nil }
                        let names = active?.people.map(\.name) ?? room.inCall.map(\.name)
                        if room.live || active != nil {
                            Label(L("In the call: %@", names.count.formatted()), systemImage: "dot.radiowaves.left.and.right")
                                .font(.title3.weight(.semibold))
                                .foregroundStyle(.green)
                        } else if let start = room.start, let end = room.end {
                            Text(whenText(start: start, end: end)).font(.title3.weight(.semibold))
                        }
                        if !names.isEmpty {
                            Text(names.formatted(.list(type: .and))).foregroundStyle(.secondary)
                        } else {
                            Text(L("%1$@ · %2$@", room.workspaceName, room.host)).foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 8)
                    Button { model.join(room.key) } label: {
                        Label(model.joinLabel(room.key), systemImage: "video.fill").font(.headline).padding(.horizontal, 6)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .controlSize(.large)
                    .tint(.action)
                }
                .padding(.vertical, 6)
            }
            #else
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    if room.live {
                        Label(L("In the call: %@", room.inCall.count.formatted()), systemImage: "dot.radiowaves.left.and.right")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                    }
                    Text(room.title.isEmpty ? room.code : room.title)
                        .font(.title2.weight(.semibold))
                    if let start = room.start, let end = room.end {
                        Text(whenText(start: start, end: end))
                    }
                    if model.multipleWorkspaces {
                        Text(room.workspaceName).font(.callout).foregroundStyle(.secondary)
                    }
                    if !room.inCall.isEmpty {
                        Text(room.inCall.map(\.name).formatted(.list(type: .and)))
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    Button { model.join(room.key) } label: {
                        // Not a Label: a form tints a label's symbol with the accent, which
                        // vanishes on the green and pushes the word off centre.
                        HStack(spacing: 8) {
                            Image(systemName: "video.fill")
                            Text(model.joinLabel(room.key))
                        }
                        .font(.headline)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 40)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.action)
                    .padding(.top, 10)
                }
                .padding(.vertical, 6)
            }
            #endif
            if let error = room.error {
                Section { Text(error).foregroundStyle(.red) }
            }
            if room.canEdit && !room.requests.isEmpty {
                Section(L("Asking to join")) {
                    ForEach(room.requests, id: \.id) { request in
                        AdaptiveRow {
                            Text(request.name)
                            Spacer()
                            if request.declined {
                                Text(L("Declined")).font(.caption).foregroundStyle(.secondary)
                            } else {
                                Button(L("Decline")) { model.engine.answer(key: room.key, request: request.id, admit: false) }
                                    .buttonStyle(.bordered)
                            }
                            Button(L("Let in")) { model.engine.answer(key: room.key, request: request.id, admit: true) }
                                .buttonStyle(.borderedProminent)
                                .tint(.action)
                        }
                    }
                }
            }
            Section(L("Invite")) {
                if let url = URL(string: room.link) {
                    ShareLink(item: url) { Label(L("Share link with colleagues"), systemImage: "link") }
                }
                Button {
                    Platform.copy(room.code)
                    model.say(L("Copied"))
                } label: {
                    LabeledContent { Text(room.code).font(.body.monospaced()) } label: { Label(L("Code"), systemImage: "number") }
                }
                if room.guests {
                    if let link = room.guestLink, let url = URL(string: link) {
                        ShareLink(item: url) { Label(L("Share the guest link"), systemImage: "person.badge.plus") }
                    }
                    if room.canEdit {
                        Button {
                            if room.guestLink == nil { model.engine.newGuestLink(key: room.key) }
                            else { replacing = true }
                        } label: {
                            Label(room.guestLink == nil ? L("Create a guest link") : L("Replace guest link…"), systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                }
                #if os(macOS)
                OutsideRows(room: room)
                #else
                if let dialIn = room.dialIn { DialInRows(dialIn: dialIn) }
                #endif
            }
            PeopleSection(room: room)
            #if os(macOS)
            AfterwardsSection(room: room)
            #else
            RecordingsSection(room: room)
            #endif
            if !room.notes.isEmpty {
                Section(L("Notes")) { Text(room.notes) }
            }
            if room.canEdit {
                settings(room)
            }
        }
        .formStyle(.grouped)
        .rowButtons()
        .refreshable { model.engine.refresh() }
        #if os(macOS)
        .navigationSubtitle(subtitle(room))
        .toolbar {
            if room.canEdit {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        if room.start != nil {
                            Button(L("Edit event")) { model.planning = Planning(workspace: room.workspace, key: room.key) }
                        }
                        if room.live {
                            Button(L("End for everyone"), role: .destructive) { confirmsEnd = true }
                        }
                        if room.role != .member {
                            Button(L("Delete meeting"), role: .destructive) { confirmsRemove = true }
                        }
                    } label: {
                        Label(L("More"), systemImage: "ellipsis")
                    }
                    .help(L("More"))
                }
            }
        }
        #endif
        .confirmationDialog(L("Replace guest link…"), isPresented: $replacing, titleVisibility: .visible) {
            Button(L("Replace link"), role: .destructive) { model.engine.newGuestLink(key: room.key) }
        } message: {
            Text(L("The old link will stop working. Guests who used it will be disconnected."))
        }
        .confirmationDialog(L("Delete this meeting?"), isPresented: $confirmsRemove, titleVisibility: .visible) {
            Button(L("Delete"), role: .destructive) { model.engine.remove(key: room.key) }
        } message: {
            Text(room.planned ? L("The event is cancelled in the calendar and everyone invited is told. This cannot be undone.") : L("Its links stop working."))
        }
        .confirmationDialog(L("End the meeting for everyone?"), isPresented: $confirmsEnd, titleVisibility: .visible) {
            Button(L("End for everyone"), role: .destructive) { model.engine.end(key: room.key) }
        } message: {
            Text((room.title.isEmpty ? room.code : room.title) + "\n" + L("Everyone in it is disconnected."))
        }
    }

    @ViewBuilder
    private func settings(_ room: RoomView) -> some View {
        Section(L("Settings")) {
            #if os(iOS)
            if room.planned {
                Button(L("Edit event")) { model.planning = Planning(workspace: room.workspace, key: room.key) }
            }
            #endif
            titleField
                .focused($editsTitle)
                .submitLabel(.done)
                .onSubmit { saveTitle(room) }
                .onChange(of: editsTitle) { _, editing in if !editing { saveTitle(room) } }
            Toggle(L("Everyone in the workspace may join"), isOn: setting(room, \.openToWorkspace) { RoomChange(title: nil, openToWorkspace: $0, lobby: nil, guests: nil, recordable: nil) })
            Toggle(L("Hosts let people in"), isOn: setting(room, \.lobby) { RoomChange(title: nil, openToWorkspace: nil, lobby: $0, guests: nil, recordable: nil) })
            Toggle(L("Guests without an account"), isOn: setting(room, \.guests) { RoomChange(title: nil, openToWorkspace: nil, lobby: nil, guests: $0, recordable: nil) })
            Toggle(L("May be recorded"), isOn: setting(room, \.recordable) { RoomChange(title: nil, openToWorkspace: nil, lobby: nil, guests: nil, recordable: $0) })
        }
        // On the Mac these are in the toolbar's More menu.
        #if os(iOS)
        Section {
            if room.live {
                Button(L("End for everyone"), role: .destructive) { confirmsEnd = true }
            }
            if room.role != .member {
                Button(L("Delete meeting"), role: .destructive) { confirmsRemove = true }
            }
        }
        #endif
    }

    /// On the phone a filled field shows no placeholder, so the row names what it holds.
    @ViewBuilder
    private var titleField: some View {
        #if os(iOS)
        LabeledContent(L("Title")) {
            TextField(L("Title"), text: $title).multilineTextAlignment(.trailing)
        }
        #else
        TextField(L("Title"), text: $title)
        #endif
    }

    private func saveTitle(_ room: RoomView) {
        let new = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if new != room.title { change(room, RoomChange(title: new, openToWorkspace: nil, lobby: nil, guests: nil, recordable: nil)) }
    }

    /// When the meeting is planned and whose workspace it is, under its name in the toolbar.
    private func subtitle(_ room: RoomView) -> String {
        var parts: [String] = []
        if let start = room.start, let end = room.end { parts.append(whenText(start: start, end: end)) }
        parts.append(room.workspaceName)
        return parts.joined(separator: " · ")
    }

    private func setting(_ room: RoomView, _ value: KeyPath<RoomView, Bool>, _ make: @escaping (Bool) -> RoomChange) -> Binding<Bool> {
        Binding(get: { room[keyPath: value] }, set: { change(room, make($0)) })
    }

    private func change(_ room: RoomView, _ change: RoomChange) {
        model.engine.update(key: room.key, change: change)
    }

}

/// The phone numbers and the PIN to dial in by phone.
struct DialInRows: View {
    let dialIn: DialInView

    var body: some View {
        ForEach(dialIn.numbers, id: \.self) { number in
            if let url = URL(string: "tel:" + number.filter { $0.isNumber || $0 == "+" }) {
                Link(destination: url) { Label(number, systemImage: "phone") }
            }
        }
        LabeledContent(L("PIN"), value: dialIn.pin)
    }
}
