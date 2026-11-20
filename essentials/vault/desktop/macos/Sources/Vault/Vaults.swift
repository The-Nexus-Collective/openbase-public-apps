import SwiftUI

struct VaultsPane: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""

    var body: some View {
        let selection = Binding<String?>(
            get: { model.screen.selected },
            set: { id in if let id, id != model.screen.selected { model.engine.selectVault(id: id) } }
        )
        NavigationSplitView {
            List(selection: selection) {
                Section("Vaults") {
                    ForEach(model.screen.vaults, id: \.id) { row in
                        VaultLabel(row: row).tag(row.id)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 200, ideal: 230, max: 320)
        } content: {
            VaultContent(searching: !query.trimmingCharacters(in: .whitespaces).isEmpty)
                .navigationSplitViewColumnWidth(min: 260, ideal: 320, max: 460)
        } detail: {
            if let item = model.screen.item {
                ItemDetail(item: item)
            } else {
                ContentUnavailableView("No item selected", systemImage: "key")
            }
        }
        .searchable(text: $query, placement: .toolbar, prompt: "Search all vaults")
        .onChange(of: query) { _, text in model.engine.search(query: text) }
        .onAppear { query = model.screen.query }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.screen.syncing { ProgressView().controlSize(.small) }
                Button { model.engine.lock() } label: { Label("Lock", systemImage: "lock") }
                    .help("Lock (⌘L)")
            }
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
        Label(row.name, systemImage: symbol)
            .foregroundStyle(row.status == .open ? .primary : .secondary)
            .lineLimit(1)
    }
}

struct VaultContent: View {
    @Environment(AppModel.self) private var model
    let searching: Bool

    private var selected: VaultRow? {
        model.screen.vaults.first { $0.id == model.screen.selected }
    }

    var body: some View {
        if !searching, let selected {
            switch selected.status {
            case .open:
                ItemList(searching: false)
            case .needsVerification(let owner, let fingerprint):
                VerifyPane(vault: selected.id, owner: owner, fingerprint: fingerprint)
            case .keyChanged(let owner, let pinned, let current):
                KeyChangedPane(owner: owner, pinned: pinned, current: current)
            case .failed(let message):
                ContentUnavailableView("This vault could not be opened", systemImage: "exclamationmark.triangle", description: Text(message))
            }
        } else {
            ItemList(searching: searching)
        }
    }
}

struct ItemList: View {
    @Environment(AppModel.self) private var model
    let searching: Bool

    var body: some View {
        let selection = Binding<ItemRow?>(
            get: { model.screen.items.first { $0.vault == model.screen.item?.vault && $0.id == model.screen.item?.id } },
            set: { row in if let row { model.engine.openItem(vault: row.vault, item: row.id) } }
        )
        if model.screen.items.isEmpty {
            if searching {
                ContentUnavailableView.search(text: model.screen.query)
            } else {
                ContentUnavailableView("No items", systemImage: "key", description: Text("Items you add in Vault show here."))
            }
        } else {
            List(model.screen.items, id: \.self, selection: selection) { row in
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title).lineLimit(1)
                    if !row.detail.isEmpty {
                        Text(row.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .padding(.vertical, 2)
            }
        }
    }
}

struct ItemDetail: View {
    @Environment(AppModel.self) private var model
    let item: ItemView

    var body: some View {
        Form {
            Section {
                if let username = item.username {
                    LabeledContent("Username") {
                        HStack {
                            Text(username).textSelection(.enabled).lineLimit(1)
                            Spacer()
                            Button("Copy") { model.engine.copy(vault: item.vault, item: item.id, field: .username) }
                        }
                    }
                }
                if item.hasPassword {
                    LabeledContent("Password") {
                        HStack {
                            Text(item.password ?? "••••••••••••")
                                .font(.body.monospaced())
                                .textSelection(.enabled)
                                .lineLimit(1)
                            Spacer()
                            Button(item.password == nil ? "Show" : "Hide") { model.engine.reveal(shown: item.password == nil) }
                            Button("Copy") { model.engine.copy(vault: item.vault, item: item.id, field: .password) }
                        }
                    }
                }
                if item.username == nil && !item.hasPassword {
                    Text("Open this item in Vault in the browser to see the rest.").foregroundStyle(.secondary)
                }
            } header: {
                Text(item.title).font(.title2.weight(.semibold)).textCase(nil)
            }
        }
        .formStyle(.grouped)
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
            Label("Verify \(owner)'s key", systemImage: "checkmark.shield")
        } description: {
            Text("\(owner) shared this vault with you. Check their fingerprint once before Vault opens it on this Mac.")
        } actions: {
            Button("Verify …") { verifying = true }
                .buttonStyle(.borderedProminent)
        }
        .sheet(isPresented: $verifying) {
            FingerprintSheet(owner: owner, fingerprint: fingerprint) {
                model.engine.confirmOwner(vault: vault)
            }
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
            Text("Verify \(owner)'s key").font(.title2.weight(.bold))
            Text("Compare this fingerprint with \(owner) on a call or in person. It must match exactly.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Text(formatFingerprint(fingerprint))
                .font(.title3.monospaced().weight(.medium))
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            Toggle("I compared it with \(owner) and it matches", isOn: $matches)
                .toggleStyle(.checkbox)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("Trust") {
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
            Label("\(owner)'s Vault key changed unexpectedly", systemImage: "exclamationmark.shield")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.red)
            Text("Vault keeps this vault closed on this Mac, because it was shared with a key other than the one you verified. Ask \(owner) on a call or in person what happened.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            LabeledContent("Verified before") {
                Text(formatFingerprint(pinned)).font(.body.monospaced()).textSelection(.enabled)
            }
            LabeledContent("Now") {
                Text(formatFingerprint(current)).font(.body.monospaced()).textSelection(.enabled)
            }
        }
        .padding(24)
        .frame(maxWidth: 520, maxHeight: .infinity, alignment: .top)
    }
}
