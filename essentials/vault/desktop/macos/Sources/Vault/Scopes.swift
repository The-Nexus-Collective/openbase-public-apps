import AppKit
import SwiftUI
import VaultText

extension ItemScope {
    private static let prefix = "items:"
    private static let tagPrefix = "items:tag:"
    private static let categoryPrefix = "items:category:"

    var sidebarTag: String {
        switch self {
        case .all: return Self.prefix + "all"
        case .favorites: return Self.prefix + "favorites"
        case .passkeys: return Self.prefix + "passkeys"
        case .archive: return Self.prefix + "archive"
        case .tag(let name): return Self.tagPrefix + name
        case .category(let name): return Self.categoryPrefix + name
        }
    }

    init?(sidebarTag: String) {
        if sidebarTag.hasPrefix(Self.tagPrefix) {
            self = .tag(name: String(sidebarTag.dropFirst(Self.tagPrefix.count)))
        } else if sidebarTag.hasPrefix(Self.categoryPrefix) {
            self = .category(name: String(sidebarTag.dropFirst(Self.categoryPrefix.count)))
        } else if sidebarTag == Self.all.sidebarTag {
            self = .all
        } else if sidebarTag == Self.favorites.sidebarTag {
            self = .favorites
        } else if sidebarTag == Self.passkeys.sidebarTag {
            self = .passkeys
        } else if sidebarTag == Self.archive.sidebarTag {
            self = .archive
        } else {
            return nil
        }
    }

    var kind: String {
        switch self {
        case .all: return "all"
        case .favorites: return "favorites"
        case .passkeys: return "passkeys"
        case .archive: return "archive"
        case .tag: return "tag"
        case .category: return "category"
        }
    }

    var empty: (title: String, symbol: String, description: String) {
        switch self {
        case .all: return (tr("scopes.noItems"), "square.grid.2x2", tr("scopes.noItemsHint"))
        case .favorites: return (tr("scopes.noFavorites"), "star", tr("scopes.noFavoritesHint"))
        case .passkeys: return (tr("scopes.noPasskeys"), "person.badge.key", tr("scopes.noPasskeysHint"))
        case .archive: return (tr("scopes.noArchived"), "archivebox", tr("scopes.noArchivedHint"))
        case .tag: return (tr("scopes.noTagItems"), "tag", tr("scopes.noTagItemsHint"))
        case .category: return (tr("scopes.noKindItems"), "square.grid.2x2", tr("scopes.noKindItemsHint"))
        }
    }
}

extension SortBy {
    static let all: [SortBy] = [.title, .modified, .created, .recent]

    var title: String {
        switch self {
        case .title: return tr("scopes.sortTitle")
        case .modified: return tr("scopes.sortModified")
        case .created: return tr("scopes.sortCreated")
        case .recent: return tr("scopes.sortRecent")
        }
    }

    var key: String {
        switch self {
        case .title: return "title"
        case .modified: return "modified"
        case .created: return "created"
        case .recent: return "recent"
        }
    }
}

extension AppModel {
    private static let sortByKey = "items.sortBy"
    private static let sortAscendingKey = "items.sortAscending"

    static func loadSort() -> ItemSort {
        let defaults = UserDefaults.standard
        defaults.register(defaults: [sortByKey: SortBy.title.key, sortAscendingKey: true])
        let by = SortBy.all.first { $0.key == defaults.string(forKey: sortByKey) } ?? .title
        return ItemSort(by: by, ascending: defaults.bool(forKey: sortAscendingKey))
    }

    func setSort(_ sort: ItemSort) {
        UserDefaults.standard.set(sort.by.key, forKey: Self.sortByKey)
        UserDefaults.standard.set(sort.ascending, forKey: Self.sortAscendingKey)
        self.sort = sort
        engine.sortItems(sort: sort)
    }

    func copy(_ field: Field, of row: ItemRow) {
        engine.copy(vault: row.vault, item: row.id, field: field)
    }

    func toggleFavorite(_ row: ItemRow) {
        engine.setFavorite(vault: row.vault, item: row.id, favorite: !row.favorite)
    }

    func setArchived(vault: String, item: String, _ archived: Bool) {
        Log.info(archived ? "item archive" : "item restore")
        engine.setArchived(vault: vault, item: item, archived: archived)
    }

    func toggleArchived(_ row: ItemRow) {
        setArchived(vault: row.vault, item: row.id, screen.scope != .archive)
    }
}

extension ItemRow {
    var websiteURL: URL? {
        guard let url = URL(string: website), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }
}

enum VaultSidebarSection: String, CaseIterable {
    case vaults, tags, categories
}

// This is presentation only. The selected engine route and its open item
// never change when a section is folded.
struct VaultSidebarFolds {
    private var folded: Set<VaultSidebarSection>

    init(_ stored: String) {
        folded = Set(stored.split(separator: ",").compactMap { VaultSidebarSection(rawValue: String($0)) })
    }

