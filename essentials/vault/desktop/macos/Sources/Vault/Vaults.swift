import SwiftUI
import VaultText

struct VaultsPane: View {
    @Environment(AppModel.self) private var model
    @AppStorage("vault.sidebar.folded") private var foldedSections = ""

    private var folds: VaultSidebarFolds { VaultSidebarFolds(foldedSections) }

    private func toggle(_ section: VaultSidebarSection) {
        var next = folds
        next.toggle(section)
        foldedSections = next.stored
    }

    private func visibleSelection(searching: Bool) -> String? {
        if searching { return nil }
        if let watch = model.watch { return watch.tag }
        if model.trash != nil { return RecentlyDeleted.tag }
        if let scope = model.screen.scope {
            switch scope {
            case .tag: return folds.visibleSelection(scope.sidebarTag, in: .tags)
            case .category: return folds.visibleSelection(scope.sidebarTag, in: .categories)
            default: return scope.sidebarTag
            }
        }
        return folds.visibleSelection(model.screen.selected, in: .vaults)
    }

    var body: some View {
        @Bindable var model = model
        let query = model.vaultQuery
        let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
        let selection = Binding<String?>(
            get: { visibleSelection(searching: searching) },
            set: { id in
                // Removing a row can make List publish a nil selection.
                // That only clears the highlight, not the current content.
                guard let id, id != visibleSelection(searching: searching) else { return }
                Log.info("sidebar \(id == RecentlyDeleted.tag || id.hasPrefix(WatchFilter.tagPrefix) ? id : ItemScope(sidebarTag: id)?.kind ?? "vault")")
                model.selectSidebar(id)
            }
        )
        NavigationSplitView {
            // The account under the list, not an inset over it: an inset has no backdrop of its
            // own, so the last rows showed through it.
            VStack(spacing: 0) {
                List(selection: selection) {
                    ScopeSidebar()
                    Section {
                        VaultSectionHeading(title: tr("vaults.title"), folded: folds.isFolded(.vaults), toggle: { toggle(.vaults) }) {
                            Button { model.creatingVault = true } label: { Image(systemName: "plus") }
                                .buttonStyle(.borderless)
                                .help(tr("manage.newVault"))
                                .accessibilityLabel(tr("manage.newVault"))
                                .accessibilityIdentifier("vault.sidebar.new-vault")
                        }
                        if !folds.isFolded(.vaults) {
                            ForEach(model.screen.vaults, id: \.id) { row in
                                VaultLabel(row: row).tag(row.id)
                                    .contextMenu { VaultMenu(row: row) }
                                    .dropDestination(for: String.self) { payload, _ in model.dropped(payload, on: .vault(row.id)) }
                            }
                            if !searching, model.watch == nil, model.trash == nil, model.canManage {
                                Button {
                                    model.openVaultAccess(vault: model.screen.selected)
                                } label: {
                                    Label(tr("manage.accessShortcut"), systemImage: "person.2.badge.gearshape")
                                }
                                .buttonStyle(.borderless)
                                .accessibilityIdentifier("vault.sidebar.manage-access")
                            }
                        }
                    }
                    TagSidebar(folded: folds.isFolded(.tags), toggle: { toggle(.tags) })
                    CategorySidebar(folded: folds.isFolded(.categories), toggle: { toggle(.categories) })
                    Section {
                        ArchiveSidebar()
                        RecentlyDeletedSidebar()
                    }
                }
                AccountButton()
                    .padding([.horizontal, .bottom], 8)
            }
            .navigationSplitViewColumnWidth(min: 220, ideal: 250, max: 340)
        } content: {
            VaultContent(searching: searching)
                .safeAreaInset(edge: .top, spacing: 0) { UnsyncedBanner() }
                .safeAreaInset(edge: .bottom, spacing: 0) { BulkProgressBar() }
                .navigationTitle(searching ? tr("vaults.searchAll") : model.placeTitle)
                .navigationSubtitle(model.listsItems(searching: searching) ? tr("vaults.itemCount", count: model.screen.items.count) : "")
                // What acts on the list sits over it, as in Mail: two capsules on macOS 26.
                .toolbar {
                    ToolbarItemGroup(placement: .primaryAction) {
                        if model.screen.syncing { ProgressView().controlSize(.small) }
                        Button { model.engine.refreshVaults() } label: { Label(tr("vaults.refresh"), systemImage: "arrow.clockwise") }
                            .help(tr("vaults.refresh"))
                            .disabled(model.screen.syncing)
                        SortMenu()
                            .help(tr("vaults.sortItems"))
                    }
                    #if compiler(>=6.2)
                    ToolbarSpacing()
                    #endif
                    ToolbarItem(placement: .primaryAction) {
                        Menu {
                            NewItemMenu(engine: model.engine)
                        } label: {
                            Label(tr("vaults.newItem"), systemImage: "plus")
                        } primaryAction: {
                            model.engine.newItem()
                        }
                        .help(tr("vaults.newItemHelp"))
                        .disabled(!model.canAddItem)
                    }
                }
                .navigationSplitViewColumnWidth(min: 300, ideal: 340, max: 480)
        } detail: {
            Group {
                let picked = model.pickedRows
                if picked.count > 1 {
                    SelectionSummary(rows: picked)
                } else if let item = model.screen.item {
                    ItemDetail(item: item)
                } else {
                    ContentUnavailableView(tr("vaults.noItemSelected"), systemImage: "key")
                }
            }
            // What acts on the whole vault, after the item's own buttons and before the search.
            .toolbar {
                #if compiler(>=6.2)
                ToolbarSpacing()
                #endif
                ToolbarItemGroup(placement: .primaryAction) {
                    Button {
                        model.openVaultAccess(vault: model.screen.selected)
                    } label: {
                        Label(tr("manage.accessShortcut"), systemImage: "person.2.badge.gearshape")
                    }
                    .help(tr("manage.accessShortcut"))
                    .disabled(!model.canManage)
                    Button { model.lockAll() } label: { Label(tr("lock"), systemImage: "lock") }
                        .help(tr("vaults.lockHelp"))
                        .disabled(!model.canLockAll)
                }
            }
        }
        .sheet(isPresented: Binding(
            get: { model.history != nil },
            set: { shown in if !shown { model.engine.closeHistory() } }
        )) {
            if let history = model.history {
                ItemHistorySheet(history: history)
            }
        }
        .sheet(isPresented: Binding(
            get: { model.screen.editor != nil },
            set: { shown in if !shown { model.closeEditor() } }
        )) {
            if let editor = model.screen.editor {
                ItemEditor(editor: editor)
            }
        }
        .vaultManagement()
        .vaultImport()
        .vaultExport(model)
        .moveConfirmation(model)
        .bulkActions(model)
        .tagActions(model)
        .searchable(
            text: Binding(get: { model.vaultQuery }, set: model.searchVault),
            isPresented: $model.vaultSearchPresented, placement: .toolbar, prompt: tr("vaults.searchAll")
        )
        .searchSuggestions { FilterSuggestions(query: query) }
    }
}

