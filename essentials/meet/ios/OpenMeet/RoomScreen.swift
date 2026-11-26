import SwiftUI
import UIKit

/// A meeting: going in, its links, who asks to come in, who belongs to it, and for its hosts its
/// settings.
struct RoomScreen: View {
    @Environment(AppModel.self) private var model
    @State private var confirmsRemove = false
    @State private var confirmsEnd = false
    @State private var title = ""

    var body: some View {
        if let room = model.room {
            content(room)
                .navigationTitle(room.title.isEmpty ? room.code : room.title)
                .navigationBarTitleDisplayMode(.inline)
                .onAppear { title = room.title }
                .onChange(of: room.title) { _, new in title = new }
        } else {
            ProgressView()
        }
    }

    private func content(_ room: RoomView) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    if room.live {
                        Label(L("In the call: %@", room.inCall.count.formatted()), systemImage: "dot.radiowaves.left.and.right")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.green)
                    }
                    if let start = room.start, let end = room.end {
                        Text(whenText(start: start, end: end)).foregroundStyle(.secondary)
                    }
                    if model.multipleWorkspaces {
                        Text(room.workspaceName).font(.caption).foregroundStyle(.secondary)
                    }
                }
                Button { model.join(room.key) } label: {
                    Label(L("Join"), systemImage: "video.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .frame(height: 40)
                }
                .buttonStyle(.borderedProminent)
                .tint(.green)
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                if !room.inCall.isEmpty {
                    Text(room.inCall.map(\.name).formatted(.list(type: .and)))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            if let error = room.error {
                Section { Text(error).foregroundStyle(.red) }
            }
            if room.canEdit && !room.requests.isEmpty {
                Section(L("Asking to join")) {
                    ForEach(room.requests, id: \.id) { request in
                        HStack {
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
                        }
                    }
                }
            }
            Section(L("Invite")) {
                if let url = URL(string: room.link) {
                    ShareLink(item: url) { Label(L("Share the meeting link"), systemImage: "link") }
                }
                Button {
                    UIPasteboard.general.string = room.code
                    model.say(L("Copied"))
                } label: {
                    LabeledContent { Text(room.code).font(.body.monospaced()) } label: { Label(L("Code"), systemImage: "number") }
                }
                if room.guests {
                    if let link = room.guestLink, let url = URL(string: link) {
                        ShareLink(item: url) { Label(L("Share the guest link"), systemImage: "person.badge.plus") }
                    }
                    if room.canEdit {
                        Button { model.engine.newGuestLink(key: room.key) } label: {
                            Label(room.guestLink == nil ? L("Create a guest link") : L("New guest link"), systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                }
                if let dialIn = room.dialIn { DialInRows(dialIn: dialIn) }
            }
            Section(L("People")) {
                person(room.host, L("Host"))
                ForEach(room.cohosts, id: \.self) { person($0, L("Co-host")) }
                ForEach(room.members, id: \.self) { person($0, nil) }
                if room.openToWorkspace {
                    Label(L("Everyone in %@ may join", room.workspaceName), systemImage: "building.2").foregroundStyle(.secondary)
                }
            }
            if !room.notes.isEmpty {
                Section(L("Notes")) { Text(room.notes) }
            }
            if room.canEdit {
                settings(room)
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { model.engine.refresh() }
        .confirmationDialog(L("Delete this meeting?"), isPresented: $confirmsRemove, titleVisibility: .visible) {
            Button(L("Delete"), role: .destructive) { model.engine.remove(key: room.key) }
        } message: {
            Text(L("Its links stop working."))
        }
        .confirmationDialog(L("End the meeting for everyone?"), isPresented: $confirmsEnd, titleVisibility: .visible) {
            Button(L("End for everyone"), role: .destructive) { model.engine.end(key: room.key) }
        }
    }

    @ViewBuilder
    private func settings(_ room: RoomView) -> some View {
        Section(L("Settings")) {
            TextField(L("Title"), text: $title)
                .submitLabel(.done)
                .onSubmit {
                    let new = title.trimmingCharacters(in: .whitespacesAndNewlines)
                    if new != room.title { change(room, RoomChange(title: new, openToWorkspace: nil, lobby: nil, guests: nil, recordable: nil)) }
                }
            Toggle(L("Everyone in the workspace may join"), isOn: setting(room, \.openToWorkspace) { RoomChange(title: nil, openToWorkspace: $0, lobby: nil, guests: nil, recordable: nil) })
            Toggle(L("Hosts let people in"), isOn: setting(room, \.lobby) { RoomChange(title: nil, openToWorkspace: nil, lobby: $0, guests: nil, recordable: nil) })
            Toggle(L("Guests without an account"), isOn: setting(room, \.guests) { RoomChange(title: nil, openToWorkspace: nil, lobby: nil, guests: $0, recordable: nil) })
            Toggle(L("May be recorded"), isOn: setting(room, \.recordable) { RoomChange(title: nil, openToWorkspace: nil, lobby: nil, guests: nil, recordable: $0) })
        }
        Section {
            if room.live {
                Button(L("End for everyone"), role: .destructive) { confirmsEnd = true }
            }
            Button(L("Delete meeting"), role: .destructive) { confirmsRemove = true }
        }
    }

    private func setting(_ room: RoomView, _ value: KeyPath<RoomView, Bool>, _ make: @escaping (Bool) -> RoomChange) -> Binding<Bool> {
        Binding(get: { room[keyPath: value] }, set: { change(room, make($0)) })
    }

    private func change(_ room: RoomView, _ change: RoomChange) {
        model.engine.update(key: room.key, change: change)
    }

    private func person(_ name: String, _ role: String?) -> some View {
        HStack {
            Text(name)
            Spacer()
            if let role { Text(role).font(.caption).foregroundStyle(.secondary) }
        }
    }
}
