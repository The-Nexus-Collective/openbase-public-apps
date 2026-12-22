import SwiftUI

/// The account a mail lies in and, with several workspaces, its workspace, told apart by a dot of
/// the workspace's colour; the words keep the secondary colour so they stay readable.
struct MailOrigin: Equatable {
    static let tints: [Color] = [.indigo, .teal, .orange, .pink, .green, .brown, .cyan, .purple]

    var text: String
    var workspace: String?
    var tint: Color?
}

struct OriginLine: View {
    let origin: MailOrigin

    var body: some View {
        HStack(spacing: 6) {
            if let workspace = origin.workspace {
                HStack(spacing: 4) {
                    Circle().fill(origin.tint ?? .secondary).frame(width: 7, height: 7)
                    Text(workspace).fontWeight(.semibold)
                }
                .padding(.horizontal, 6)
                .padding(.vertical, 1)
                .background(.quaternary.opacity(0.6), in: Capsule())
            }
            Text(origin.text)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
}

struct MailRowView: View {
    let row: MailRow
    /// Where the mail lies, in the lists that join several accounts.
    let origin: MailOrigin?
    let compact: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(row.seen ? Color.clear : Color.accentColor)
                .frame(width: 9, height: 9)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    if row.draft {
                        Text(L("Draft")).font(.headline).foregroundStyle(.red)
                    }
                    Text(row.correspondent.isEmpty ? (row.draft ? L("No recipients") : L("(no sender)")) : row.correspondent)
                        .font(.headline.weight(row.seen ? .regular : .semibold))
                        .lineLimit(1)
                    if row.members.count > 1 {
                        Text("\(row.members.count)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 5)
                            .background(.quaternary, in: Capsule())
                            .accessibilityLabel(L("%@ messages", "\(row.members.count)"))
                    }
                    Spacer(minLength: 6)
                    if row.attachments { Image(systemName: "paperclip").font(.caption).foregroundStyle(.secondary) }
                    if row.flagged { Image(systemName: "star.fill").font(.caption).foregroundStyle(.orange) }
                    Text(shortDate(row.date)).font(.subheadline).foregroundStyle(.secondary)
                }
                Text(row.subject.isEmpty ? L("(no subject)") : row.subject)
                    .font(.subheadline)
                    .lineLimit(1)
                if !compact {
                    Text(row.preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                if let origin {
                    OriginLine(origin: origin)
                }
            }
        }
        .padding(.vertical, compact ? 1 : 4)
        .accessibilityElement(children: .combine)
    }
}

/// What a row's long press offers: everything the swipes do, and spam.
struct RowMenu: View {
    @Environment(AppModel.self) private var model
    let row: MailRow
    let role: FolderRole?

    var body: some View {
        Button { model.engine.setSeen(references: row.members, seen: !row.seen) } label: {
            Label(row.seen ? L("Mark as unread") : L("Mark as read"), systemImage: row.seen ? "envelope.badge" : "envelope.open")
        }
        Button { model.engine.setFlagged(references: row.members, flagged: !row.flagged) } label: {
            Label(row.flagged ? L("Remove star") : L("Star"), systemImage: "star")
        }
        if !row.draft {
            if role == .junk {
                Button { model.engine.moveToInbox(references: row.members) } label: { Label(L("Not spam"), systemImage: "tray.and.arrow.down") }
            } else {
                Button { model.engine.reportSpam(references: row.members) } label: { Label(L("Report spam"), systemImage: "xmark.bin") }
            }
            if role != .archive {
                Button { model.engine.archive(references: row.members) } label: { Label(L("Archive"), systemImage: "archivebox") }
            }
        }
        Button(role: .destructive) { model.trash(row.members) } label: { Label(trashLabel(role), systemImage: "trash") }
    }
}

/// Keeps only unread, flagged or mail with attachments, as the web's quick filters do.
struct FilterMenu: View {
    @Environment(AppModel.self) private var model
    let filters: ListFilters

    var body: some View {
        let active = filters.unread || filters.flagged || filters.attachments
        Menu {
            Toggle(isOn: set(\.unread)) { Label(L("Unread"), systemImage: "envelope.badge") }
            Toggle(isOn: set(\.flagged)) { Label(L("Starred"), systemImage: "star") }
            Toggle(isOn: set(\.attachments)) { Label(L("Has attachment"), systemImage: "paperclip") }
        } label: {
            Image(systemName: active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
        .accessibilityLabel(L("Filter"))
    }

    private func set(_ key: WritableKeyPath<ListFilters, Bool>) -> Binding<Bool> {
        Binding(get: { filters[keyPath: key] }, set: { on in
            var next = filters
            next[keyPath: key] = on
            model.engine.setFilters(filters: next)
        })
    }
}

/// What deleting is called where the mail lies: from the trash it is gone for good.
func trashLabel(_ role: FolderRole?) -> String { role == .trash ? L("Delete forever") : L("Trash") }

extension FolderRole {
    var symbol: String {
        switch self {
        case .inbox: "tray"
        case .drafts: "doc"
        case .sent: "paperplane"
        case .archive: "archivebox"
        case .junk: "xmark.bin"
        case .trash: "trash"
        case .other: "folder"
        }
    }
}