extension AppModel {
    /// The place picked in the sidebar, as the list's title.
    var placeTitle: String {
        if trash != nil { return tr("recover.recentlyDeleted") }
        if let watch { return watch.title }
        switch screen.scope {
        case .all: return tr("scopes.allItems")
        case .favorites: return tr("scopes.favorites")
        case .passkeys: return tr("scopes.passkeys")
        case .archive: return tr("scopes.archive")
        case .tag(let name): return screen.tags.first { $0.name == name }?.label ?? name
        case .category(let name): return screen.categories.first { $0.name == name }.map { shown($0.label) } ?? name
        case nil: return screen.vaults.first { $0.id == screen.selected }.map { shown($0.name) } ?? tr("vaults.title")
        }
    }

    /// Whether the list shows items, whose number goes under its title; not deleted ones,
    /// Watchtower's findings or a vault that did not open.
    func listsItems(searching: Bool) -> Bool {
        if searching { return true }
        if trash != nil || watch != nil { return false }
        if screen.scope != nil { return true }
        return screen.vaults.first { $0.id == screen.selected }?.status == .open
    }
}

#if compiler(>=6.2)
/// A gap between two groups of toolbar buttons; before macOS 26 they have no groups to part.
/// ToolbarSpacer exists only in the macOS 26 SDK (Swift 6.2).
struct ToolbarSpacing: ToolbarContent {
    var body: some ToolbarContent {
        if #available(macOS 26, *) {
            ToolbarSpacer(.fixed, placement: .primaryAction)
        }
    }
}
#endif

