import SwiftUI

/// What the person schedules: a new meeting in a workspace, or the event of one there already is.
struct Planning: Identifiable, Equatable {
    let workspace: String
    var key: String?
    var title = ""
    var id: String { workspace + "/" + (key ?? "") }
}

extension Engine {
    /// The engine's calls that wait for the server, off the main thread.
    func ask<Answer: Sendable>(_ work: @escaping @Sendable (Engine) throws -> Answer) async throws -> Answer {
        try await Task.detached { [self] in try work(self) }.value
    }
}

extension Error {
    /// Why the engine refused something, in the person's words.
    var words: String {
        if case .Refused(let message)? = self as? Failed { return message }
        return localizedDescription
    }
}

/// A meeting for the calendar: its name, when, how often, in which calendar, with whom. Saving
/// writes the event and invites the guests.
struct PlanSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let planning: Planning
    @State private var workspace = ""
    @State private var loadedWorkspace: String?
    @State private var draft: PlanDraft?
    @State private var title = ""
    @State private var start = Date.now
    @State private var end = Date.now
    @State private var calendar = ""
    @State private var guests: [PlanGuest] = []
    /// What still stands in the guests' field.
    @State private var typed = ""
    private enum Limit { case never, count, date }
    @State private var limit = Limit.never
    @State private var count = 10
    @State private var until = Date.now
    @State private var repeats = Repeat.once
    @State private var notes = ""
    @State private var problem: String?
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                if let problem {
                    Section { Text(problem).foregroundStyle(.red) }
                }
                if let draft {
                    if draft.calendars.isEmpty {
                        Text(L("You have no calendar. Scheduling needs a mailbox with a calendar.")).foregroundStyle(.secondary)
                    } else {
                        fields(draft)
                    }
                } else if problem == nil {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .navigationTitle(planning.key == nil ? L("Schedule a meeting") : L("Edit event"))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(planning.key == nil ? L("Schedule") : L("Save"), action: save)
                        .disabled(saving || loadedWorkspace != workspace || (draft?.calendars.isEmpty ?? true))
                }
            }
        }
        .formStyle(.grouped)
        .sheetSize(width: 520, height: 600)
        .onAppear { workspace = planning.workspace }
        .task(id: workspace) { if !workspace.isEmpty { await load() } }
    }

    @ViewBuilder
    private func fields(_ draft: PlanDraft) -> some View {
        Section {
            TextField(L("Title"), text: $title)
                .onChange(of: title) { problem = nil }
            if planning.key == nil && model.workspaces.count > 1 {
                Picker(L("Workspace"), selection: $workspace) {
                    ForEach(model.workspaces, id: \.id) { Text($0.name).tag($0.id) }
                }
            }
            DatePicker(L("Start"), selection: Binding(get: { start }, set: { end += $0.timeIntervalSince(start); start = $0; until = max(until, start) }))
            DatePicker(L("End"), selection: Binding(get: { end }, set: { end = Self.after(start, at: $0) }), displayedComponents: .hourAndMinute)
            LabeledContent(L("Duration")) {
                let duration = Duration.seconds(end.timeIntervalSince(start)).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
                Text(Calendar.current.isDate(start, inSameDayAs: end) ? duration : L("%@ · next day", duration))
            }
            Picker(L("Repeat"), selection: $repeats) {
                Text(L("Does not repeat")).tag(Repeat.once)
                Text(L("Daily")).tag(Repeat.daily)
                Text(L("Every weekday (Mon–Fri)")).tag(Repeat.weekdays)
                Text(L("Weekly on %@", start.formatted(.dateTime.weekday(.wide)))).tag(Repeat.weekly)
                Text(L("Monthly")).tag(Repeat.monthly)
                if draft.plan.repeat == .kept { Text(L("As set in the calendar")).tag(Repeat.kept) }
            }
            if repeats != .once && repeats != .kept {
                Picker(L("Ends"), selection: $limit) {
                    Text(L("Never")).tag(Limit.never)
                    Text(L("After a number of meetings")).tag(Limit.count)
                    Text(L("On a date")).tag(Limit.date)
                }
                if limit == .count {
                    Stepper(L("Meetings: %@", count.formatted()), value: $count, in: 1...999)
                } else if limit == .date {
                    DatePicker(L("Last day"), selection: $until, in: Calendar.current.startOfDay(for: start)..., displayedComponents: .date)
                }
            }
            if draft.calendars.count > 1 {
                Picker(L("Calendar"), selection: $calendar) {
                    ForEach(draft.calendars, id: \.id) { Text($0.label).tag($0.id) }
                }
            }
        }
        Section {
            if draft.calendars.first(where: { $0.id == calendar })?.canSend ?? false {
                GuestField(workspace: workspace, guests: $guests, text: $typed)
            } else {
                Text(L("Invitations cannot be sent from this calendar.")).foregroundStyle(.secondary)
            }
        } header: {
            Text(L("Guests"))
        } footer: {
            Text(L("In the workspace the event lands in their calendar; everyone else gets an email invitation with the guest link."))
        }
        Section(L("Notes")) {
            TextField(L("Notes"), text: $notes, axis: .vertical).labelsHidden().lineLimit(3...8)
        }
    }

    /// The time of day on the day the meeting starts; one before the start is on the next day.
    private static func after(_ start: Date, at time: Date) -> Date {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: time)
        let end = Calendar.current.date(bySettingHour: parts.hour ?? 0, minute: parts.minute ?? 0, second: 0, of: start) ?? time
        return end > start ? end : Calendar.current.date(byAdding: .day, value: 1, to: end) ?? end
    }

    // Only edit rules that round-trip exactly. Preserve other calendars’ custom rules verbatim.
    private func loadRepeat(_ plan: MeetingPlan) {
        repeats = plan.repeat
        until = Calendar.current.date(byAdding: .month, value: 1, to: start) ?? start
        guard repeats == .kept, let (pattern, suffix) = plan.rule.flatMap(Self.limited) else { return }
        let base = repeatPattern(rule: pattern, start: plan.start)
        guard base != .kept, base != .once else { return }
        if suffix.hasPrefix("COUNT="), let number = Int(suffix.dropFirst(6)), (1...999).contains(number) {
            limit = .count
            count = number
        } else if suffix.hasPrefix("UNTIL="), let date = Self.utc.date(from: String(suffix.dropFirst(6))),
                  date >= start, Self.lastSecond(date) == date {
            limit = .date
            until = date
        } else { return }
        repeats = base
    }

    /// A rule without its end, and that end. The calendar keeps COUNT before BYDAY, so it can stand anywhere.
    nonisolated static func limited(_ rule: String) -> (pattern: String, limit: String)? {
        var parts = rule.components(separatedBy: ";")
        guard let at = parts.firstIndex(where: { $0.hasPrefix("COUNT=") || $0.hasPrefix("UNTIL=") }) else { return nil }
        let limit = parts.remove(at: at)
        return (parts.joined(separator: ";"), limit)
    }

    private static let utc: ISO8601DateFormatter = {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withFullDate, .withFullTime]
        format.formatOptions.remove([.withDashSeparatorInDate, .withColonSeparatorInTime, .withColonSeparatorInTimeZone])
        return format
    }()

    private static func lastSecond(_ day: Date) -> Date {
        Calendar.current.dateInterval(of: .day, for: day)?.end.addingTimeInterval(-1) ?? day
    }

    private func load() async {
        let (workspace, key) = (workspace, planning.key)
        do {
            let new = try await model.engine.ask { try $0.planDraft(workspace: workspace, key: key) }
            guard !Task.isCancelled, workspace == self.workspace else { return }
            // Another workspace changes the calendars; what the person wrote stays.
            if draft == nil {
                title = planning.key == nil ? planning.title : new.plan.title
                start = Date(seconds: new.plan.start)
                end = Date(seconds: new.plan.end)
                guests = new.plan.guests
                loadRepeat(new.plan)
                notes = new.plan.notes
            }
            calendar = new.plan.calendar
            draft = new
            loadedWorkspace = workspace
            problem = nil
        } catch {
            guard !Task.isCancelled, workspace == self.workspace else { return }
            problem = error.words
        }
    }

    private func save() {
        guard let draft, loadedWorkspace == workspace, !saving else { return }
        let canSend = draft.calendars.first { $0.id == calendar }?.canSend ?? false
        if canSend, !typed.trimmingCharacters(in: .whitespaces).isEmpty {
            // An address typed without Return is a guest too.
            do {
                let there = Set(guests.map { $0.address.lowercased() })
                guests += try mailAddresses(text: typed).filter { !there.contains($0.lowercased()) }.map { PlanGuest(address: $0, name: "") }
                typed = ""
            } catch {
                problem = error.words
                return
            }
        }
        saving = true
        var plan = MeetingPlan(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            start: Int64(start.timeIntervalSince1970), end: Int64(end.timeIntervalSince1970),
            calendar: calendar, guests: canSend ? guests : [], repeat: repeats, rule: draft.plan.rule, notes: notes)
        if limit != .never, let base = calendarRule(pattern: repeats, start: plan.start) {
            let suffix = limit == .count ? "COUNT=\(count)" : "UNTIL=\(Self.utc.string(from: Self.lastSecond(max(start, until))))"
            plan.rule = base + ";" + suffix
            plan.repeat = .kept
        }
        let (workspace, key, saved) = (workspace, planning.key, plan)
        Task {
            do {
                _ = try await model.engine.ask { try $0.plan(workspace: workspace, key: key, plan: saved) }
                dismiss()
            } catch {
                problem = error.words
                saving = false
            }
        }
    }
}

