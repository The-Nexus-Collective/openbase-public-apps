import SwiftUI
import VaultText

struct PendingBulk {
    let rows: [ItemRow]
    let action: BulkAction
}

enum DropTarget {
    case vault(String)
    case tag(String)
    case favorites
    case deleted
}

extension ItemRow {
    var ref: ItemRef { ItemRef(vault: vault, id: id) }
}

extension BulkAction {
    var kind: String {
        switch self {
        case .move: return "move"
        case .copy: return "copy"
        case .delete: return "delete"
        case .archive(let archive): return archive ? "archive" : "restore"
        case .favorite: return "favorite"
        case .addTag: return "addTag"
        case .removeTag: return "removeTag"
        case .renameTag: return "renameTag"
        case .deleteTag: return "deleteTag"
        }
    }
}

extension AppModel {
    var pickedRows: [ItemRow] { screen.items.filter { picked.contains($0.ref) } }

    var bulkRunning: Bool { screen.bulk?.running == true }

    func runBulk(_ rows: [ItemRow], _ action: BulkAction) {
        guard !rows.isEmpty, !bulkRunning else { return }
        Log.info("bulk \(action.kind) \(rows.count)")
        engine.bulk(items: rows.map(\.ref), action: action)
    }

    func confirmBulk() {
        guard let pending = pendingBulk else { return }
        pendingBulk = nil
        runBulk(pending.rows, pending.action)
    }

    func dragPayload(_ row: ItemRow) -> String {
        let rows = pickedRows.count > 1 && picked.contains(row.ref) ? pickedRows : [row]
        let token = UUID().uuidString
        dragged = (token, rows)
        return token
    }

    func dropped(_ payload: [String], on target: DropTarget) -> Bool {
        guard let dragged, payload.contains(dragged.token) else { return false }
        self.dragged = nil
        Log.info("bulk drop \(dragged.rows.count)")
        switch target {
        case .vault(let id):
            let rows = dragged.rows.filter { $0.vault != id }
            if !rows.isEmpty { pendingBulk = PendingBulk(rows: rows, action: .move(to: id)) }
        case .tag(let name):
            runBulk(dragged.rows, .addTag(tag: name))
        case .favorites:
            runBulk(dragged.rows, .favorite(favorite: true))
        case .deleted:
            pendingBulk = PendingBulk(rows: dragged.rows, action: .delete)
        }
        return true
    }

    func vaultName(_ id: String) -> String {
        shown(screen.vaults.first { $0.id == id }?.name ?? "")
    }

    func bulkSummary(_ bulk: BulkView) -> String {
        let n = Int(bulk.changed)
        switch bulk.action {
        case .move(let to): return tr("bulk.moved", count: n, ["vault": vaultName(to)])
        case .copy(let to): return tr("bulk.copied", count: n, ["vault": vaultName(to)])
        case .delete: return tr("bulk.deleted", count: n)
        case .archive(let archive): return archive ? tr("bulk.archived", count: n) : tr("bulk.restored", count: n)
        case .favorite(let on): return on ? tr("bulk.favorited", count: n) : tr("bulk.unfavorited", count: n)
        case .addTag(let tag): return tr("bulk.tagged", count: n, ["tag": tag])
        case .removeTag(let tag): return tr("bulk.untagged", count: n, ["tag": tag])
        case .renameTag(_, let to): return tr("tags.renamed", count: n, ["tag": to])
        case .deleteTag(let tag): return tr("tags.deleted", count: n, ["tag": tag])
        }
    }

    func finishBulk() {
        guard let bulk = screen.bulk else {
            reportedBulk = nil
            return
        }
        guard !bulk.running, reportedBulk != bulk.id else { return }
        reportedBulk = bulk.id
        Log.info("bulk done \(bulk.changed) changed \(bulk.failures.count) failed")
        if bulk.failures.isEmpty {
            say(bulkSummary(bulk))
            engine.closeBulk()
        }
    }
}

