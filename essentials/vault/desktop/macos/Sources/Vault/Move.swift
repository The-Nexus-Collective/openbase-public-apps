import SwiftUI
import VaultText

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
        return rotating ? tr("move.pausedForRotation") : tr("move.viewOnly")
    }

    var blockedReason: String? {
        if editable { return nil }
        return rotating ? tr("move.rotatingReason") : tr("move.viewOnlyReason")
    }
}

struct ItemCopyMenu: View {
    let model: AppModel
    let vault: String
    let item: String
    let title: String
    var includesDuplicate = true

    private var source: VaultRow? { model.screen.vaults.first { $0.id == vault } }
    private var targets: [VaultRow] { model.screen.vaults.filter { $0.id != vault && $0.status == .open } }

    var body: some View {
        let blocked = source?.blocked
        Divider()
        if includesDuplicate {
            Button(blocked.map { tr("move.duplicateBlocked", ["reason": $0]) } ?? tr("move.duplicate")) {
                Log.info("item duplicate")
                model.engine.duplicateItem(vault: vault, item: item)
            }
            .disabled(blocked != nil)
        }
        Menu(tr("move.moveTo")) {
            if let reason = source?.blockedReason {
                Text(reason)
            } else {
                destinations { target in
                    model.moving = PendingMove(vault: vault, item: item, title: title, from: source?.name ?? "", to: target)
                }
            }
        }
        Menu(tr("move.copyTo")) {
            destinations { target in
                Log.info("item copy")
                model.engine.copyItem(vault: vault, item: item, to: target.id)
            }
        }
    }

    @ViewBuilder
    private func destinations(_ pick: @escaping (VaultRow) -> Void) -> some View {
        if targets.isEmpty {
            Text(tr("move.noOtherVaults"))
        }
        ForEach(targets, id: \.id) { target in
            Button(target.blocked.map { tr("move.vaultBlocked", ["vault": shown(target.name), "reason": $0]) } ?? shown(target.name)) { pick(target) }
                .disabled(target.blocked != nil)
        }
    }
}

extension View {
    func moveConfirmation(_ model: AppModel) -> some View {
        confirmationDialog(
            model.moving.map { tr("move.confirmTitle", ["title": shown($0.title), "vault": shown($0.to.name)]) } ?? "",
            isPresented: Binding(get: { model.moving != nil }, set: { if !$0 { model.moving = nil } }),
            titleVisibility: .visible,
            presenting: model.moving
        ) { move in
            Button(tr("move.move")) {
                Log.info("item move")
                model.engine.moveItem(vault: move.vault, item: move.item, to: move.to.id)
            }
        } message: { move in
            Text(tr("move.confirmMessage", ["to": shown(move.to.name), "from": shown(move.from)]))
        }
    }
}
