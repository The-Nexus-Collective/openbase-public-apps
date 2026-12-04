import SwiftUI

/// The open event beside the days: its calendar with Edit and more at the top, then when, the
/// meeting to join, your answer, the place, the guests and the notes.
struct Inspector: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        if let event = model.event, event.row.key == model.selected {
            content(event)
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func content(_ event: EventView) -> some View {
        @Bindable var board = board
        let row = event.row
        let people = event.guests.filter { !$0.room }
        let calls = event.links.filter { $0.url.hasPrefix("tel:") }
        let links = event.links.filter { $0.url != row.meeting && !$0.url.hasPrefix("tel:") }
        return VStack(spacing: 0) {
            InspectorHeader(event: event)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(row.title)
                            .font(.system(size: 22, weight: .bold))
                            .strikethrough(row.cancelled)
                            .textSelection(.enabled)
                            .padding(.bottom, 2)
                        Text(dateText(row))
                        Text(row.allDay ? timeText(row) : timeText(row) + " · " + lengthText(row))
                            .foregroundStyle(.secondary)
                        if let repeats = event.repeat {
                            Label(repeatText(RepeatRule(view: repeats), start: firstDay(row)), systemImage: "repeat")
                                .foregroundStyle(.secondary)
                        }
                        if row.cancelled {
                            Text(L("This event was cancelled.")).foregroundStyle(.red)
                        }
                    }
                    if event.ownVideo || row.meeting != nil {
                        VStack(alignment: .leading, spacing: 6) {
                            Button {
                                model.joinMeeting(row)
                            } label: {
                                Label(L("Join meeting"), systemImage: "video.fill")
                                    .fontWeight(.semibold)
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.large)
                            if let call = calls.first, let url = URL(string: call.url) {
                                HStack(spacing: 4) {
                                    Text(L("or call"))
                                    Link(call.label, destination: url)
                                }
                                .font(.callout)
                                .foregroundStyle(.secondary)
                            }
                        }
                    }
                    if let response = row.response {
                        ReplyRow(event: event, response: response)
                    }
                    Divider()
                    VStack(alignment: .leading, spacing: 10) {
                        if !row.location.isEmpty {
                            PlaceRow(location: row.location)
                        }
                        if row.origin != calendarText(row, model) {
                            Label(row.origin, systemImage: "calendar")
                        }
                        if row.transparent {
                            Label(L("Shown as free"), systemImage: "circle.dashed")
                        }
                        if !event.reminders.isEmpty {
                            Label(event.reminders.map(reminderText).joined(separator: ", "), systemImage: "bell")
                        }
                        ForEach(links, id: \.url) { link in
                            if let url = URL(string: link.url) {
                                Link(destination: url) { Label(link.label, systemImage: "link") }
                            }
                        }
                        ForEach(calls.dropFirst(row.meeting != nil || event.ownVideo ? 1 : 0), id: \.url) { call in
                            if let url = URL(string: call.url) {
                                Link(destination: url) { Label(call.label, systemImage: "phone") }
                            }
                        }
                    }
                    if !event.guests.isEmpty || event.organizer != nil {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .firstTextBaseline) {
                                Text(L("Guests")).font(.headline)
                                Spacer()
                                if !people.isEmpty {
                                    Text(String(people.count)).foregroundStyle(.secondary)
                                }
                            }
                            if let organizer = event.organizer {
                                PersonRow(name: event.organizerName, address: organizer, detail: L("Organizer"), tint: .accentColor)
                            }
                            ForEach(event.guests, id: \.address) { guest in
                                if guest.room {
                                    PersonRow(name: guest.name, address: guest.address, detail: L("Room"), tint: .secondary, room: true)
                                } else {
                                    PersonRow(name: guest.name, address: guest.address, detail: answerText(guest.response, optional: guest.optional), tint: answerColor(guest.response))
                                }
                            }
                            if !people.isEmpty {
                                Text(answerSummary(people)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    if !event.description.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(L("Notes")).font(.headline)
                            Text(linkedText(event.description)).textSelection(.enabled)
                        }
                    }
                    if let error = event.error {
                        Text(error).foregroundStyle(.red)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay(alignment: .top) {
                if event.loading { ProgressView().controlSize(.small).padding(.top, 8) }
            }
        }
        .background(Look.canvas)
        .asksDelete(event, isPresented: $board.asksDelete)
    }
}

/// The event's calendar, and what can be done with the event.
private struct InspectorHeader: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @Environment(\.openURL) private var openURL
    let event: EventView

    var body: some View {
        let row = event.row
        let people = event.guests.filter { !$0.room }
        HStack(spacing: 8) {
            Circle().fill(Color(hex: row.color)).frame(width: 10, height: 10)
            Text(calendarText(row, model))
                .font(.callout)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Spacer(minLength: 8)
            if row.editable {
                Button(L("Edit")) { model.edit(event) }
                    .disabled(event.loading)
            }
            Menu {
                if !row.editable {
                    Button {
                        model.edit(event)
                    } label: {
                        Label(L("Reminders"), systemImage: "bell")
                    }
                }
                Button {
                    model.duplicate(event)
                } label: {
                    Label(L("Duplicate"), systemImage: "plus.square.on.square")
                }
                if !people.isEmpty, let mail = mailLink(people.map(\.address), subject: row.title) {
                    Button {
                        openURL(mail)
                    } label: {
                        Label(L("Email guests"), systemImage: "envelope")
                    }
                }
                if row.editable, let link = event.guestLink.flatMap(URL.init(string:)) {
                    ShareLink(item: link, subject: Text(row.title)) {
                        Label(L("Share guest link"), systemImage: "square.and.arrow.up")
                    }
                }
                Divider()
                Button(role: .destructive) {
                    board.asksDelete = true
                } label: {
                    Label(L("Delete"), systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis")
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .fixedSize()
            .disabled(event.loading)
            .accessibilityLabel(L("More"))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }
}

/// Your answer to the invitation, changed with one click.
private struct ReplyRow: View {
    @Environment(AppModel.self) private var model
    let event: EventView
    let response: String

    var body: some View {
        HStack(spacing: 10) {
            Text(L("Going?")).foregroundStyle(.secondary)
            Picker(L("Going?"), selection: Binding(
                get: { response },
                set: { model.engine.respond(key: event.row.key, answer: $0) }
            )) {
                Text(L("Yes")).tag("ACCEPTED")
                Text(L("Maybe")).tag("TENTATIVE")
                Text(L("No")).tag("DECLINED")
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }
}

/// A place opens in Maps; a web address shows its host and opens in the browser.
private struct PlaceRow: View {
    let location: String

    var body: some View {
        if let url = URL(string: location), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host() {
            Link(destination: url) { Label(host, systemImage: "link") }
                .help(location)
        } else {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(location).textSelection(.enabled)
                    if let maps {
                        Link(L("Open in Maps"), destination: maps).font(.callout)
                    }
                }
            } icon: {
                Image(systemName: "mappin.and.ellipse")
            }
            .contextMenu {
                Button(L("Copy")) { Platform.copy(location) }
            }
        }
    }

    private var maps: URL? {
        var link = URLComponents(string: "https://maps.apple.com/")
        link?.queryItems = [URLQueryItem(name: "q", value: location)]
        return link?.url
    }
}

/// The event's calendar, with its workspace when there are several.
@MainActor
private func calendarText(_ row: EventRow, _ model: AppModel) -> String {
    model.multipleWorkspaces ? L("%1$@ · %2$@", row.calendarName, model.workspaceName(row.workspace)) : row.calendarName
}
