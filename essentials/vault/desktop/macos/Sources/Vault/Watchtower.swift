import SwiftUI

enum WatchFilter: String, CaseIterable {
    case all, breached, reused, weak, unsecured

    static let tagPrefix = "watchtower:"

    var tag: String { Self.tagPrefix + rawValue }

    init?(tag: String) {
        guard tag.hasPrefix(Self.tagPrefix) else { return nil }
        self.init(rawValue: String(tag.dropFirst(Self.tagPrefix.count)))
    }

    var title: String {
        switch self {
        case .all: return "All issues"
        case .breached: return "Breached passwords"
        case .reused: return "Reused passwords"
        case .weak: return "Weak passwords"
        case .unsecured: return "Unsecured websites"
        }
    }

    var symbol: String {
        switch self {
        case .all: return "binoculars"
        case .breached: return "exclamationmark.octagon"
        case .reused: return "arrow.triangle.2.circlepath"
        case .weak: return "lock.open"
        case .unsecured: return "globe"
        }
    }

    var tint: Color {
        switch self {
        case .breached: return .red
        case .reused, .weak: return .orange
        case .unsecured: return .yellow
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
        }
    }

    static let issues: [WatchFilter] = [.breached, .reused, .weak, .unsecured]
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
        Section("Watchtower") {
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
                    Label("\(issue.title) (\(rows.count))", systemImage: issue.symbol)
                }
            }
        }
    }

    private func empty(_ issue: WatchFilter) -> String {
        switch issue {
        case .breached where !model.watchtower.breachCheck: return "Breach check is off."
        case .breached where model.watchtower.checking > 0: return "Checking…"
        case .breached: return "No password was found in a known breach."
        case .reused: return "No password is used for more than one login."
        case .weak: return "No weak passwords."
        case .unsecured: return "No login uses an http:// website."
        case .all: return ""
        }
    }
}

struct WatchtowerHeader: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle("Check for breached passwords", isOn: Binding(get: { model.breachCheck }, set: { model.setBreachCheck($0) }))
            Text("Sends only the first 5 characters of each password's SHA-1 hash to Have I Been Pwned. Your passwords never leave this Mac.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if model.watchtower.breachCheck && model.watchtower.checking > 0 {
                Label("Checking \(model.watchtower.checking) passwords…", systemImage: "hourglass").font(.caption)
            }
            if model.watchtower.breachCheck && model.watchtower.unchecked > 0 {
                Label("\(model.watchtower.unchecked) passwords not checked. Vault tries again after the next sync or save.", systemImage: "wifi.slash")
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
        case .breached: return "Seen \(row.count.formatted()) times in breaches"
        case .reused: return "Same password as \(row.count - 1) other \(row.count == 2 ? "item" : "items")"
        default: return ""
        }
    }

    private var place: String {
        let workspace = row.workspace == model.account.current ? nil : model.account.workspaces.first { $0.id == row.workspace }?.name
        return ([workspace, row.vaultName, row.detail.isEmpty ? nil : row.detail] as [String?]).compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: issue.symbol).foregroundStyle(issue.tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).lineLimit(1)
                Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if !note.isEmpty {
                    Text(note).font(.caption).foregroundStyle(issue.tint)
                }
            }
            if issue == .reused {
                Spacer()
                Text("#\(row.group + 1)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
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
        case .breached: return "Breached"
        case .reused: return "Reused"
        case .weak: return "Weak"
        case .unsecured: return "Unsecured website"
        case .all: return ""
        }
    }
}
