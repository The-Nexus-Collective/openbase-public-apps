import SwiftUI

/// One event: when and where, the meeting to join, the answer to an invitation, the guests.
struct EventScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var asksScope = false

    var body: some View {
        if let event = model.event {
            content(event)
        } else {
            ProgressView()
        }
    }

    private func content(_ event: EventView) -> some View {
        let row = event.row
        return List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle().fill(Color(hex: row.color)).frame(width: 12, height: 12)
                        Text(row.title)
                            .font(.title2.weight(.semibold))
                            .strikethrough(row.cancelled)
                    }
                    Text(dateText(row))
                    Text(timeText(row)).foregroundStyle(.secondary)
                    if let repeats = event.repeat {
                        Label(repeatText(repeats), systemImage: "repeat")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    if row.cancelled {
                        Text(L("This event was cancelled.")).foregroundStyle(.red)
                    }
                }
                .padding(.vertical, 4)
            }
            if let meeting = row.meeting, let url = URL(string: meeting) {
                Section {
                    Button {
                        openURL(url)
                    } label: {
                        Label(L("Join meeting"), systemImage: "video.fill").font(.headline)
                    }
                }
            }
            if let response = row.response {
                Section(L("Going?")) {
                    Picker(L("Going?"), selection: Binding(
                        get: { response },
                        set: { model.engine.respond(key: row.key, answer: $0) }
                    )) {
                        Text(L("Yes")).tag("ACCEPTED")
                        Text(L("Maybe")).tag("TENTATIVE")
                        Text(L("No")).tag("DECLINED")
                    }
                    .pickerStyle(.segmented)
                }
            }
            Section {
                if !row.location.isEmpty {
                    Label(row.location, systemImage: "mappin.and.ellipse")
                        .textSelection(.enabled)
                }
                Label(row.origin, systemImage: "calendar")
                if !event.reminders.isEmpty {
                    Label(event.reminders.map(reminderText).joined(separator: ", "), systemImage: "bell")
                }
            }
            ForEach(event.links.filter { $0.url != row.meeting }, id: \.url) { link in
                if let url = URL(string: link.url) {
                    Link(destination: url) { Label(link.label, systemImage: "link") }
                }
            }
            if !event.guests.isEmpty || event.organizer != nil {
                Section(L("Guests")) {
                    if let organizer = event.organizer {
                        PersonRow(name: event.organizerName, address: organizer, detail: L("Organizer"), symbol: "person.crop.circle.badge.checkmark")
                    }
                    ForEach(event.guests, id: \.address) { guest in
                        PersonRow(name: guest.name, address: guest.address, detail: answerText(guest.response, optional: guest.optional), symbol: answerSymbol(guest.response))
                    }
                }
            }
            if !event.description.isEmpty {
                Section(L("Notes")) {
                    Text(event.description).textSelection(.enabled)
                }
            }
            if let error = event.error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .overlay(alignment: .top) {
            if event.loading { ProgressView().padding(.top, 8) }
        }
        .navigationTitle(row.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if row.editable {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button(L("Edit")) { model.edit(event) }
                        .disabled(event.loading)
                    Button(role: .destructive) {
                        asksScope = true
                    } label: {
                        Label(L("Delete"), systemImage: "trash")
                    }
                }
            }
        }
        .confirmationDialog(L("Delete this event?"), isPresented: $asksScope, titleVisibility: .visible) {
            if row.recurring {
                Button(L("This event"), role: .destructive) { model.engine.remove(key: row.key, scope: .one) }
                Button(L("This and following events"), role: .destructive) { model.engine.remove(key: row.key, scope: .following) }
                Button(L("All events"), role: .destructive) { model.engine.remove(key: row.key, scope: .all) }
            } else {
                Button(L("Delete"), role: .destructive) { model.engine.remove(key: row.key, scope: .one) }
            }
            Button(L("Cancel"), role: .cancel) {}
        }
    }

    private func dateText(_ row: EventRow) -> String {
        let first = row.allDay ? Days.date(row.startDay) ?? Date(seconds: row.start) : Date(seconds: row.start)
        return first.formatted(.dateTime.weekday(.wide).day().month(.wide).year())
    }
}

struct PersonRow: View {
    let name: String
    let address: String
    let detail: String
    let symbol: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).foregroundStyle(.secondary).frame(width: 24)
            VStack(alignment: .leading, spacing: 1) {
                Text(name.isEmpty ? address : name)
                if !name.isEmpty {
                    Text(address).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            Text(detail).font(.caption).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

func repeatText(_ value: RepeatView) -> String {
    guard value.simple else { return L("Repeats") }
    return frequencyText(value.frequency, every: value.interval)
}

func frequencyText(_ frequency: Frequency, every interval: UInt32 = 1) -> String {
    let n = String(interval)
    switch frequency {
    case .daily: return interval > 1 ? L("Every %@ days", n) : L("Every day")
    case .weekly: return interval > 1 ? L("Every %@ weeks", n) : L("Every week")
    case .monthly: return interval > 1 ? L("Every %@ months", n) : L("Every month")
    case .yearly: return interval > 1 ? L("Every %@ years", n) : L("Every year")
    }
}

func reminderText(_ minutes: UInt32) -> String {
    if minutes == 0 { return L("At the start") }
    let format = DateComponentsFormatter()
    format.unitsStyle = .full
    format.allowedUnits = [.day, .hour, .minute]
    format.maximumUnitCount = 2
    return L("%@ before", format.string(from: TimeInterval(minutes) * 60) ?? String(minutes))
}

private func answerText(_ response: String, optional: Bool) -> String {
    let answer: String
    switch response {
    case "ACCEPTED": answer = L("Going")
    case "DECLINED": answer = L("Not going")
    case "TENTATIVE": answer = L("Maybe")
    default: answer = L("Awaiting")
    }
    return optional ? L("%@ (optional)", answer) : answer
}

private func answerSymbol(_ response: String) -> String {
    switch response {
    case "ACCEPTED": return "checkmark.circle.fill"
    case "DECLINED": return "xmark.circle"
    case "TENTATIVE": return "questionmark.circle"
    default: return "circle.dashed"
    }
}