extension View {
    /// A strip over the top or bottom of a column: floating glass on macOS 26, where the column
    /// scrolls on under it, and the system's bar with a divider towards the content before.
    @ViewBuilder func barBackground(divider edge: VerticalEdge? = nil) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26, *) {
            glassEffect(.regular, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(8)
        } else {
            oldBar(divider: edge)
        }
        #else
        oldBar(divider: edge)
        #endif
    }

    private func oldBar(divider edge: VerticalEdge?) -> some View {
        background(.bar)
            .overlay(alignment: edge == .top ? .top : .bottom) {
                if edge != nil { Divider() }
            }
    }
}

extension AppModel {
    func selectSidebar(_ id: String) {
        clearVaultSearch()
        picked = []
        if id == RecentlyDeleted.tag {
            watch = nil
            engine.showDeleted()
            return
        }
        if trash != nil { engine.hideDeleted() }
        watch = WatchFilter(tag: id)
        if watch != nil { return }
        if let scope = ItemScope(sidebarTag: id) {
            if scope != screen.scope { engine.selectItems(scope: scope) }
        } else if id != screen.selected {
            engine.selectVault(id: id)
        }
    }
}

struct VaultLabel: View {
    let row: VaultRow

    private var symbol: String {
        switch row.status {
        case .open: return "lock.shield"
        case .needsVerification: return "checkmark.shield"
        case .keyChanged: return "exclamationmark.shield"
        case .failed: return "exclamationmark.triangle"
        }
    }

    var body: some View {
        Label {
            Text(shown(row.name))
        } icon: {
            if let picture = row.picture {
                VaultPicture(color: picture.color, icon: picture.icon, size: 18)
            } else {
                Image(systemName: symbol)
            }
        }
            .foregroundStyle(row.status == .open ? .primary : .secondary)
            .lineLimit(1)
    }
}

struct FilterSuggestions: View {
    let query: String

    private var filters: [(word: String, valued: Bool)] {
        [
            (tr("search.keyword.favorite"), false), (tr("search.keyword.untagged"), false), (tr("search.keyword.passkey"), false),
            (tr("search.keyword.tag"), true), (tr("search.keyword.category"), true), (tr("search.keyword.vault"), true),
        ]
    }

    var body: some View {
        let last = query.split(separator: " ", omittingEmptySubsequences: false).last.map(String.init) ?? ""
        if last.hasPrefix("="), !last.contains(":") {
            let head = String(query.dropLast(last.count))
            ForEach(filters, id: \.word) { filter in
                let word = "=" + filter.word + (filter.valued ? ":" : "")
                if word.lowercased().hasPrefix(last.lowercased()) {
                    Text(word).searchCompletion(head + word + (filter.valued ? "" : " "))
                }
            }
        }
    }
}

struct RecentList: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let selection = Binding<ItemRef?>(
            get: { model.screen.item.map { ItemRef(vault: $0.vault, id: $0.id) } },
            set: { ref in if let ref { model.engine.openItem(vault: ref.vault, item: ref.id) } }
        )
        List(selection: selection) {
            Section(tr("vaults.recentlyOpened")) {
                ForEach(model.screen.recent, id: \.ref) { row in
                    HStack(spacing: 10) {
                        ItemIcon(title: row.title, website: row.website, symbol: typeSymbol(category: row.category, symbol: row.symbol))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(shown(row.title)).lineLimit(1)
                            let caption = ([shown(row.detail), shown(row.vaultName)] as [String]).filter { !$0.isEmpty }.joined(separator: " · ")
                            if !caption.isEmpty {
                                Text(caption).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                    .padding(.vertical, 2)
                    .tag(row.ref)
                }
            }
        }
    }
}

struct VaultContent: View {
    @Environment(AppModel.self) private var model
    @Environment(\.isSearching) private var isSearching
    let searching: Bool