struct BulkMenu: View {
    @Environment(AppModel.self) private var model
    let rows: [ItemRow]
    var showTag: () -> Void

    private var editable: [ItemRow] { rows.filter(\.editable) }
    private var targets: [VaultRow] { model.screen.vaults.filter { $0.status == .open } }
    private var tags: [String] {
        var seen = Set<String>()
        return rows.flatMap(\.tags).filter { seen.insert($0.lowercased()).inserted }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    var body: some View {
        let busy = model.bulkRunning
        let none = editable.isEmpty
        Menu(tr("move.moveTo")) {
            ForEach(targets.filter { target in editable.contains { $0.vault != target.id } }, id: \.id) { target in
                Button(target.blocked.map { tr("move.vaultBlocked", ["vault": shown(target.name), "reason": $0]) } ?? shown(target.name)) {
                    model.pendingBulk = PendingBulk(rows: editable.filter { $0.vault != target.id }, action: .move(to: target.id))
                }
                .disabled(target.blocked != nil)
            }
        }
        .disabled(busy || none)
        Menu(tr("move.copyTo")) {
            ForEach(targets, id: \.id) { target in
                Button(target.blocked.map { tr("move.vaultBlocked", ["vault": shown(target.name), "reason": $0]) } ?? shown(target.name)) {
                    model.runBulk(rows, .copy(to: target.id))
                }
                .disabled(target.blocked != nil)
            }
        }
        .disabled(busy)
        let favorite = !editable.allSatisfy(\.favorite)
        Button(favorite ? tr("scopes.addFavorite") : tr("scopes.removeFavorite")) {
            model.runBulk(editable, .favorite(favorite: favorite))
        }
        .disabled(busy || none)
        Button(tr("bulk.addTag"), action: showTag)
            .disabled(busy || none)
        Menu(tr("bulk.removeTag")) {
            ForEach(tags, id: \.self) { tag in
                Button(tag) { model.runBulk(editable, .removeTag(tag: tag)) }
            }
        }
        .disabled(busy || none || tags.isEmpty)
        let archive = model.screen.scope != .archive
        Button(archive ? tr("bulk.archive") : tr("bulk.restore")) {
            model.runBulk(editable, .archive(archived: archive))
        }
        .disabled(busy || none)
        Button(tr("scopes.deleteEllipsis"), role: .destructive) {
            model.pendingBulk = PendingBulk(rows: editable, action: .delete)
        }
        .disabled(busy || none)
    }
}

struct SelectionSummary: View {
    @Environment(AppModel.self) private var model
    let rows: [ItemRow]

