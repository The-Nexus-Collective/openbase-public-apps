import AppKit
import SwiftUI

extension ItemScope {
    private static let prefix = "items:"
    private static let tagPrefix = "items:tag:"
    private static let categoryPrefix = "items:category:"

    var sidebarTag: String {
        switch self {
        case .all: return Self.prefix + "all"
        case .favorites: return Self.prefix + "favorites"
        case .passkeys: return Self.prefix + "passkeys"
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
        } else {
            return nil
        }
    }

    var kind: String {
        switch self {
        case .all: return "all"
        case .favorites: return "favorites"
        case .passkeys: return "passkeys"
        case .tag: return "tag"
        case .category: return "category"
        }
    }

    var empty: (title: String, symbol: String, description: String) {
        switch self {
        case .all: return ("No items", "square.grid.2x2", "Items in every vault of this workspace show here.")
        case .favorites: return ("No favorites", "star", "Mark an item as a favorite to find it here.")
        case .passkeys: return ("No passkeys", "person.badge.key", "Logins with a passkey show here.")
        case .tag: return ("No items with this tag", "tag", "Items with this tag show here.")
        case .category: return ("No items of this kind", "square.grid.2x2", "Items of this kind show here.")
        }
    }
}

extension SortBy {
    static let all: [SortBy] = [.title, .modified, .created]

    var title: String {
        switch self {
        case .title: return "Title"
        case .modified: return "Date Modified"
        case .created: return "Date Created"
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
            Label("All Items", systemImage: "square.grid.2x2").badge(Int(model.screen.allCount)).tag(ItemScope.all.sidebarTag)
            Label("Favorites", systemImage: "star").badge(Int(model.screen.favoriteCount)).tag(ItemScope.favorites.sidebarTag)
            if model.screen.passkeyCount > 0 || model.screen.scope == .passkeys {
                Label("Passkeys", systemImage: "person.badge.key").badge(Int(model.screen.passkeyCount)).tag(ItemScope.passkeys.sidebarTag)
            }
        }
    }
}

struct TagSidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if !model.screen.tags.isEmpty {
            Section("Tags") {
                ForEach(model.screen.tags, id: \.name) { tag in
                    Label(tag.name, systemImage: "tag")
                        .lineLimit(1)
                        .badge(Int(tag.count))
                        .tag(ItemScope.tag(name: tag.name).sidebarTag)
                }
            }
        }
    }
}

struct CategorySidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if !model.screen.categories.isEmpty {
            Section("Categories") {
                ForEach(model.screen.categories, id: \.name) { category in
                    Label(category.label, systemImage: category.symbol)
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
            let button = Button { engine.newItemOf(itemType: type.name) } label: { Label(type.label, systemImage: type.symbol) }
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
            Picker("Sort By", selection: Binding(get: { model.sort.by }, set: { model.setSort(ItemSort(by: $0, ascending: model.sort.ascending)) })) {
                ForEach(SortBy.all, id: \.self) { by in
                    Text(by.title).tag(by)
                }
            }
            .pickerStyle(.inline)
            Picker("Order", selection: Binding(get: { model.sort.ascending }, set: { model.setSort(ItemSort(by: model.sort.by, ascending: $0)) })) {
                Text("Ascending").tag(true)
                Text("Descending").tag(false)
            }
            .pickerStyle(.inline)
        } label: {
            Label("Sort", systemImage: "arrow.up.arrow.down")
        }
    }
}

struct ItemMenu: View {
    @Environment(AppModel.self) private var model
    let row: ItemRow
    let delete: () -> Void

    var body: some View {
        if row.hasUsername {
            Button("Copy Username") { model.copy(.username, of: row) }
        }
        if row.hasPassword {
            Button("Copy Password") { model.copy(.password, of: row) }
        }
        if row.hasTotp {
            Button("Copy One-Time Code") { model.copy(.totp, of: row) }
        }
        if let url = row.websiteURL {
            Button("Open Website") { NSWorkspace.shared.open(url) }
        }
        ItemCopyMenu(model: model, vault: row.vault, item: row.id, title: row.title)
        if row.editable {
            Divider()
            Button("Edit") { model.engine.editItem(vault: row.vault, item: row.id) }
            Button(row.favorite ? "Remove from Favorites" : "Add to Favorites") { model.toggleFavorite(row) }
            Divider()
            Button("Delete …", role: .destructive, action: delete)
        }
    }
}