/// The guests of a planned meeting: colleagues and contacts come up while typing, any address
/// goes in with Return.
private struct GuestField: View {
    @Environment(AppModel.self) private var model
    let workspace: String
    @Binding var guests: [PlanGuest]
    @Binding var text: String
    private struct Search: Equatable {
        let workspace: String
        let query: String
    }

    private var searchKey: Search { Search(workspace: workspace, query: text.trimmingCharacters(in: .whitespaces)) }
    @State private var matched: Search?
    @State private var results: [InviteeView] = []
    private var found: [InviteeView] { matched == searchKey ? results : [] }
    @State private var problem: String?

    var body: some View {
        TextField(L("Name or email address"), text: $text)
            .onSubmit(add)
            .task(id: searchKey) { await search() }
        if let problem { Text(problem).font(.callout).foregroundStyle(.red) }
        ForEach(found, id: \.address) { person in
            Button { take(PlanGuest(address: person.address, name: person.name)) } label: {
                Label {
                    PersonLine(name: person.name, address: person.address)
                } icon: {
                    Image(systemName: person.colleague ? "building.2" : "person.crop.circle")
                }
            }
            .buttonStyle(.borderless)
        }
        ForEach(guests, id: \.address) { guest in
            HStack {
                PersonLine(name: guest.name, address: guest.address)
                Spacer()
                Button { guests.removeAll { $0.address == guest.address } } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.secondary)
                    .help(L("Remove"))
                    .accessibilityLabel(L("Remove"))
            }
        }
    }

    private func search() async {
        problem = nil
        let key = searchKey
        matched = nil
        guard key.query.count >= 2 else { return }
        try? await Task.sleep(for: .milliseconds(180))
        guard !Task.isCancelled else { return }
        // Suggestions only help; without them an address still goes in by hand.
        let people = (try? await model.engine.ask { try $0.suggestGuests(workspace: key.workspace, query: key.query) }) ?? []
        guard !Task.isCancelled, key == searchKey else { return }
        matched = key
        results = people.filter { person in !guests.contains { $0.address.caseInsensitiveCompare(person.address) == .orderedSame } }
    }

    private func add() {
        let typed = text.trimmingCharacters(in: .whitespaces)
        guard !typed.isEmpty else { return }
        if !typed.contains("@"), let first = found.first {
            take(PlanGuest(address: first.address, name: first.name))
            return
        }
        do {
            try mailAddresses(text: typed).forEach { take(PlanGuest(address: $0, name: "")) }
        } catch {
            problem = error.words
        }
    }

    private func take(_ guest: PlanGuest) {
        if !guests.contains(where: { $0.address.caseInsensitiveCompare(guest.address) == .orderedSame }) { guests.append(guest) }
        text = ""
        matched = nil
    }
}

private struct PersonLine: View {
    let name: String
    let address: String

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(name.isEmpty ? address : name).foregroundStyle(Color.primary)
            if !name.isEmpty { Text(address).font(.caption).foregroundStyle(.secondary) }
        }
    }
}
