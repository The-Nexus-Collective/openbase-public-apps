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
    static let all: [SortBy] = [.title, .modified, .created]

    var title: String {
        switch self {
        case .title: return tr("scopes.sortTitle")
        case .modified: return tr("scopes.sortModified")
        case .created: return tr("scopes.sortCreated")
        }
    }

    var key: String {
        switch self {
        case .title: return "title"
        case .modified: return "modified"
        case .created: return "created"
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
        }
    }
}

struct ArchiveSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Label(tr("scopes.archive"), systemImage: "archivebox").badge(Int(model.screen.archiveCount)).tag(ItemScope.archive.sidebarTag)
    }
}

struct TagSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if !model.screen.tags.isEmpty {
            Section(tr("scopes.tags")) {
                ForEach(model.screen.tags, id: \.name) { tag in
                    Label(tag.name, systemImage: "tag")
                        .lineLimit(1)
                        .badge(Int(tag.count))
                        .tag(ItemScope.tag(name: tag.name).sidebarTag)
                        .dropDestination(for: String.self) { payload, _ in model.dropped(payload, on: .tag(tag.name)) }
                }
            }
        }
    }
}

struct CategorySidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if !model.screen.categories.isEmpty {
            Section(tr("scopes.categories")) {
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
            Picker(tr("scopes.sortBy"), selection: Binding(get: { model.sort.by }, set: { model.setSort(ItemSort(by: $0, ascending: model.sort.ascending)) })) {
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