    var body: some View {
        let viewOnly = rows.filter { !$0.editable }.count
        VStack(spacing: 16) {
            Image(systemName: "square.stack.3d.up")
                .font(.system(size: 44))
                .foregroundStyle(.secondary)
            Text(tr("bulk.selected", count: rows.count)).font(.title2.weight(.semibold))
            if viewOnly > 0 {
                Text(tr("bulk.viewOnly", count: viewOnly))
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 8) {
                BulkMenu(rows: rows) { model.tagging = rows.filter(\.editable) }
            }
            .controlSize(.large)
            .frame(maxWidth: 260)
            if let bulk = model.screen.bulk, bulk.running {
                BulkProgress(bulk: bulk)
            }
            List(rows, id: \.ref) { row in
                HStack(spacing: 8) {
                    ItemIcon(title: row.title, website: row.website, symbol: typeSymbol(category: row.category, symbol: row.symbol), size: 20)
                    Text(shown(row.title)).lineLimit(1)
                    Spacer()
                    Text(shown(row.vaultName)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(maxWidth: 420)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct BulkProgress: View {
    let bulk: BulkView

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ProgressView(value: Double(bulk.done), total: Double(max(bulk.total, 1)))
            Text(tr("bulk.progress", count: Int(bulk.total), ["done": Int(bulk.done)]))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: 260)
    }
}

struct BulkProgressBar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let bulk = model.screen.bulk, bulk.running, model.pickedRows.count < 2 {
            BulkProgress(bulk: bulk)
                .frame(maxWidth: .infinity)
                .padding(10)
                .background(.bar)
        }
    }
}

struct TagSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let rows: [ItemRow]
    @State private var tag = ""

    private var name: String { tag.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(tr("bulk.tagTitle", count: rows.count)).font(.title3.weight(.semibold))
            HStack {
                TextField(tr("bulk.tagName"), text: $tag)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(add)
                if !model.screen.tags.isEmpty {
                    Menu {
                        ForEach(model.screen.tags, id: \.name) { row in
                            Button(row.name) { tag = row.name }
                        }
                    } label: {
                        Image(systemName: "tag")
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()
                    .accessibilityLabel(tr("scopes.tags"))
                    .toolTip(tr("scopes.tags"))
                }
            }
            HStack {
                Spacer()
                Button(tr("cancel")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("bulk.add"), action: add)
                    .keyboardShortcut(.defaultAction)
                    .disabled(name.isEmpty)
            }
        }
        .padding(24)
        .frame(width: 380)
    }

    private func add() {
        guard !name.isEmpty else { return }
        model.runBulk(rows, .addTag(tag: name))
        dismiss()
    }
}

struct BulkReportSheet: View {
    @Environment(AppModel.self) private var model
    let bulk: BulkView

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("bulk.failed", count: bulk.failures.count)).font(.title3.weight(.semibold))
            Text(model.bulkSummary(bulk)).foregroundStyle(.secondary)
            List(Array(bulk.failures.enumerated()), id: \.offset) { _, failure in
                VStack(alignment: .leading, spacing: 2) {
                    Text(shown(failure.title)).lineLimit(1)
                    Text(shown(failure.reason)).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(minHeight: 120, maxHeight: 280)
            HStack {
                Spacer()
                Button(tr("done")) { model.engine.closeBulk() }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 440)
    }
}

extension View {
    func bulkActions(_ model: AppModel) -> some View {
        let move: (Int, String)? = model.pendingBulk.flatMap { pending in
            if case .move(let to) = pending.action { return (pending.rows.count, to) }
            return nil
        }
        let deleting = model.pendingBulk.map { if case .delete = $0.action { return true } else { return false } } ?? false
        return confirmationDialog(
            move.map { tr("bulk.moveTitle", count: $0.0, ["vault": model.vaultName($0.1)]) } ?? "",
            isPresented: Binding(get: { move != nil }, set: { if !$0 { model.pendingBulk = nil } }),
            titleVisibility: .visible
        ) {
            Button(tr("move.move")) { model.confirmBulk() }
        } message: {
            Text(tr("bulk.moveMessage", ["to": move.map { model.vaultName($0.1) } ?? ""]))
        }
        .confirmationDialog(
            tr("bulk.deleteTitle", count: model.pendingBulk?.rows.count ?? 0),
            isPresented: Binding(get: { deleting }, set: { if !$0 { model.pendingBulk = nil } }),
            titleVisibility: .visible
        ) {
            Button(tr("delete"), role: .destructive) { model.confirmBulk() }
        } message: {
            Text(tr("bulk.deleteMessage"))
        }
        .sheet(isPresented: Binding(get: { model.tagging != nil }, set: { if !$0 { model.tagging = nil } })) {
            if let rows = model.tagging { TagSheet(rows: rows) }
        }
        .sheet(isPresented: Binding(
            get: { model.screen.bulk.map { !$0.running && !$0.failures.isEmpty } ?? false },
            set: { if !$0 { model.engine.closeBulk() } }
        )) {
            if let bulk = model.screen.bulk { BulkReportSheet(bulk: bulk) }
        }
    }
}
