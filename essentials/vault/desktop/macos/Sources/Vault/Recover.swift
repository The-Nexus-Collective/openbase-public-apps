import SwiftUI
import VaultText

enum RecentlyDeleted {
    static let tag = "recently-deleted"
}

func parseStamp(_ text: String) -> Date? {
    let precise = ISO8601DateFormatter()
    precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return precise.date(from: text) ?? ISO8601DateFormatter().date(from: text)
}

func stamp(_ text: String) -> String {
    guard let date = parseStamp(text) else { return text }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(Language.shared.locale))
}

struct RecentlyDeletedSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Label(tr("recover.recentlyDeleted"), systemImage: "trash").tag(RecentlyDeleted.tag)
            .dropDestination(for: String.self) { payload, _ in model.dropped(payload, on: .deleted) }
    }
}

struct DeletedList: View {
    let trash: TrashView

    var body: some View {
        if trash.loading {
            ProgressView(tr("recover.loading")).frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if trash.rows.isEmpty {
            ContentUnavailableView(
                tr("recover.empty"),
                systemImage: "trash",
                description: Text(tr("recover.emptyHint"))
            )
        } else {
            List {
                Section {
                    ForEach(trash.rows, id: \.self) { row in
                        DeletedRowView(row: row)
                    }
                } footer: {
                    Text(tr("recover.footer"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

struct DeletedRowView: View {
    @Environment(AppModel.self) private var model
    let row: DeletedRow

    private var place: String {
        ([shown(row.vaultName), shown(row.detail)] as [String]).filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.title)).lineLimit(1)
                if !place.isEmpty {
                    Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Text(tr("recover.deletedBy", ["date": stamp(row.deletedAt), "person": shown(row.deletedBy)])).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Button(tr("recover.restore")) { model.engine.restoreDeleted(vault: row.vault, item: row.id) }
                .disabled(!row.restorable)
                .toolTip(row.restorable ? tr("recover.restoreHelp") : tr("recover.restorePaused"))
        }
        .padding(.vertical, 2)
        .contextMenu {
            Button(tr("recover.restore")) { model.engine.restoreDeleted(vault: row.vault, item: row.id) }.disabled(!row.restorable)
        }
    }
}

struct ItemHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let history: HistoryView

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(tr("recover.itemHistory")).font(.title2.weight(.bold))
                Text(shown(history.title)).foregroundStyle(.secondary)
            }
            if history.versions.isEmpty {
                ContentUnavailableView(tr("recover.noVersions"), systemImage: "clock.arrow.circlepath")
            } else {
                List(history.versions, id: \.version) { version in
                    VersionRowView(version: version, editable: history.editable)
                }
                .frame(minHeight: 280)
            }
            if history.unreadable > 0 {
                Label(
                    tr("recover.unreadable", count: Int(history.unreadable)),
                    systemImage: "lock"
                )
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            if !history.editable {
                Label(tr("recover.viewOnlyHistory"), systemImage: "eye")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                Button(tr("done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 560, height: 520)
    }
}

struct VersionRowView: View {
    @Environment(AppModel.self) private var model
    let version: VersionRow
    let editable: Bool

    private var lines: [String] {
        [version.username, version.website].filter { !$0.isEmpty }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(stamp(version.at)).font(.headline)
                    if version.current {
                        Text(tr("recover.current")).font(.caption.weight(.medium)).padding(.horizontal, 6).padding(.vertical, 1)
                            .background(.tint.opacity(0.15), in: Capsule())
                    }
                    if version.passwordChanged {
                        Label(tr("recover.passwordChanged"), systemImage: "key").font(.caption).foregroundStyle(.orange)
                    }
                }
                Text(tr("recover.savedBy", ["person": shown(version.author)])).font(.caption).foregroundStyle(.secondary)
                Text(shown(version.title)).lineLimit(1)
                ForEach(lines, id: \.self) { line in
                    Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                if !version.notes.isEmpty {
                    Text(version.notes).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 6) {
                if version.hasPassword {
                    Button(tr("scopes.copyPassword")) { model.engine.copyVersionPassword(version: version.version) }
                }
                if editable && !version.current {
                    Button(tr("recover.restore")) { model.engine.restoreVersion(version: version.version) }
                        .toolTip(tr("recover.restoreVersionHelp"))
                }
            }
        }
        .padding(.vertical, 4)
    }
}
