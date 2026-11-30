import SwiftUI
import VaultText

enum WatchFilter: String, CaseIterable {
    case all, breached, reused, weak, unsecured, passkeyAvailable, sharedAfterRemoval, weakBesidePasskey, twoFactorAvailable, expired, expiring, duplicates, ignored

    static let tagPrefix = "watchtower:"

    var tag: String { Self.tagPrefix + rawValue }

    init?(tag: String) {
        guard tag.hasPrefix(Self.tagPrefix) else { return nil }
        self.init(rawValue: String(tag.dropFirst(Self.tagPrefix.count)))
    }

    var title: String {
        switch self {
        case .all: return tr("watch.all")
        case .breached: return tr("watch.breached")
        case .reused: return tr("watch.reused")
        case .weak: return tr("watch.weak")
        case .unsecured: return tr("watch.unsecured")
        case .passkeyAvailable: return tr("watch.passkeyAvailable")
        case .sharedAfterRemoval: return tr("watch.sharedAfterRemoval")
        case .weakBesidePasskey: return tr("watch.weakBesidePasskey")
        case .twoFactorAvailable: return tr("watch.twoFactorAvailable")
        case .expired: return tr("watch.expired")
        case .expiring: return tr("watch.expiring")
        case .duplicates: return tr("watch.duplicates")
        case .ignored: return tr("watch.ignored")
        }
    }

    var symbol: String {
        switch self {
        case .all: return "binoculars"
        case .breached: return "exclamationmark.octagon"
        case .reused: return "arrow.triangle.2.circlepath"
        case .weak: return "lock.open"
        case .unsecured: return "globe"
        case .passkeyAvailable: return "person.badge.key"
        case .sharedAfterRemoval: return "person.crop.circle.badge.xmark"
        case .weakBesidePasskey: return "key"
        case .twoFactorAvailable: return "lock.rotation"
        case .expired: return "calendar.badge.exclamationmark"
        case .expiring: return "calendar.badge.clock"
        case .duplicates: return "doc.on.doc"
        case .ignored: return "eye.slash"
        }
    }

    var tint: Color {
        switch self {
        case .breached, .sharedAfterRemoval, .expired: return .red
        case .reused, .weak, .weakBesidePasskey, .expiring: return .orange
        case .unsecured: return .yellow
        case .passkeyAvailable, .twoFactorAvailable, .duplicates: return .blue
        case .all, .ignored: return .secondary
        }
    }

    func rows(_ view: WatchtowerView) -> [WatchRow] {
        switch self {
        case .all: return []
        case .breached: return view.breached
        case .reused: return view.reused
        case .weak: return view.weak
        case .unsecured: return view.unsecured
        case .passkeyAvailable: return view.passkeyAvailable
        case .sharedAfterRemoval: return view.sharedAfterRemoval
        case .weakBesidePasskey: return view.weakBesidePasskey
        case .twoFactorAvailable: return view.twoFactorAvailable
        case .expired: return view.expired
        case .expiring: return view.expiring
        case .duplicates: return view.duplicates
        case .ignored: return view.ignored
        }
    }

    static let issues: [WatchFilter] = [.breached, .reused, .weak, .unsecured, .sharedAfterRemoval, .weakBesidePasskey, .expired, .expiring, .duplicates, .twoFactorAvailable, .passkeyAvailable]

    var changesPassword: Bool { [.breached, .reused, .weak, .weakBesidePasskey].contains(self) }
}

extension AppModel {
    static let breachCheckKey = "watchtower.breachCheck"

    static func loadBreachCheck() -> Bool {
        UserDefaults.standard.register(defaults: [breachCheckKey: true])
        return UserDefaults.standard.bool(forKey: breachCheckKey)
    }