    private var selected: VaultRow? {
        model.screen.vaults.first { $0.id == model.screen.selected }
    }

    var body: some View {
        if isSearching, !searching, !model.screen.recent.isEmpty {
            RecentList()
        } else if !searching, let trash = model.trash {
            DeletedList(trash: trash)
        } else if !searching, let watch = model.watch {
            WatchtowerList(filter: watch)
        } else if !searching, let selected {
            switch selected.status {
            case .open:
                ItemList(searching: false)
            case .needsVerification(let owner, let fingerprint):
                VerifyPane(vault: selected.id, owner: owner, fingerprint: fingerprint)
            case .keyChanged(let owner, let pinned, let current):
                KeyChangedPane(owner: owner, pinned: pinned, current: current)
            case .failed(let message):
                ContentUnavailableView(tr("vaults.couldNotOpen"), systemImage: "exclamationmark.triangle", description: Text(shown(message)))
            }
        } else {
            ItemList(searching: searching)
        }
    }
}

struct ItemList: View {
    @Environment(AppModel.self) private var model
    let searching: Bool
    @State private var deleting: ItemRow?

    private var place: Bool { searching || model.screen.scope != nil }

    private func caption(_ row: ItemRow) -> String {
        ([shown(row.detail), place ? shown(row.vaultName) : ""] as [String]).filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        let open = model.screen.item.map { ItemRef(vault: $0.vault, id: $0.id) }
        let selection = Binding<Set<ItemRef>>(
            get: {
                let picked = model.pickedRows
                if picked.count > 1 { return Set(picked.map(\.ref)) }
                return open.map { [$0] } ?? []
            },
            set: { refs in
                if refs.count > 1 {
                    model.picked = refs
                    return
                }
                model.picked = []
                if let ref = refs.first, ref != open { model.engine.openItem(vault: ref.vault, item: ref.id) }
            }
        )
        if model.screen.items.isEmpty {
            if searching {
                ContentUnavailableView.search(text: model.screen.query)
            } else if let scope = model.screen.scope {
                ContentUnavailableView(scope.empty.title, systemImage: scope.empty.symbol, description: Text(scope.empty.description))
            } else {
                ContentUnavailableView(tr("vaults.noItems"), systemImage: "key", description: Text(tr("vaults.noItemsHint")))
            }
        } else {
            List(model.screen.items, id: \.ref, selection: selection) { row in
                HStack(spacing: 10) {
                    ItemIcon(title: row.title, website: row.website, symbol: typeSymbol(category: row.category, symbol: row.symbol))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            Text(shown(row.title)).lineLimit(1)
                            if row.hasPasskey {
                                Image(systemName: "person.badge.key")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .accessibilityLabel(tr("item.passkey"))
                                    .toolTip(tr("item.passkey"))
                            }
                        }
                        let caption = caption(row)
                        if !caption.isEmpty {
                            Text(caption).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
                .padding(.vertical, 2)
                .draggable(model.dragPayload(row))
            }
            .contextMenu(forSelectionType: ItemRef.self) { refs in
                let rows = model.screen.items.filter { refs.contains($0.ref) }
                if rows.count == 1, let row = rows.first {
                    ItemMenu(row: row) { deleting = row }
                } else if rows.count > 1 {
                    BulkMenu(rows: rows) { model.tagging = rows.filter(\.editable) }
                }
            }
            .onDeleteCommand {
                guard model.screen.scope != .archive else { return }
                let refs = selection.wrappedValue
                let rows = model.screen.items.filter { refs.contains($0.ref) && $0.editable }
                if refs.count > 1 {
                    model.runBulk(rows, .archive(archived: true))
                } else if let row = rows.first {
                    model.toggleArchived(row)
                }
            }
            .deleteConfirmation(isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
                if let row = deleting { model.engine.deleteItem(vault: row.vault, item: row.id) }
            }
        }
    }
}

struct ItemDetail: View {
    @Environment(AppModel.self) private var model
    let item: ItemView
    var host: ItemHost = .main
    @State private var wifiCode: WifiCode?

