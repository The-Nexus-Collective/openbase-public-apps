import SwiftUI
import VaultText

enum WatchFilter: String, CaseIterable {
    case all, breached, reused, weak, unsecured, passkeyAvailable, sharedAfterRemoval, weakBesidePasskey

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
        }
    }

    var tint: Color {
        switch self {
        case .breached, .sharedAfterRemoval: return .red
        case .reused, .weak, .weakBesidePasskey: return .orange
        case .unsecured: return .yellow
        case .passkeyAvailable: return .blue
        case .all: return .secondary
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
        }
    }

    static let issues: [WatchFilter] = [.breached, .reused, .weak, .unsecured, .sharedAfterRemoval, .weakBesidePasskey, .passkeyAvailable]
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
}

extension WatchRow {
    var key: String { "\(workspace)/\(vault)/\(id)" }
}

struct WatchtowerSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Section(tr("watch.title")) {
            ForEach(WatchFilter.allCases, id: \.self) { filter in
                Label(filter.title, systemImage: filter.symbol)
                    .badge(model.count(filter))
                    .tag(filter.tag)
            }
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
                    if issue == .passkeyAvailable {
                        Text(tr("watch.passkeySource"))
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
        default: return ""
        }
    }

    private var place: String {
        let workspace = row.workspace == model.account.current ? nil : model.account.workspaces.first { $0.id == row.workspace }?.name
        return ([workspace, shown(row.vaultName), row.detail.isEmpty ? nil : shown(row.detail)] as [String?]).compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: issue.symbol).foregroundStyle(issue.tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.title)).lineLimit(1)
                Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if !note.isEmpty {
                    Text(note).font(.caption).foregroundStyle(issue.tint)
                }
            }
            if issue == .reused {
                Spacer()
                Text("#\((row.group + 1).formatted(.number.locale(Language.shared.locale)))").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}

struct WatchtowerBadges: View {
    @Environment(AppModel.self) private var model
    let item: ItemView

    var body: some View {
        let issues = model.issues(vault: item.vault, item: item.id)
        if !issues.isEmpty {
            HStack(spacing: 6) {
                ForEach(issues, id: \.self) { issue in
                    Label(issue.badge, systemImage: issue.symbol)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(issue.tint)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(issue.tint.opacity(0.15), in: Capsule())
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
        case .all: return ""
        }
    }
}