    var stored: String { VaultSidebarSection.allCases.filter { folded.contains($0) }.map(\.rawValue).joined(separator: ",") }
    func isFolded(_ section: VaultSidebarSection) -> Bool { folded.contains(section) }

    mutating func toggle(_ section: VaultSidebarSection) {
        if folded.remove(section) == nil { folded.insert(section) }
    }

    func visibleSelection(_ id: String?, in section: VaultSidebarSection?) -> String? {
        if let section, isFolded(section) { return nil }
        return id
    }
}

struct VaultSectionHeading<Accessory: View>: View {
    let title: String
    let folded: Bool
    let toggle: () -> Void
    @ViewBuilder var accessory: Accessory

    var body: some View {
        let action = folded ? tr("scopes.expandSection", ["name": title]) : tr("scopes.collapseSection", ["name": title])
        HStack(spacing: 8) {
            Text(title)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            accessory
            Button(action, systemImage: folded ? "chevron.right" : "chevron.down", action: toggle)
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
                .help(action)
                .accessibilityLabel(action)
                .accessibilityValue(folded ? tr("scopes.collapsedSection") : tr("scopes.expandedSection"))
        }
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(.secondary)
        .frame(minHeight: 18)
        .selectionDisabled()
    }
}

extension VaultSectionHeading where Accessory == EmptyView {
    init(title: String, folded: Bool, toggle: @escaping () -> Void) {
        self.init(title: title, folded: folded, toggle: toggle, accessory: { EmptyView() })
    }
}

struct ScopeSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Section {
            Label(tr("scopes.allItems"), systemImage: "square.grid.2x2").badge(Int(model.screen.allCount)).tag(ItemScope.all.sidebarTag)
            Label(tr("scopes.favorites"), systemImage: "star").badge(Int(model.screen.favoriteCount)).tag(ItemScope.favorites.sidebarTag)
                .dropDestination(for: String.self) { payload, _ in model.dropped(payload, on: .favorites) }
            if model.screen.passkeyCount > 0 || model.screen.scope == .passkeys {
                Label(tr("scopes.passkeys"), systemImage: "person.badge.key").badge(Int(model.screen.passkeyCount)).tag(ItemScope.passkeys.sidebarTag)
            }
            WatchtowerSidebar()
        }
    }
}

struct ArchiveSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Label(tr("scopes.archive"), systemImage: "archivebox").badge(Int(model.screen.archiveCount)).tag(ItemScope.archive.sidebarTag)
    }
}

struct TagNode: Identifiable {
    let row: TagRow
    let children: [TagNode]?
    var id: String { row.name }

    static func tree(_ rows: [TagRow], under parent: String = "") -> [TagNode] {
        rows.filter { $0.parent == parent }
            .sorted { $0.label.compare($1.label, options: [.caseInsensitive, .numeric], locale: Language.shared.locale) == .orderedAscending }
            .map { row in
                let children = tree(rows, under: row.name)
                return TagNode(row: row, children: children.isEmpty ? nil : children)
            }
    }
}

struct TagSidebar: View {
    @Environment(AppModel.self) private var model
    let folded: Bool
    let toggle: () -> Void

    var body: some View {
        if !model.screen.tags.isEmpty {
            Section {
                VaultSectionHeading(title: tr("scopes.tags"), folded: folded, toggle: toggle)
                if !folded {
                    OutlineGroup(TagNode.tree(model.screen.tags), children: \.children) { node in
                        let tag = node.row
                        Label(tag.label, systemImage: "tag")
                            .lineLimit(1)
                            .badge(Int(tag.count))
                            .tag(ItemScope.tag(name: tag.name).sidebarTag)
                            .dropDestination(for: String.self) { payload, _ in model.dropped(payload, on: .tag(tag.name)) }
                            .contextMenu {
                                Button(tr("tags.renameMenu")) { model.renamingTag = tag.name }
                                    .disabled(model.bulkRunning)
                                Button(tr("tags.deleteMenu"), role: .destructive) { model.deletingTag = tag.name }
                                    .disabled(model.bulkRunning)
                            }
                    }
                }
            }
        }
    }
}

extension AppModel {
    func renameTag(_ from: String, to: String) {
        guard !bulkRunning else { return }
        Log.info("tag rename")
        engine.renameTag(from: from, to: to)
        if case .tag(let name) = screen.scope, name.lowercased() == from.lowercased() {
            engine.selectItems(scope: .tag(name: to.split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: "/")))
        }
    }

    func deleteTag(_ tag: String) {
        guard !bulkRunning else { return }
        Log.info("tag delete")
        engine.deleteTag(tag: tag)
        if case .tag(let name) = screen.scope, name.lowercased() == tag.lowercased() || name.lowercased().hasPrefix(tag.lowercased() + "/") {
            engine.selectItems(scope: .all)
        }
    }
}