    private func code(_ otp: OneTimeCode) -> some View {
        HStack(spacing: 8) {
            Text(groupedCode(otp.code))
                .font(.title3.monospacedDigit().weight(.medium))
                .foregroundStyle(otp.remaining <= 5 ? Color.orange : Color.primary)
            CountdownRing(remaining: otp.remaining, period: otp.period)
        }
    }

    private func copy(_ field: Field) -> () -> Void {
        { model.copyField(field, of: item, in: host) }
    }

    private func large(_ field: Field, _ label: String) -> () -> Void {
        { model.largeType(field, label: label, of: item, in: host) }
    }

    private func large(text: String, _ label: String) -> () -> Void {
        { model.largeType(text: text, label: label) }
    }

    private func reference(_ field: Field) -> (() -> Void)? {
        model.copiesSecretReferences(in: host) ? { model.copySecretReference(field, of: item) } : nil
    }

    var body: some View {
        Form {
            if item.archived {
                Section {
                    HStack {
                        Label(tr("item.archivedBanner"), systemImage: "archivebox").foregroundStyle(.secondary)
                        Spacer()
                        if item.editable && host.isMain {
                            Button(tr("scopes.restoreItem")) { model.setArchived(vault: item.vault, item: item.id, false) }
                        }
                    }
                }
            }
            Section {
                if let username = item.username {
                    DetailRow(label: tr("item.username"), copy: copy(.username), largeType: large(text: username, tr("item.username"))) {
                        Text(username).lineLimit(1)
                    }
                    .environment(\.secretReference, reference(.username))
                }
                if item.hasPassword {
                    SecretRow(label: tr("item.password"), value: item.password, field: .password, item: item, host: host, largeType: true, history: true)
                }
                if let otp = item.oneTime {
                    DetailRow(label: tr("item.oneTimeCode"), copy: copy(.totp), largeType: large(.totp, tr("item.oneTimeCode"))) {
                        code(otp)
                    }
                    .environment(\.secretReference, reference(.totp))
                } else if item.hasTotp {
                    Text(tr("item.otpUnsupported")).foregroundStyle(.secondary)
                }
                ForEach(Array(item.links.enumerated()), id: \.offset) { _, link in
                    DetailRow(label: shown(link.label), copy: { model.copied(link.url) }, largeType: large(text: link.url, shown(link.label))) {
                        Text(link.url).lineLimit(1).truncationMode(.middle)
                    } actions: {
                        if let url = savedWebsite(link.url) {
                            IconButton(symbol: "arrow.up.forward.square", label: tr("item.openLabel", ["label": shown(link.label)])) { NSWorkspace.shared.open(url) }
                        }
                    }
                }
                if !item.supported {
                    Text(tr("item.openInBrowser")).foregroundStyle(.secondary)
                }
            } header: {
                HStack(spacing: 12) {
                    ItemIcon(title: shown(item.title), website: item.links.first { !$0.url.isEmpty }?.url ?? "", symbol: typeSymbol(category: item.category, symbol: item.symbol), size: 56)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(shown(item.title)).font(.title.weight(.semibold)).textCase(nil)
                        if !item.categoryLabel.isEmpty {
                            Text(shown(item.categoryLabel)).font(.callout).foregroundStyle(.secondary).textCase(nil)
                        }
                        WatchtowerBadges(item: item)
                    }
                }
            }
            if let passkey = item.passkey {
                PasskeySection(item: item, passkey: passkey, host: host)
            }
            ForEach(item.sections, id: \.index) { section in
                Section(shown(section.title)) {
                    ForEach(section.fields, id: \.index) { field in
                        let label = field.brand.map { "\(shown(field.label)) · \($0)" } ?? shown(field.label)
                        let displayed = field.value.map { field.kind == "date" ? IsoDay.shown($0) : fieldDisplay(kind: field.kind, value: $0) }
                        let at = Field.concealed(section: section.index, field: field.index)
                        if field.kind == "otp" {
                            if let otp = field.oneTime {
                                DetailRow(label: label, copy: copy(at), largeType: large(at, label)) {
                                    code(otp)
                                }
                                .environment(\.secretReference, reference(at))
                            } else {
                                LabeledContent(label) { Text(tr("item.otpNotSupported")).foregroundStyle(.secondary) }
                            }
                        } else if field.concealed {
                            SecretRow(
                                label: label, value: displayed, field: at, item: item, host: host, largeType: field.kind == "password", multiline: field.kind == "multiline",
                                history: field.kind == "password", sshKey: item.itemType == SshKeys.itemType && field.id == SshKeys.privateKey
                            )
                        } else if field.kind == "signIn" {
                            DetailRow(label: label, copy: { model.copied(field.linked ?? "") }) {
                                Text(field.linked.map(shown) ?? tr("item.signInMissing")).foregroundStyle(field.linked == nil ? .secondary : .primary)
                            } actions: {
                                if field.linked != nil, let target = field.value {
                                    IconButton(symbol: "arrow.up.forward.square", label: tr("item.openLabel", ["label": label])) { model.engine.openLink(vault: item.vault, item: target) }
                                }
                            }
                        } else if field.kind == "multiline" || field.kind == "address" {
                            DetailRow(label: label, copy: { model.copied(field.value ?? "") }) {
                                Text(displayed ?? "").font(.body.monospaced()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                            } actions: {
                                if item.itemType == SshKeys.itemType, field.id == SshKeys.publicKey, let key = field.value, !key.isEmpty {
                                    SshPublicKeySave(title: shown(item.title), publicKey: key)
                                }
                            }
                            .environment(\.secretReference, reference(at))
                        } else {
                            DetailRow(label: label, copy: { model.copied(field.value ?? "") }, largeType: large(text: displayed ?? "", label)) {
                                Text(displayed ?? "").lineLimit(field.kind == "url" ? 1 : nil).truncationMode(.middle)
                            } actions: {
                                if field.kind == "url", let url = savedWebsite(field.value ?? "") {
                                    IconButton(symbol: "arrow.up.forward.square", label: tr("item.openLabel", ["label": label])) { NSWorkspace.shared.open(url) }
                                }
                                if let url = contactLink(kind: field.kind, value: field.value ?? "") {
                                    IconButton(symbol: field.kind == "email" ? "envelope" : "phone", label: field.kind == "email" ? tr("item.emailLabel", ["label": label]) : tr("item.callLabel", ["label": label])) { NSWorkspace.shared.open(url) }
                                }
                            }
                            .environment(\.secretReference, reference(at))
                        }
                    }
                }
            }
            if let wifi = item.wifi {
                Section {
                    Button { showWifiCode(wifi) } label: { Label(tr("wifi.showCode"), systemImage: "qrcode") }
                }
            }
            if host.isMain, SshKeys.publicKey(of: item) != nil {
                Section {
                    Button { model.commitSigningShown = true } label: { Label(tr("signing.configure"), systemImage: "signature") }
                }
            }
            if !item.notes.isEmpty {
                Section {
                    NotesText(text: item.notes)
                } header: {
                    HStack {
                        Text(tr("item.notes"))
                        Spacer()
                        IconButton(symbol: "doc.on.doc", label: tr("item.copyNotes")) { model.copied(item.notes) }
                    }
                }
            }
            if !item.tags.isEmpty {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(tr("item.tags")).font(.caption).foregroundStyle(.secondary)
                        TagPills(tags: item.tags)
                    }
                }
            }
            if let readOnly = item.readOnly {
                Section {
                    Label(shown(readOnly), systemImage: "lock").foregroundStyle(.secondary)
                }
            }
            if item.created != nil || item.modified != nil {
                Section {
                    ItemDates(created: item.created, modified: item.modified)
                }
                .font(.callout)
                .foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .sheet(item: $wifiCode) { code in WifiCodeSheet(code: code) }
        .modifier(MainDetailChrome(item: item, active: host.isMain))
    }