    func setBreachCheck(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: Self.breachCheckKey)
        breachCheck = enabled
        engine.setBreachCheck(enabled: enabled)
    }

    func count(_ filter: WatchFilter) -> Int {
        filter == .all ? Set(WatchFilter.issues.flatMap { $0.rows(watchtower) }.map(\.key)).count : filter.rows(watchtower).count
    }

    func issues(vault: String, item: String) -> [WatchFilter] {
        WatchFilter.issues.filter { filter in
            filter.rows(watchtower).contains { $0.workspace == account.current && $0.vault == vault && $0.id == item }
        }
    }

    func openWatched(_ row: WatchRow) {
        if row.workspace != account.current { engine.selectWorkspace(id: row.workspace) }
        engine.openItem(vault: row.vault, item: row.id)
    }

    func alerts(of row: WatchRow) -> [String] {
        WatchFilter.issues.filter { filter in filter.rows(watchtower).contains { $0.key == row.key } }.map(\.rawValue)
    }

    func ignoredAlerts(workspace: String, vault: String, item: String) -> [String] {
        watchtower.ignored.filter { $0.workspace == workspace && $0.vault == vault && $0.id == item }.map(\.issue)
    }

    func ignore(_ row: WatchRow, alerts: [String], _ ignore: Bool) {
        Log.info("watchtower \(ignore ? "ignore" : "restore") \(alerts.joined(separator: ","))")
        engine.ignoreAlerts(workspace: row.workspace, vault: row.vault, item: row.id, alerts: alerts, ignore: ignore)
    }
}

extension WatchRow {
    var key: String { "\(workspace)/\(vault)/\(id)" }

    var websiteURL: URL? { openable(website) }
    var setupURL: URL? { openable(link) }
}

private func openable(_ text: String) -> URL? {
    let trimmed = text.trimmingCharacters(in: .whitespaces)
    guard !trimmed.isEmpty, let url = URL(string: trimmed.contains("://") ? trimmed : "https://\(trimmed)"), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
    return url
}

struct WatchtowerSidebar: View {
    @Environment(AppModel.self) private var model
    @AppStorage("sidebarWatchtowerExpanded") private var expanded = false

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            ForEach(WatchFilter.allCases.filter { $0 != .all }, id: \.self) { filter in
                Label(filter.title, systemImage: filter.symbol)
                    .badge(model.count(filter))
                    .tag(filter.tag)
            }
        } label: {
            Label(tr("watch.title"), systemImage: WatchFilter.all.symbol)
                .badge(model.count(.all))
                .tag(WatchFilter.all.tag)
        }
    }
}

struct WatchtowerList: View {
    @Environment(AppModel.self) private var model
    let filter: WatchFilter
    @State private var picked: String?

    private var shown: [WatchFilter] {
        filter == .all ? WatchFilter.issues : [filter]
    }