struct RenameTagSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let tag: String
    @State private var name = ""

    private var cleaned: String {
        name.split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: "/")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(tr("tags.renameTitle", ["tag": tag])).font(.title3.weight(.semibold))
            Text(tr("tags.renameText")).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField(tr("tags.newName"), text: $name)
                .textFieldStyle(.roundedBorder)
                .onSubmit(rename)
            HStack {
                Spacer()
                Button(tr("cancel")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("tags.rename"), action: rename)
                    .keyboardShortcut(.defaultAction)
                    .disabled(cleaned.isEmpty || cleaned == tag)
            }
        }
        .padding(24)
        .frame(width: 400)
        .onAppear { name = tag }
    }

    private func rename() {
        guard !cleaned.isEmpty, cleaned != tag else { return }
        model.renameTag(tag, to: cleaned)
        dismiss()
    }
}

extension View {
    func tagActions(_ model: AppModel) -> some View {
        sheet(isPresented: Binding(get: { model.renamingTag != nil }, set: { if !$0 { model.renamingTag = nil } })) {
            if let tag = model.renamingTag { RenameTagSheet(tag: tag) }
        }
        .confirmationDialog(
            tr("tags.deleteTitle", ["tag": model.deletingTag ?? ""]),
            isPresented: Binding(get: { model.deletingTag != nil }, set: { if !$0 { model.deletingTag = nil } }),
            titleVisibility: .visible
        ) {
            Button(tr("tags.delete"), role: .destructive) {
                if let tag = model.deletingTag { model.deleteTag(tag) }
                model.deletingTag = nil
            }
        } message: {
            Text(tr("tags.deleteText"))
        }
    }
}

struct CategorySidebar: View {
    @Environment(AppModel.self) private var model
    let folded: Bool
    let toggle: () -> Void

    var body: some View {
        if !model.screen.categories.isEmpty {
            Section {
                VaultSectionHeading(title: tr("scopes.categories"), folded: folded, toggle: toggle)
                if !folded {
                    ForEach(model.screen.categories, id: \.name) { category in
                        Label(shown(category.label), systemImage: category.symbol)
                            .lineLimit(1)
                            .badge(Int(category.count))
                            .tag(ItemScope.category(name: category.name).sidebarTag)
                    }
                }
            }
        }
    }
}

struct NewItemMenu: View {
    let engine: Engine
    var shortcut = false

    var body: some View {
        ForEach(newItemTypes(), id: \.name) { type in
            let button = Button { engine.newItemOf(itemType: type.name) } label: { Label(shown(type.label), systemImage: type.symbol) }
            if shortcut && type.name == "Login" {
                button.keyboardShortcut("n", modifiers: .command)
            } else {
                button
            }
        }
    }
}

struct SortMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            Picker(tr("scopes.sortBy"), selection: Binding(get: { model.sort.by }, set: { by in
                model.setSort(ItemSort(by: by, ascending: by == .recent && model.sort.by != .recent ? false : model.sort.ascending))
            })) {
                ForEach(SortBy.all, id: \.self) { by in
                    Text(by.title).tag(by)
                }
            }
            .pickerStyle(.inline)
            Picker(tr("scopes.order"), selection: Binding(get: { model.sort.ascending }, set: { model.setSort(ItemSort(by: model.sort.by, ascending: $0)) })) {
                Text(tr("scopes.ascending")).tag(true)
                Text(tr("scopes.descending")).tag(false)
            }
            .pickerStyle(.inline)
        } label: {
            Label(tr("scopes.sort"), systemImage: "arrow.up.arrow.down")
        }
    }
}

struct ItemMenu: View {
    @Environment(AppModel.self) private var model
    let row: ItemRow
    let delete: () -> Void

    var body: some View {
        if row.hasUsername {
            Button(tr("scopes.copyUsername")) { model.copy(.username, of: row) }
        }
        if row.hasPassword {
            Button(tr("scopes.copyPassword")) { model.copy(.password, of: row) }
        }
        if row.hasTotp {
            Button(tr("scopes.copyOneTimeCode")) { model.copy(.totp, of: row) }
        }
        if let url = row.websiteURL {
            Button(tr("scopes.openWebsite")) { NSWorkspace.shared.open(url) }
        }
        ItemCopyMenu(model: model, vault: row.vault, item: row.id, title: shown(row.title))
        Divider()
        Button(tr("menu.openWindow")) { model.openItemWindow(vault: row.vault, item: row.id) }
        Button(tr("menu.copyLink")) { model.copyLink(vault: row.vault, item: row.id) }
        if row.editable {
            Divider()
            Button(tr("edit")) { model.engine.editItem(vault: row.vault, item: row.id) }
            Button(row.favorite ? tr("scopes.removeFavorite") : tr("scopes.addFavorite")) { model.toggleFavorite(row) }
            Divider()
            Button(model.screen.scope == .archive ? tr("scopes.restoreItem") : tr("scopes.archiveItem")) { model.toggleArchived(row) }
            Button(tr("scopes.deleteEllipsis"), role: .destructive, action: delete)
        }
    }
}
