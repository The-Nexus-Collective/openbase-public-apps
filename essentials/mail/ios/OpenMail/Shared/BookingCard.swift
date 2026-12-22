import SwiftUI

/// Trips, stays and reservations the open mail confirms, as the web reader shows them: the main
/// journey on top (route, times, facts, its legs), the others folded in below, each ready for
/// the calendar.
struct BookingCard: View {
    @Environment(AppModel.self) private var model
    let bookings: BookingsView

    var body: some View {
        if bookings.hidden {
            Button { model.engine.hideBookings(hidden: false) } label: {
                Label(L("Show recognised booking"), systemImage: "eye")
            }
            .font(.footnote)
            .buttonStyle(.borderless)
        } else if let main = bookings.groups.first {
            VStack(alignment: .leading, spacing: 14) {
                GroupHeader(group: main)
                GroupBody(legs: main.legs)
                HStack(spacing: 14) {
                    CalendarButton(legs: bookings.groups.count > 1 ? bookings.groups.flatMap(\.legs) : main.legs, bookings: bookings, small: false)
                    if let manage = bookings.manageUrl.flatMap(URL.init(string:)) {
                        Link(L("Manage booking"), destination: manage)
                            .buttonStyle(.bordered)
                            .tint(.primary)
                    }
                }
                ForEach(bookings.groups.dropFirst(), id: \.legs.first?.key) { group in
                    Divider()
                    DisclosureGroup {
                        VStack(alignment: .leading, spacing: 12) {
                            GroupBody(legs: group.legs)
                            CalendarButton(legs: group.legs, bookings: bookings, small: true)
                        }
                        .padding(.top, 8)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(group.title).font(.subheadline.weight(.semibold))
                            if let first = group.legs.first, let last = group.legs.last {
                                Text(span(first, last)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .tint(.primary)
                }
                Divider()
                HStack {
                    Text(model.demo ? L("Sample booking") : bookings.ai ? L("Recognised with AI from this email") : L("Based on this email"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button { model.engine.hideBookings(hidden: true) } label: {
                        Label(L("Not correct"), systemImage: "eye.slash")
                    }
                    .font(.caption)
                    .buttonStyle(.borderless)
                    .tint(.secondary)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Platform.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}

private struct GroupHeader: View {
    let group: BookingGroupView

    var body: some View {
        let first = group.legs[0]
        let last = group.legs[group.legs.count - 1]
        let stay = first.kind == .hotel ? nights(first) : nil
        let place = first.kind == .hotel || first.kind == .car
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(group.title).font(.headline)
                if group.legs.allSatisfy(\.cancelled) {
                    Text(L("Cancelled"))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.red)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.red.opacity(0.12), in: Capsule())
                }
            }
            let line = (place ? [first.place?.city ?? first.from?.city ?? first.from?.name, stay] : [span(first, last), stay]).compactMap { $0 }
            if !line.isEmpty {
                Text(line.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
}

/// The route or the stay, the facts and, for a journey with a change, its legs.
private struct GroupBody: View {
    let legs: [BookingLegView]

    var body: some View {
        let first = legs[0]
        VStack(alignment: .leading, spacing: 14) {
            if first.kind.leg {
                Hero(legs: legs)
            } else if first.kind == .hotel || first.kind == .car {
                Stay(item: first)
            }
            Facts(legs: legs)
            if legs.count > 1 {
                let carriers = !sameProvider(legs)
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(legs, id: \.key) { leg in
                        HStack(alignment: .firstTextBaseline) {
                            Image(systemName: leg.kind.symbol).font(.caption).foregroundStyle(.secondary)
                            VStack(alignment: .leading, spacing: 1) {
                                let operated = [carriers ? leg.provider : nil, leg.number].compactMap { $0 }.joined(separator: " ")
                                Text("\(leg.from?.code ?? leg.from?.name ?? "") → \(leg.to?.code ?? leg.to?.name ?? "")\(operated.isEmpty ? "" : " · \(operated)")")
                                    .font(.subheadline)
                                Text(span(leg, leg)).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if let seat = leg.seat { Text(seat).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
        }
    }
}

private struct Hero: View {
    let legs: [BookingLegView]

    var body: some View {
        let first = legs[0]
        let last = legs[legs.count - 1]
        let stops = legs.dropLast().compactMap { $0.to?.code ?? $0.to?.city ?? $0.to?.name }
        let via: String? = stops.isEmpty
            ? (first.kind == .flight ? L("Nonstop") : nil)
            : "\(stops.count == 1 ? L("1 stop") : L("%@ stops", "\(stops.count)")) · \(stops.joined(separator: ", "))"
        HStack(alignment: .center, spacing: 8) {
            endpoint(first.from, time: clock(first.startLocal, first.start), alignment: .leading)
            VStack(spacing: 2) {
                Image(systemName: first.kind.symbol).foregroundStyle(Color.accentColor)
                if let length = duration(first, last) { Text(length).font(.caption).monospacedDigit() }
                if let via { Text(via).font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            }
            .frame(maxWidth: .infinity)
            endpoint(last.to, time: last.end.map { clock(last.endLocal, $0) } ?? "", alignment: .trailing)
        }
    }

    private func endpoint(_ place: BookingPlaceView?, time: String, alignment: HorizontalAlignment) -> some View {
        let name = place?.city ?? place?.name ?? ""
        return VStack(alignment: alignment, spacing: 1) {
            Text(place?.code ?? name).font(.title2.weight(.semibold)).monospacedDigit()
            Text(place?.code != nil ? "\(time) · \(name)" : time).font(.caption).foregroundStyle(.secondary).monospacedDigit()
        }
    }
}

private struct Stay: View {
    let item: BookingLegView

    var body: some View {
        let car = item.kind == .car
        HStack(alignment: .center) {
            side(car ? L("Pick-up") : L("Check-in"), item.startLocal, item.start, alignment: .leading)
            Spacer()
            Image(systemName: item.kind.symbol).foregroundStyle(Color.accentColor)
            Spacer()
            if let end = item.end {
                side(car ? L("Drop-off") : L("Check-out"), item.endLocal, end, alignment: .trailing)
            }
        }
    }

    private func side(_ label: String, _ local: String?, _ instant: Int64, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 1) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(day(local, instant)).font(.headline)
            if !item.allDay { Text(clock(local, instant)).font(.caption).foregroundStyle(.secondary).monospacedDigit() }
        }
    }
}

private struct Facts: View {
    let legs: [BookingLegView]

    var body: some View {
        let facts = list
        if !facts.isEmpty {
            LazyVGrid(columns: [GridItem(.flexible(), alignment: .topLeading), GridItem(.flexible(), alignment: .topLeading)], alignment: .leading, spacing: 10) {
                ForEach(facts, id: \.label) { fact in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: fact.symbol).font(.caption).foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(fact.label).font(.caption.weight(.medium))
                            Text(fact.value).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                    }
                }
            }
        }
    }

    private var list: [(label: String, value: String, symbol: String)] {
        let first = legs[0]
        var unique: [String] = []
        for n in legs.compactMap(\.number) where !unique.contains(n) { unique.append(n) }
        var seats: [String] = []
        for s in legs.compactMap(\.seat) where !seats.contains(s) { seats.append(s) }
        var out: [(label: String, value: String, symbol: String)] = []
        if let confirmation = first.confirmation { out.append((L("Confirmation"), confirmation, "number")) }
        // Legs flown by different carriers name theirs on each leg; one name here would be wrong.
        if sameProvider(legs), first.provider != nil || !unique.isEmpty {
            out.append((first.provider ?? first.kind.name, unique.isEmpty ? first.kind.name : unique.joined(separator: " · "), first.kind.symbol))
        }
        if !first.kind.leg, let address = first.place?.address { out.append((L("Address"), address, "mappin")) }
        if first.kind == .car, let from = first.from { out.append((L("Pick-up"), from.name, "mappin")) }
        if first.kind == .car, let to = first.to, to.name != first.from?.name { out.append((L("Drop-off"), to.name, "mappin")) }
        if !seats.isEmpty { out.append((L("Seat"), seats.joined(separator: ", "), "person")) }
        if !first.travellers.isEmpty { out.append((L("Travellers"), first.travellers.joined(separator: ", "), "person.2")) }
        return out
    }
}

private struct CalendarButton: View {
    @Environment(AppModel.self) private var model
    let legs: [BookingLegView]
    let bookings: BookingsView
    let small: Bool

    var body: some View {
        if bookings.calendar {
            let any = legs.contains(where: \.inCalendar)
            Group {
                if legs.allSatisfy(\.cancelled) {
                    if any {
                        Button { remove() } label: { Label(L("Remove from calendar"), systemImage: "trash") }
                            .buttonStyle(.bordered)
                    }
                } else if legs.allSatisfy(\.inCalendar) {
                    Menu {
                        Button(role: .destructive) { remove() } label: { Label(L("Remove from calendar"), systemImage: "trash") }
                    } label: {
                        Label(L("In calendar"), systemImage: "checkmark")
                    }
                    .buttonStyle(.bordered)
                } else if small {
                    Button { add() } label: { Label(L("Add to calendar"), systemImage: "calendar.badge.plus") }
                        .buttonStyle(.bordered)
                } else {
                    // The one place the brand red stays: a darker shade in dark mode keeps the
                    // white label readable.
                    Button { add() } label: { Label(L("Add to calendar"), systemImage: "calendar.badge.plus") }
                        .buttonStyle(.borderedProminent)
                        .tint(Platform.brand)
                }
            }
            .controlSize(small ? .small : .regular)
            .disabled(bookings.busy)
        }
    }

    private func add() { model.engine.addBookings(keys: legs.filter { !$0.inCalendar }.map(\.key)) }
    private func remove() { model.engine.removeBookings(keys: legs.filter(\.inCalendar).map(\.key)) }
}

extension BookingKind {
    var leg: Bool { [.flight, .train, .bus, .boat].contains(self) }

    var symbol: String {
        switch self {
        case .flight: "airplane"
        case .train: "tram.fill"
        case .bus: "bus.fill"
        case .boat: "ferry.fill"
        case .hotel: "bed.double.fill"
        case .car: "car.fill"
        case .restaurant: "fork.knife"
        case .event: "ticket.fill"
        }
    }

    var name: String {
        switch self {
        case .flight: L("Flight")
        case .train: L("Train")
        case .bus: L("Bus")
        case .boat: L("Ferry")
        case .hotel: L("Hotel")
        case .car: L("Rental car")
        case .restaurant: L("Table reservation")
        case .event: L("Ticket")
        }
    }
}

private func sameProvider(_ legs: [BookingLegView]) -> Bool {
    Set(legs.map(\.provider)).count <= 1
}

// MARK: Times where they happen

/// A wall-clock time as written for the place (`YYYY-MM-DDTHH:mm`), read in UTC so it shows as
/// written; without it, the instant in the reader's zone.
private func wall(_ local: String?, _ instant: Int64) -> (Date, TimeZone) {
    let utc = TimeZone(identifier: "UTC") ?? .gmt
    if let local {
        let parts = local.split(whereSeparator: { "-T:".contains($0) }).compactMap { Int($0) }
        if parts.count >= 3 {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = utc
            let components = DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: parts.count > 3 ? parts[3] : 12, minute: parts.count > 4 ? parts[4] : 0)
            if let date = calendar.date(from: components) { return (date, utc) }
        }
    }
    return (Date(seconds: instant), .current)
}

private func clock(_ local: String?, _ instant: Int64) -> String {
    let (date, zone) = wall(local, instant)
    var style = Date.FormatStyle(date: .omitted, time: .shortened)
    style.timeZone = zone
    return date.formatted(style)
}

private func day(_ local: String?, _ instant: Int64) -> String {
    let (date, zone) = wall(local, instant)
    var style = Date.FormatStyle().weekday(.abbreviated).day().month(.abbreviated)
    var calendar = Calendar.current
    calendar.timeZone = zone
    if calendar.component(.year, from: date) != calendar.component(.year, from: Date()) { style = style.year() }
    style.timeZone = zone
    return date.formatted(style)
}

private func span(_ first: BookingLegView, _ last: BookingLegView) -> String {
    if first.allDay {
        let from = day(first.startLocal, first.start)
        let to = day(last.endLocal ?? last.startLocal, last.end ?? last.start)
        return from == to ? from : "\(from) – \(to)"
    }
    let startDay = day(first.startLocal, first.start)
    let from = "\(startDay) · \(clock(first.startLocal, first.start))"
    guard let end = last.end else { return from }
    let endDay = day(last.endLocal, end)
    return "\(from) – \(endDay == startDay ? "" : "\(endDay) · ")\(clock(last.endLocal, end))"
}

private func duration(_ first: BookingLegView, _ last: BookingLegView) -> String? {
    guard let end = last.end, end > first.start else { return nil }
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = end - first.start < 3600 ? [.minute] : [.hour, .minute]
    formatter.unitsStyle = .abbreviated
    return formatter.string(from: TimeInterval(end - first.start))
}

private func nights(_ item: BookingLegView) -> String? {
    guard let end = item.end else { return nil }
    let (from, _) = wall(item.startLocal.map { String($0.prefix(10)) }, item.start)
    let (to, _) = wall(item.endLocal.map { String($0.prefix(10)) }, end)
    let n = Int(((to.timeIntervalSince(from)) / 86_400).rounded())
    guard n > 0 else { return nil }
    return n == 1 ? L("1 night") : L("%@ nights", "\(n)")
}

/// Asks once whether AI may read the mail the person opens in this workspace for bookings; either
/// answer is kept in their settings, where they change it later.
struct AskAiBookings: View {
    @Environment(AppModel.self) private var model
    let workspace: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L("Recognise bookings with AI?")).font(.headline)
            Text(model.demo ? L("This demo uses sample bookings. No mail is sent to AI or added to your real calendar.") : L("Mail can find flights, trains, hotels and other bookings in your mail and put them in your calendar. For this, the subject, sender and text of each mail you open are sent to Anthropic’s Claude AI through OpenRouter. You can change this in Settings at any time."))
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Button(L("Turn on")) { model.engine.setAiBookings(workspace: workspace, allowed: true) }
                    .buttonStyle(.borderedProminent)
                Button(L("Not now")) { model.engine.setAiBookings(workspace: workspace, allowed: false) }
                    .buttonStyle(.bordered)
                    .tint(.primary)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Platform.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