    private func showWifiCode(_ wifi: WifiView) {
        let network = wifi.network
        let security = wifi.security
        guard let field = wifi.password else {
            wifiCode = WifiCode(network: network, payload: wifiQr(network: network, security: security, password: ""))
            return
        }
        model.withSecret(field, of: item, in: host) { password in
            wifiCode = WifiCode(network: network, payload: wifiQr(network: network, security: security, password: password))
        }
    }
}

struct MainDetailChrome: ViewModifier {
    @Environment(AppModel.self) private var model
    let item: ItemView
    let active: Bool

    func body(content: Content) -> some View {
        if active {
            content
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button { model.engine.openHistory(vault: item.vault, item: item.id) } label: { Label(tr("item.history"), systemImage: "clock.arrow.circlepath") }
                            .help(tr("item.history"))
                    }
                    if item.editable {
                        #if compiler(>=6.2)
                        ToolbarSpacing()
                        #endif
                        ToolbarItemGroup(placement: .primaryAction) {
                            Button { model.engine.editItem(vault: item.vault, item: item.id) } label: { Label(tr("edit"), systemImage: "pencil") }
                                .help(tr("item.editHelp"))
                                .keyboardShortcut("e", modifiers: .command)
                            Button { model.setArchived(vault: item.vault, item: item.id, !item.archived) } label: {
                                Label(item.archived ? tr("scopes.restoreItem") : tr("scopes.archiveItem"), systemImage: item.archived ? "arrow.uturn.backward" : "archivebox")
                            }
                            Button(role: .destructive) { model.deletingItem = true } label: { Label(tr("delete"), systemImage: "trash") }
                                .help(tr("delete"))
                        }
                    }
                }
                .deleteConfirmation(isPresented: Bindable(model).deletingItem) { model.engine.deleteItem(vault: item.vault, item: item.id) }
                .passkeyDeleteConfirmation(model)
                .sheet(isPresented: Bindable(model).commitSigningShown) {
                    if let key = SshKeys.publicKey(of: item) { CommitSigningSheet(publicKey: key) }
                }
        } else {
            content
        }
    }
}

