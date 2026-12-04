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
            if let response = row.response {
                AnswerSection(event: event, response: response)
            }
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle().fill(Color(hex: row.color)).frame(width: 12, height: 12)
                        Text(row.title)
                            .font(.title2.weight(.semibold))
                            .strikethrough(row.cancelled)
                    }
                    Text(dateText(row))
                    Text(row.allDay ? timeText(row) : timeText(row) + " · " + lengthText(row)).foregroundStyle(.secondary)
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
                        model.joinMeeting(row)
                    } label: {
                        Label(L("Join meeting"), systemImage: "video.fill").font(.headline)
                    }
                } footer: {
                    if event.ownVideo && row.editable {
                        Text(L("Members join in the app, guests through the link."))
                    }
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
                        PersonRow(name: event.organizerName, address: organizer, detail: L("Organizer"), tint: .accentColor)
                    }
                    ForEach(event.guests, id: \.address) { guest in
                        if guest.room {
                            PersonRow(name: guest.name, address: guest.address, detail: L("Room"), tint: .secondary, room: true)
                        } else {
                            PersonRow(name: guest.name, address: guest.address, detail: answerText(guest.response, optional: guest.optional), tint: answerColor(guest.response))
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
                    Text(linkedText(event.description)).textSelection(.enabled)
                }
            }
            if let error = event.error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .overlay(alignment: .top) {
            if event.loading { ProgressView().padding(.top, 8) }
        }
        .detailTitle(row.title)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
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
        .asksDelete(event, isPresented: $asksDelete)
    }
}

/// The day an event begins on.
func firstDay(_ row: EventRow) -> Date {
    row.allDay ? Days.date(row.startDay) ?? Date(seconds: row.start) : Date(seconds: row.start)
}

func dateText(_ row: EventRow) -> String {
    firstDay(row).formatted(.dateTime.weekday(.wide).day().month(.wide).year())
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
                    Platform.copy(location)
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

/// The person's own answer to an invitation: the three answers while it waits for one, then
/// what they said with a way to change it.
private struct AnswerSection: View {
    @Environment(AppModel.self) private var model
    let event: EventView
    let response: String

    var body: some View {
        Section {
            if response == "NEEDS-ACTION" {
                VStack(alignment: .leading, spacing: 12) {
                    Text(invited)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        Button { answer("ACCEPTED") } label: { label(L("Accept")) }
                            .buttonStyle(.borderedProminent)
                        Button { answer("TENTATIVE") } label: { label(L("Maybe")) }
                            .buttonStyle(.bordered)
                        Button { answer("DECLINED") } label: { label(L("Decline")) }
                            .buttonStyle(.bordered)
                    }
                    .buttonBorderShape(.roundedRectangle(radius: 12))
                    .controlSize(.large)
                }
                .padding(.vertical, 4)
            } else {
                HStack(spacing: 10) {
                    Image(systemName: answerSymbol(response))
                        .foregroundStyle(answerColor(response))
                    Text(own)
                        .font(.headline)
                        .foregroundStyle(answerColor(response))
                    Spacer(minLength: 0)
                    Menu {
                        Button(L("Going")) { answer("ACCEPTED") }
                        Button(L("Maybe")) { answer("TENTATIVE") }
                        Button(L("Not going")) { answer("DECLINED") }
                    } label: {
                        Text(L("Change")).font(.subheadline.weight(.semibold))
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                }
            }
        }
    }

    private func label(_ text: String) -> some View {
        Text(text).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity)
    }

    private func answer(_ value: String) {
        model.engine.respond(key: event.row.key, answer: value)
    }

    private var invited: String {
        guard let organizer = event.organizer else { return L("You are invited. Are you going?") }
        return L("%@ invited you. Are you going?", event.organizerName.isEmpty ? organizer : event.organizerName)
    }

    private var own: String {
        switch response {
        case "ACCEPTED": L("You're going")
        case "TENTATIVE": L("You might go")
        default: L("You're not going")
        }
    }
}

/// A person of the event: their initials, name and address, and their part or answer.
struct PersonRow: View {
    let name: String
    let address: String
    let detail: String
    let tint: Color
    var room = false

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: name, address: address, room: room)
            VStack(alignment: .leading, spacing: 1) {
                if name.isEmpty {
                    Text(address).lineLimit(1).truncationMode(.middle)
                } else {
                    Text(name)
                    Text(address).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
            }
            Spacer(minLength: 8)
            Text(detail)
                .font(.caption.weight(.semibold))
                .foregroundStyle(tint)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(tint.opacity(0.12), in: Capsule())
        }
        .accessibilityElement(children: .combine)
    }
}