    var body: some View {
        let selection = Binding<String?>(
            get: { picked },
            set: { key in
                picked = key
                guard let key, let row = shown.flatMap({ f in f.rows(model.watchtower).map { (f, $0) } }).first(where: { "\($0.0.rawValue)/\($0.1.key)" == key })?.1 else { return }
                model.openWatched(row)
            }
        )
        List(selection: selection) {
            Section {
                WatchtowerHeader()
            }
            ForEach(shown, id: \.self) { issue in
                let rows = issue.rows(model.watchtower)
                Section {
                    if rows.isEmpty {
                        Text(empty(issue)).foregroundStyle(.secondary)
                    }
                    ForEach(rows, id: \.key) { row in
                        WatchRowView(row: row, issue: issue).tag("\(issue.rawValue)/\(row.key)")
                    }
                } header: {
                    Label(tr("watch.sectionCount", ["title": issue.title, "n": rows.count]), systemImage: issue.symbol)
                } footer: {
                    if let source = issue.source {
                        Text(source)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private func empty(_ issue: WatchFilter) -> String {
        switch issue {
        case .breached where !model.watchtower.breachCheck: return tr("watch.breachCheckOff")
        case .breached where model.watchtower.checking > 0: return tr("watch.checking")
        case .breached: return tr("watch.noBreached")
        case .reused: return tr("watch.noReused")
        case .weak: return tr("watch.noWeak")
        case .unsecured: return tr("watch.noUnsecured")
        case .passkeyAvailable: return tr("watch.noPasskeyAvailable")
        case .sharedAfterRemoval: return tr("watch.noSharedAfterRemoval")
        case .weakBesidePasskey: return tr("watch.noWeakBesidePasskey")
        case .twoFactorAvailable: return tr("watch.noTwoFactorAvailable")
        case .expired: return tr("watch.noExpired")
        case .expiring: return tr("watch.noExpiring")
        case .duplicates: return tr("watch.noDuplicates")
        case .ignored: return tr("watch.noIgnored")
        case .all: return ""
        }
    }
}

struct WatchtowerHeader: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(tr("watch.checkBreached"), isOn: Binding(get: { model.breachCheck }, set: { model.setBreachCheck($0) }))
            Text(tr("watch.breachExplain"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if model.watchtower.breachCheck && model.watchtower.checking > 0 {
                Label(tr("watch.checkingCount", count: Int(model.watchtower.checking)), systemImage: "hourglass").font(.caption)
            }
            if model.watchtower.breachCheck && model.watchtower.unchecked > 0 {
                Label(tr("watch.unchecked", count: Int(model.watchtower.unchecked)), systemImage: "wifi.slash")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

struct WatchRowView: View {
    @Environment(AppModel.self) private var model
    let row: WatchRow
    let issue: WatchFilter

    private var note: String {
        switch issue {
        case .breached: return tr("watch.seen", count: Int(row.count))
        case .reused: return tr("watch.samePassword", count: Int(row.count) - 1)
        case .passkeyAvailable: return tr("watch.notePasskeyAvailable")
        case .sharedAfterRemoval: return tr("watch.noteSharedAfterRemoval")
        case .weakBesidePasskey: return tr("watch.noteWeakBesidePasskey")
        case .twoFactorAvailable: return tr("watch.noteTwoFactorAvailable")
        case .expired: return tr("watch.noteExpired", ["date": IsoDay.shown(row.date)])
        case .expiring: return tr("watch.noteExpiring", ["date": IsoDay.shown(row.date)])
        case .duplicates: return tr("watch.noteDuplicates", count: Int(row.count) - 1)
        case .ignored: return WatchFilter(rawValue: row.issue)?.title ?? ""
        default: return ""
        }
    }

    private var shownIssue: WatchFilter { issue == .ignored ? WatchFilter(rawValue: row.issue) ?? .ignored : issue }

    private var place: String {
        let workspace = row.workspace == model.account.current ? nil : model.account.workspaces.first { $0.id == row.workspace }?.name
        return ([workspace, shown(row.vaultName), row.detail.isEmpty ? nil : shown(row.detail)] as [String?]).compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: shownIssue.symbol).foregroundStyle(issue.tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.title)).lineLimit(1)
                Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if !note.isEmpty {
                    Text(note).font(.caption).foregroundStyle(issue.tint)
                }
            }
            if issue == .reused || issue == .duplicates {
                Spacer()
                Text("#\((row.group + 1).formatted(.number.locale(Language.shared.locale)))").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .contextMenu { WatchRowMenu(row: row, issue: issue) }
    }
}

struct WatchRowMenu: View {
    @Environment(AppModel.self) private var model
    let row: WatchRow
    let issue: WatchFilter

    var body: some View {
        Button(tr("watch.openItem")) { model.openWatched(row) }
        if issue == .twoFactorAvailable, let url = row.setupURL ?? row.websiteURL {
            Button(tr("watch.setUpTwoFactor")) { NSWorkspace.shared.open(url) }
        }
        if issue.changesPassword, let url = row.websiteURL {
            Button(tr("watch.changePassword")) { NSWorkspace.shared.open(url) }
        } else if [.passkeyAvailable, .unsecured, .sharedAfterRemoval].contains(issue), let url = row.websiteURL {
            Button(tr("scopes.openWebsite")) { NSWorkspace.shared.open(url) }
        }
        Divider()
        if issue == .ignored {
            Button(tr("watch.restore")) { model.ignore(row, alerts: [row.issue], false) }.disabled(!row.editable)
            Button(tr("watch.restoreAll")) { model.ignore(row, alerts: model.ignoredAlerts(workspace: row.workspace, vault: row.vault, item: row.id), false) }.disabled(!row.editable)
        } else {
            Button(tr("watch.ignore")) { model.ignore(row, alerts: [issue.rawValue], true) }.disabled(!row.editable)
            Button(tr("watch.ignoreAll")) { model.ignore(row, alerts: model.alerts(of: row), true) }.disabled(!row.editable)
        }
    }
}

struct WatchtowerBadges: View {
    @Environment(AppModel.self) private var model
    let item: ItemView

    private func row(_ issue: WatchFilter) -> WatchRow? {
        issue.rows(model.watchtower).first { $0.workspace == model.account.current && $0.vault == item.vault && $0.id == item.id }
    }

    var body: some View {
        let issues = model.issues(vault: item.vault, item: item.id)
        let ignored = model.watchtower.ignored.filter { $0.workspace == model.account.current && $0.vault == item.vault && $0.id == item.id }
        if !issues.isEmpty || !ignored.isEmpty {
            FlowLayout {
                ForEach(issues, id: \.self) { issue in
                    Label(issue.badge, systemImage: issue.symbol)
                        .font(.caption.weight(.medium))
                        .lineLimit(1)
                        .fixedSize()
                        .foregroundStyle(issue.tint)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(issue.tint.opacity(0.15), in: Capsule())
                        .contextMenu {
                            if let row = row(issue) { WatchRowMenu(row: row, issue: issue) }
                        }
                }
                if let first = ignored.first {
                    Menu {
                        ForEach(ignored, id: \.issue) { row in
                            Button(tr("watch.restoreNamed", ["title": WatchFilter(rawValue: row.issue)?.title ?? row.issue])) { model.ignore(row, alerts: [row.issue], false) }
                        }
                        Divider()
                        Button(tr("watch.restoreAll")) { model.ignore(first, alerts: ignored.map(\.issue), false) }
                    } label: {
                        Label(tr("watch.ignoredOnItem", count: ignored.count), systemImage: WatchFilter.ignored.symbol).font(.caption)
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()
                    .disabled(!item.editable)
                }
            }
            .textCase(nil)
        }
    }
}

private extension WatchFilter {
    var badge: String {
        switch self {
        case .breached: return tr("watch.badgeBreached")
        case .reused: return tr("watch.badgeReused")
        case .weak: return tr("watch.badgeWeak")
        case .unsecured: return tr("watch.badgeUnsecured")
        case .passkeyAvailable: return tr("watch.badgePasskeyAvailable")
        case .sharedAfterRemoval: return tr("watch.badgeSharedAfterRemoval")
        case .weakBesidePasskey: return tr("watch.badgeWeakBesidePasskey")
        case .twoFactorAvailable: return tr("watch.badgeTwoFactorAvailable")
        case .expired: return tr("watch.badgeExpired")
        case .expiring: return tr("watch.badgeExpiring")
        case .duplicates: return tr("watch.badgeDuplicates")
        case .all, .ignored: return ""
        }
    }
}

private extension WatchFilter {
    var source: String? {
        switch self {
        case .passkeyAvailable: return tr("watch.passkeySource")
        case .twoFactorAvailable: return tr("watch.twoFactorSource")
        case .ignored: return tr("watch.ignoreExplain")
        default: return nil
        }
    }
}
