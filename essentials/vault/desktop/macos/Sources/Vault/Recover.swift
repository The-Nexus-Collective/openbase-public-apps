import SwiftUI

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
    return date.formatted(date: .abbreviated, time: .shortened)
}

struct RecentlyDeletedSidebar: View {
    var body: some View {
        Label("Recently Deleted", systemImage: "trash").tag(RecentlyDeleted.tag)
    }
}

struct DeletedList: View {
    let trash: TrashView

    var body: some View {
        if trash.loading {
            ProgressView("Loading deleted items…").frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if trash.rows.isEmpty {
            ContentUnavailableView(
                "No recently deleted items",
                systemImage: "trash",
                description: Text("Items deleted from vaults you can edit show here, so you can restore them.")
            )
        } else {
            List {
                Section {
                    ForEach(trash.rows, id: \.self) { row in
                        DeletedRowView(row: row)
                    }
                } footer: {
                    Text("Owners and editors of a vault can restore its deleted items. Items deleted before a vault's key was rotated can't be restored.")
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
        ([row.vaultName, row.detail] as [String]).filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).lineLimit(1)
                if !place.isEmpty {
                    Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Text("Deleted \(stamp(row.deletedAt)) by \(row.deletedBy)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Button("Restore") { model.engine.restoreDeleted(vault: row.vault, item: row.id) }
                .disabled(!row.restorable)
                .toolTip(row.restorable ? "Put this item back in its vault" : "Changes to this vault are paused until its owner finishes the key rotation")
        }
        .padding(.vertical, 2)
        .contextMenu {
            Button("Restore") { model.engine.restoreDeleted(vault: row.vault, item: row.id) }.disabled(!row.restorable)
        }
    }
}

struct ItemHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let history: HistoryView

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Item History").font(.title2.weight(.bold))
                Text(history.title).foregroundStyle(.secondary)
            }
            if history.versions.isEmpty {
                ContentUnavailableView("No saved versions", systemImage: "clock.arrow.circlepath")
            } else {
                List(history.versions, id: \.version) { version in
                    VersionRowView(version: version, editable: history.editable)
                }
                .frame(minHeight: 280)
            }
            if history.unreadable > 0 {
                Label(
                    "\(history.unreadable) earlier \(history.unreadable == 1 ? "version" : "versions") can't be opened: they were encrypted with a vault key that was replaced after someone was removed.",
                    systemImage: "lock"
                )
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            if !history.editable {
                Label("You can see this item's history but not restore it.", systemImage: "eye")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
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
                        Text("Current").font(.caption.weight(.medium)).padding(.horizontal, 6).padding(.vertical, 1)
                            .background(.tint.opacity(0.15), in: Capsule())
                    }
                    if version.passwordChanged {
                        Label("Password changed", systemImage: "key").font(.caption).foregroundStyle(.orange)
                    }
                }
                Text("Saved by \(version.author)").font(.caption).foregroundStyle(.secondary)
                Text(version.title).lineLimit(1)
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
                    Button("Copy Password") { model.engine.copyVersionPassword(version: version.version) }
                }
                if editable && !version.current {
                    Button("Restore") { model.engine.restoreVersion(version: version.version) }
                        .toolTip("Save this version as the item's current one")
                }
            }
        }
        .padding(.vertical, 4)
    }
}
