import SwiftUI

/// One event: when and where, the meeting to join, the answer to an invitation, the guests.
struct EventScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var asksDelete = false

    var body: some View {
        if let event = model.event {
            content(event)
        } else {
            ProgressView()
        }
    }

    private func content(_ event: EventView) -> some View {
        let row = event.row
        let people = event.guests.filter { !$0.room }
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
                        Label(repeatText(RepeatRule(view: repeats), start: firstDay(row)), systemImage: "repeat")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    if row.cancelled {
                        Text(L("This event was cancelled.")).foregroundStyle(.red)
                    }
                }
                .padding(.vertical, 4)
            }
            if event.ownVideo || row.meeting != nil {
                Section {
                    Button {
                        model.joinMeeting(event)
                    } label: {
                        Label(L("Join meeting"), systemImage: "video.fill").font(.headline)
                    }
                } footer: {
                    if event.ownVideo && row.editable {
                        Text(L("Members join in the app, guests through the link."))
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
                    LocationRow(location: row.location)
                }
                Label(row.origin, systemImage: "calendar")
                if row.transparent {
                    Label(L("Shown as free"), systemImage: "circle.dashed")
                }
                if !event.reminders.isEmpty {
                    Label(event.reminders.map(reminderText).joined(separator: ", "), systemImage: "bell")
                }
            }
            let links = event.links.filter { $0.url != row.meeting }
            if !links.isEmpty {
                Section {
                    ForEach(links, id: \.url) { link in
                        if let url = URL(string: link.url) {
                            Link(destination: url) {
                                Label(link.label, systemImage: url.scheme == "tel" ? "phone" : "link")
                            }
                        }
                    }
                }
            }
            if !event.guests.isEmpty || event.organizer != nil {
                Section {
                    if let organizer = event.organizer {
                        PersonRow(name: event.organizerName, address: organizer, detail: L("Organizer"), symbol: "person.crop.circle.badge.checkmark")
                    }
                    ForEach(event.guests, id: \.address) { guest in
                        if guest.room {
                            PersonRow(name: guest.name, address: guest.address, detail: L("Room"), symbol: "building.2")
                        } else {
                            PersonRow(name: guest.name, address: guest.address, detail: answerText(guest.response, optional: guest.optional), symbol: answerSymbol(guest.response))
                        }
                    }
                } header: {
                    Text(L("Guests"))
                } footer: {
                    if !people.isEmpty {
                        Text(answerSummary(people))
                    }
                }
            }
            if !event.description.isEmpty {
                Section(L("Notes")) {
                    Text(linked(event.description)).textSelection(.enabled)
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
            ToolbarItemGroup(placement: .topBarTrailing) {
                if row.editable {
                    Button(L("Edit")) { model.edit(event) }
                        .disabled(event.loading)
                } else {
                    Button {
                        model.edit(event)
                    } label: {
                        Label(L("Reminders"), systemImage: "bell")
                    }
                    .disabled(event.loading)
                }
                Menu {
                    Button {
                        model.duplicate(event)
                    } label: {
                        Label(L("Duplicate"), systemImage: "plus.square.on.square")
                    }
                    if !people.isEmpty, let mail = mailURL(people.map(\.address), subject: row.title) {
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
                        asksDelete = true
                    } label: {
                        Label(L("Delete"), systemImage: "trash")
                    }
                } label: {
                    Label(L("More"), systemImage: "ellipsis.circle")
                }
                .disabled(event.loading)
            }
        }
        .confirmationDialog(L("Delete this event?"), isPresented: $asksDelete, titleVisibility: .visible) {
            if row.recurring && row.editable {
                Button(L("This event"), role: .destructive) { model.engine.remove(key: row.key, scope: .one) }
                Button(L("This and following events"), role: .destructive) { model.engine.remove(key: row.key, scope: .following) }
                Button(L("All events"), role: .destructive) { model.engine.remove(key: row.key, scope: .all) }
            } else {
                Button(L("Delete"), role: .destructive) { model.engine.remove(key: row.key, scope: .all) }
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: {
            if !row.editable {
                Text(L("You will not attend; the organizer is told."))
            } else if !people.isEmpty {
                Text(L("Guests are told it is cancelled."))
            }
        }
    }

    private func firstDay(_ row: EventRow) -> Date {
        row.allDay ? Days.date(row.startDay) ?? Date(seconds: row.start) : Date(seconds: row.start)
    }

    private func dateText(_ row: EventRow) -> String {
        firstDay(row).formatted(.dateTime.weekday(.wide).day().month(.wide).year())
    }

    private func mailURL(_ addresses: [String], subject: String) -> URL? {
        var mail = URLComponents()
        mail.scheme = "mailto"
        mail.path = addresses.joined(separator: ",")
        if !subject.isEmpty { mail.queryItems = [URLQueryItem(name: "subject", value: subject)] }
        return mail.url
    }

    /// Web addresses, mail addresses and phone numbers in the notes open when tapped.
    private func linked(_ text: String) -> AttributedString {
        var value = AttributedString(text)
        let types: NSTextCheckingResult.CheckingType = [.link, .phoneNumber]
        guard let detector = try? NSDataDetector(types: types.rawValue) else { return value }
        for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            let url = match.url ?? match.phoneNumber.flatMap { URL(string: "tel:" + $0.filter { "+0123456789".contains($0) }) }
            guard let url, let range = Range(match.range, in: text),
                  let start = AttributedString.Index(range.lowerBound, within: value),
                  let end = AttributedString.Index(range.upperBound, within: value) else { continue }
            value[start..<end].link = url
        }
        return value
    }
}

/// A web address opens in the browser, a place in Maps.
private struct LocationRow: View {
    let location: String

    var body: some View {
        if let url = URL(string: location), ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
            Link(destination: url) { Label(location, systemImage: "link") }
        } else if let maps = maps {
            Link(destination: maps) {
                Label(location, systemImage: "mappin.and.ellipse").foregroundStyle(.primary)
            }
            .contextMenu {
                Button {
                    UIPasteboard.general.string = location
                } label: {
                    Label(L("Copy"), systemImage: "doc.on.doc")
                }
            }
        } else {
            Label(location, systemImage: "mappin.and.ellipse").textSelection(.enabled)
        }
    }

    private var maps: URL? {
        var link = URLComponents(string: "https://maps.apple.com/")
        link?.queryItems = [URLQueryItem(name: "q", value: location)]
        return link?.url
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

/// How a repetition reads: the browser's words for its choices, otherwise its parts.
func repeatText(_ rule: RepeatRule, start: Date) -> String {
    if RepeatRule.presets(for: start).contains(rule) {
        let day = weekdayName(RepeatRule.codes.firstIndex(of: RepeatRule.code(of: start)) ?? 0)
        switch rule.frequency {
        case .daily: return L("Daily")
        case .weekly: return rule.byDay.count > 1 ? L("Every weekday (Monday to Friday)") : L("Weekly on %@", day)
        case .yearly: return L("Annually on %@", start.formatted(.dateTime.day().month(.wide)))
        case .monthly:
            switch rule.setpos {
            case 1: return L("Monthly on the first %@", day)
            case 2: return L("Monthly on the second %@", day)
            case 3: return L("Monthly on the third %@", day)
            case 4: return L("Monthly on the fourth %@", day)
            default: return L("Monthly on the last %@", day)
            }
        }
    }
    var parts = [frequencyText(rule.frequency, every: rule.interval)]
    if rule.frequency == .monthly && rule.setpos == nil {
        parts.append(L("on day %@", String(Calendar(identifier: .gregorian).component(.day, from: start))))
    }
    let days = rule.byDay.compactMap { RepeatRule.codes.firstIndex(of: $0) }.map { Calendar.current.shortWeekdaySymbols[$0] }
    if !days.isEmpty && (rule.frequency == .weekly || rule.frequency == .monthly) {
        parts.append(days.joined(separator: ", "))
    }
    if let count = rule.count {
        parts.append(L("Number of times: %@", String(count)))
    } else if let until = rule.until {
        parts.append(L("until %@", until.formatted(date: .abbreviated, time: .omitted)))
    }
    return parts.joined(separator: " · ")
}

/// The weekday by its index as Foundation counts them (Sunday 0), in the person's language.
func weekdayName(_ index: Int) -> String {
    Calendar.current.weekdaySymbols[index]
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

/// How many guests said yes, maybe and no, and how many have not answered.
private func answerSummary(_ guests: [GuestView]) -> String {
    let count = { (answer: String) in String(guests.filter { $0.response == answer }.count) }
    let awaiting = String(guests.filter { !["ACCEPTED", "TENTATIVE", "DECLINED"].contains($0.response) }.count)
    return [L("Going: %@", count("ACCEPTED")), L("Maybe: %@", count("TENTATIVE")), L("Not going: %@", count("DECLINED")), L("Awaiting: %@", awaiting)]
        .joined(separator: " · ")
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