/// Up to two initials on a color that stays the same for the address; a room shows a building.
private struct Avatar: View {
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 34
    let name: String
    let address: String
    let room: Bool

    private static let colors: [Color] = [
        Color(red: 0.12, green: 0.44, blue: 0.70), Color(red: 0.18, green: 0.49, blue: 0.20),
        Color(red: 0.48, green: 0.25, blue: 0.69), Color(red: 0.70, green: 0.15, blue: 0.12),
        Color(red: 0.60, green: 0.35, blue: 0.0), Color(red: 0.0, green: 0.47, blue: 0.42),
        Color(red: 0.36, green: 0.42, blue: 0.75),
    ]

    var body: some View {
        ZStack {
            if room {
                Circle().fill(Platform.faintFill)
                Image(systemName: "building.2").font(.subheadline).foregroundStyle(.secondary)
            } else {
                Circle().fill(Self.colors[abs(address.lowercased().unicodeScalars.reduce(0) { $0 &+ Int($1.value) }) % Self.colors.count])
                Text(initials).font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private var initials: String {
        let words = name.split(whereSeparator: { $0.isWhitespace }).filter { $0.first?.isLetter == true }
        if !words.isEmpty { return words.prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined() }
        return address.first.map { String($0).uppercased() } ?? "?"
    }
}

/// An answer's color, dark enough to read as text in light mode and light enough in dark mode.
func answerColor(_ response: String) -> Color {
    switch response {
    case "ACCEPTED": Platform.adaptive(light: Color(red: 0.11, green: 0.50, blue: 0.27), dark: Color(red: 0.30, green: 0.82, blue: 0.49))
    case "TENTATIVE": Platform.adaptive(light: Color(red: 0.60, green: 0.36, blue: 0.0), dark: Color(red: 1.0, green: 0.70, blue: 0.25))
    case "DECLINED": Platform.adaptive(light: Color(red: 0.71, green: 0.14, blue: 0.09), dark: Color(red: 1.0, green: 0.42, blue: 0.38))
    default: .secondary
    }
}

/// How long a timed event is, in the person's language.
func lengthText(_ row: EventRow) -> String {
    Duration.seconds(max(0, row.end - row.start)).formatted(.units(allowed: [.hours, .minutes], width: .wide))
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
func answerSummary(_ guests: [GuestView]) -> String {
    let count = { (answer: String) in String(guests.filter { $0.response == answer }.count) }
    let awaiting = String(guests.filter { !["ACCEPTED", "TENTATIVE", "DECLINED"].contains($0.response) }.count)
    return [L("Going: %@", count("ACCEPTED")), L("Maybe: %@", count("TENTATIVE")), L("Not going: %@", count("DECLINED")), L("Awaiting: %@", awaiting)]
        .joined(separator: " · ")
}

func answerText(_ response: String, optional: Bool) -> String {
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

/// A mail to the addresses, with the subject when there is one.
func mailLink(_ addresses: [String], subject: String) -> URL? {
    var mail = URLComponents()
    mail.scheme = "mailto"
    mail.path = addresses.joined(separator: ",")
    if !subject.isEmpty { mail.queryItems = [URLQueryItem(name: "subject", value: subject)] }
    return mail.url
}

/// Web addresses, mail addresses and phone numbers in the notes open when tapped.
func linkedText(_ text: String) -> AttributedString {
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

extension View {
    /// Asks before the event goes: for a repeating one which occurrences, and says who is told.
    func asksDelete(_ event: EventView, isPresented: Binding<Bool>) -> some View {
        modifier(DeleteQuestion(event: event, isPresented: isPresented))
    }
}

private struct DeleteQuestion: ViewModifier {
    @Environment(AppModel.self) private var model
    let event: EventView
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        let row = event.row
        content.confirmationDialog(L("Delete this event?"), isPresented: $isPresented, titleVisibility: .visible) {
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
            } else if event.guests.contains(where: { !$0.room }) {
                Text(L("Guests are told it is cancelled."))
            }
        }
    }
}
