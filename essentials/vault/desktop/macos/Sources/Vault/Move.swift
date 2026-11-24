import SwiftUI

struct PendingMove: Equatable {
    let vault: String
    let item: String
    let title: String
    let from: String
    let to: VaultRow
}

extension VaultRow {
    var blocked: String? {
        if editable { return nil }
        return rotating ? "paused for key rotation" : "view only"
    }

    var blockedReason: String? {
        if editable { return nil }
        return rotating ? "Changes are paused until the owner finishes this vault's key rotation." : "You can view this vault but not change it."
    }
}

struct ItemCopyMenu: View {
    let model: AppModel
    let vault: String
    let item: String
    let title: String
    var shortcut = false

    private var source: VaultRow? { model.screen.vaults.first { $0.id == vault } }
    private var targets: [VaultRow] { model.screen.vaults.filter { $0.id != vault && $0.status == .open } }

    var body: some View {
        let blocked = source?.blocked
        Divider()
        Button(blocked.map { "Duplicate (\($0))" } ?? "Duplicate") {
            Log.info("item duplicate")
            model.engine.duplicateItem(vault: vault, item: item)
        }
        .keyboardShortcut(shortcut ? KeyboardShortcut("d") : nil)
        .disabled(blocked != nil)
        Menu("Move to") {
            if let reason = source?.blockedReason {
                Text(reason)
            } else {
                destinations { target in
                    model.moving = PendingMove(vault: vault, item: item, title: title, from: source?.name ?? "", to: target)
                }
            }
        }
        Menu("Copy to") {
            destinations { target in
                Log.info("item copy")
                model.engine.copyItem(vault: vault, item: item, to: target.id)
            }
        }
    }

    @ViewBuilder
    private func destinations(_ pick: @escaping (VaultRow) -> Void) -> some View {
        if targets.isEmpty {
            Text("No other vaults")
        }
        ForEach(targets, id: \.id) { target in
            Button(target.blocked.map { "\(target.name) (\($0))" } ?? target.name) { pick(target) }
                .disabled(target.blocked != nil)
        }
    }
}

extension View {
    func moveConfirmation(_ model: AppModel) -> some View {
        confirmationDialog(
            model.moving.map { "Move “\($0.title)” to \($0.to.name)?" } ?? "",
            isPresented: Binding(get: { model.moving != nil }, set: { if !$0 { model.moving = nil } }),
            titleVisibility: .visible,
            presenting: model.moving
        ) { move in
            Button("Move") {
                Log.info("item move")
                model.engine.moveItem(vault: move.vault, item: move.item, to: move.to.id)
            }
        } message: { move in
            Text("Vault encrypts the item again with the key of \(move.to.name) and deletes it from \(move.from). Its item history doesn't move with it: the earlier versions stay with the deleted item in Recently Deleted.")
        }
    }
}