struct PasskeySection: View {
    @Environment(AppModel.self) private var model
    let item: ItemView
    let passkey: PasskeyView
    var host: ItemHost = .main

    var body: some View {
        Section {
            LabeledContent(tr("passkey.site"), value: passkey.site)
            if !passkey.userName.isEmpty {
                LabeledContent(tr("item.username"), value: passkey.userName)
            }
            LabeledContent(tr("item.created"), value: Date(timeIntervalSince1970: Double(passkey.created) / 1000).formatted(Date.FormatStyle(date: .long, time: .shortened).locale(Language.shared.locale)))
        } header: {
            HStack {
                Label(tr("item.passkey"), systemImage: "person.badge.key")
                Spacer()
                if item.editable && host.isMain {
                    Button(tr("passkey.deleteEllipsis"), role: .destructive) { model.deletingPasskey = item }
                        .buttonStyle(.borderless)
                        .textCase(nil)
                }
            }
        }
    }
}

extension View {
    func passkeyDeleteConfirmation(_ model: AppModel) -> some View {
        confirmationDialog(
            tr("passkey.deleteTitle"),
            isPresented: Binding(get: { model.deletingPasskey != nil }, set: { if !$0 { model.deletingPasskey = nil } }),
            titleVisibility: .visible,
            presenting: model.deletingPasskey
        ) { item in
            Button(tr("passkey.delete"), role: .destructive) {
                Log.info("passkey delete")
                model.engine.deletePasskey(vault: item.vault, item: item.id)
            }
        } message: { _ in
            Text(tr("passkey.deleteMessage"))
        }
    }
}

struct SecretRow: View {
    @Environment(AppModel.self) private var model
    let label: String
    let value: String?
    let field: Field
    let item: ItemView
    var host: ItemHost = .main
    var largeType = false
    var multiline = false
    var history = false
    var sshKey = false

