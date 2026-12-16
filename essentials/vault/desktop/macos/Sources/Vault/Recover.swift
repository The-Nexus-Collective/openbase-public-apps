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
        } else if trash.rows.isEmpty && trash.vaults.isEmpty {
            ContentUnavailableView(
                tr("recover.empty"),
                systemImage: "trash",
                description: Text(tr("recover.emptyHint"))
            )
        } else {
            List {
                if !trash.vaults.isEmpty {
                    Section(tr("recover.sharedVaults")) {
                        ForEach(trash.vaults, id: \.id) { row in
                            VaultRecoveryRowView(row: row)
                        }
                    }
                }
                if !trash.rows.isEmpty {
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
}

struct VaultRecoveryRowView: View {
    @Environment(AppModel.self) private var model
    let row: VaultRecoveryRow

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.name)).lineLimit(1)
                if let until = row.recoverUntil {
                    Text(tr("recover.vaultUntil", ["date": stamp(until)]))
                        .font(.caption).foregroundStyle(.secondary)
                    Text(tr("recover.vaultOwnerOnly"))
                        .font(.caption).foregroundStyle(.secondary)
                } else {
                    Text(tr("recover.vaultPreparing"))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let until = row.recoverUntil {
                Button(tr("recover.restore")) { model.engine.restoreSharedVault(vault: row.id, version: row.version) }
                    .disabled(parseStamp(until).map { $0 <= Date() } ?? true)
            } else {
                Button(tr("recover.resumeVaultRemoval")) { model.engine.continueSharedVaultRemoval(vault: row.id, version: row.version) }
            }
        }
        .padding(.vertical, 2)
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
                Text(history.passwords == nil ? tr("recover.itemHistory") : tr("recover.passwordHistory")).font(.title2.weight(.bold))
                Text(shown(history.title)).foregroundStyle(.secondary)
            }
            if let passwords = history.passwords {
                PasswordHistoryList(passwords: passwords)
            } else if history.versions.isEmpty {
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
            if !history.editable && history.passwords == nil {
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

struct PasswordHistoryList: View {
    @Environment(AppModel.self) private var model
    let passwords: PasswordHistoryView

    var body: some View {
        let label = passwords.label.isEmpty ? tr("item.password") : shown(passwords.label)
        if passwords.entries.isEmpty {
            ContentUnavailableView(tr("recover.noOldPasswords"), systemImage: "key", description: Text(tr("recover.noOldPasswordsHint", ["label": label])))
        } else {
            List(passwords.entries, id: \.index) { entry in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        if let value = entry.value {
                            Text(PasswordText.coloured(value)).font(.body.monospaced()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        } else {
                            Text(verbatim: "••••••••••••").font(.body.monospaced()).foregroundStyle(.secondary)
                        }
                        Text(tr("recover.replaced", ["date": stamp(entry.replaced)])).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    IconButton(symbol: entry.value == nil ? "eye" : "eye.slash", label: entry.value == nil ? tr("item.showLabel", ["label": label]) : tr("item.hideLabel", ["label": label])) {
                        model.engine.revealOldPassword(index: entry.index, shown: entry.value == nil)
                    }
                    IconButton(symbol: "doc.on.doc", label: tr("item.copyLabel", ["label": label])) {
                        model.engine.copyOldPassword(index: entry.index)
                    }
                }
                .padding(.vertical, 2)
            }
            .frame(minHeight: 280)
        }
    }
}