    var body: some View {
        DetailRow(
            label: label,
            copy: { model.copyField(field, of: item, in: host) },
            largeType: multiline ? nil : { model.largeType(field, label: label, of: item, in: host) }
        ) {
            if let value {
                Text(multiline ? AttributedString(value) : PasswordText.coloured(value))
                    .font(.body.monospaced())
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("••••••••••••").font(.body.monospaced()).foregroundStyle(.secondary).lineLimit(1)
            }
        } actions: {
            IconButton(symbol: value == nil ? "eye" : "eye.slash", label: value == nil ? tr("item.showLabel", ["label": label]) : tr("item.hideLabel", ["label": label])) {
                model.reveal(field, value == nil, of: item, in: host)
            }
            if largeType {
                IconButton(symbol: "textformat.size", label: tr("item.showLargeType")) { model.largeType(field, label: label, of: item, in: host) }
            }
            if history, host.isMain {
                IconButton(symbol: "clock.arrow.circlepath", label: tr("item.passwordHistory")) {
                    model.engine.openPasswordHistory(vault: item.vault, item: item.id, field: field)
                }
            }
            if sshKey {
                SshKeyExportMenu(field: field, item: item, host: host)
            }
        }
        .environment(\.secretReference, model.copiesSecretReferences(in: host) ? { model.copySecretReference(field, of: item) } : nil)
    }
}

extension View {
    func deleteConfirmation(isPresented: Binding<Bool>, delete: @escaping () -> Void) -> some View {
        confirmationDialog(tr("item.deleteTitle"), isPresented: isPresented, titleVisibility: .visible) {
            Button(tr("item.delete"), role: .destructive, action: delete)
        } message: {
            Text(tr("item.deleteMessage"))
        }
    }
}

struct VerifyPane: View {
    @Environment(AppModel.self) private var model
    let vault: String
    let owner: String
    let fingerprint: String
    @State private var verifying = false

    var body: some View {
        ContentUnavailableView {
            Label(tr("verify.title", ["owner": shown(owner)]), systemImage: "checkmark.shield")
        } description: {
            Text(tr("verify.sharedWithYou", ["owner": shown(owner)]))
        } actions: {
            Button(tr("verify.button")) { verifying = true }
                .buttonStyle(.borderedProminent)
        }
        .sheet(isPresented: $verifying) {
            FingerprintSheet(owner: owner, fingerprint: fingerprint) {
                model.engine.confirmOwner(vault: vault)
            }
        }
    }
}

struct OwnFingerprintSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if let fingerprint = model.shownFingerprint {
            VStack(alignment: .leading, spacing: 16) {
                Text(tr("verify.ownTitle")).font(.title2.weight(.bold))
                Text(tr("verify.ownDetail"))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(formatFingerprint(fingerprint))
                    .font(.title3.monospaced().weight(.medium))
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button(tr("verify.copyFingerprint")) {
                        if let current = model.shownFingerprint { model.copied(current) }
                    }
                    Spacer()
                    Button(tr("done")) { dismiss() }
                        .keyboardShortcut(.defaultAction)
                }
            }
            .padding(24)
            .frame(width: 460)
        }
    }
}

struct FingerprintSheet: View {
    @Environment(\.dismiss) private var dismiss
    let owner: String
    let fingerprint: String
    let confirm: () -> Void
    @State private var matches = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(tr("verify.title", ["owner": shown(owner)])).font(.title2.weight(.bold))
            Text(tr("verify.compare", ["owner": shown(owner)]))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Text(formatFingerprint(fingerprint))
                .font(.title3.monospaced().weight(.medium))
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            Toggle(tr("verify.matches", ["owner": shown(owner)]), isOn: $matches)
                .toggleStyle(.checkbox)
            HStack {
                Spacer()
                Button(tr("cancel")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("verify.trust")) {
                    confirm()
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(!matches)
            }
        }
        .padding(24)
        .frame(width: 460)
    }
}

struct KeyChangedPane: View {
    let owner: String
    let pinned: String
    let current: String

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label(tr("keyChanged.title", ["owner": shown(owner)]), systemImage: "exclamationmark.shield")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.red)
            Text(tr("keyChanged.message", ["owner": shown(owner)]))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            LabeledContent(tr("keyChanged.verifiedBefore")) {
                Text(formatFingerprint(pinned)).font(.body.monospaced()).textSelection(.enabled)
            }
            LabeledContent(tr("keyChanged.now")) {
                Text(formatFingerprint(current)).font(.body.monospaced()).textSelection(.enabled)
            }
        }
        .padding(24)
        .frame(maxWidth: 520, maxHeight: .infinity, alignment: .top)
    }
}
