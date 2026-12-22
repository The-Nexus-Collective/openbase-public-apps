import Observation
import SwiftUI

/// What only the Mac window keeps: the conversations picked in the list, the search, and the
/// composers open in their own windows.
@Observable
@MainActor
final class Desk {
    /// The list's selection, by row id; one row opens its mail in the reader.
    var picked: Set<String> = []
    var query = ""
    var searching = false
    /// The place the list showed before a search, to go back to when the search is cleared.
    var beforeSearch: Place = .allInboxes
    /// Every composer window's state, by the window's key.
    var composers: [String: ComposerState] = [:]

    /// The picked rows, in the list's order.
    func rows(_ model: AppModel) -> [MailRow] {
        model.list.items.filter { picked.contains($0.id) }
    }

    /// The reader owns single-message commands, including a thread member from another folder.
    /// Only explicit multi-selection or a list-row action targets entire conversations.
    func targets(_ model: AppModel) -> [MessageRef] {
        if picked.count > 1 { return rows(model).flatMap(\.members) }
        if let reference = model.selected {
            return model.message?.reference == reference ? [reference] : []
        }
        return rows(model).filter(\.draft).map(\.reference)
    }

    func flagged(_ model: AppModel) -> Bool {
        if picked.count <= 1, let message = model.message { return message.flagged }
        return rows(model).allSatisfy(\.flagged) && !picked.isEmpty
    }

    func role(_ model: AppModel) -> FolderRole? {
        if picked.count <= 1, let message = model.message { return message.role }
        return model.list.role
    }

    func canFile(_ model: AppModel) -> Bool {
        !targets(model).isEmpty && !rows(model).contains(where: \.draft)
    }

    func trashTitle(_ model: AppModel, _ references: [MessageRef]) -> String {
        !references.isEmpty && model.engine.needsConfirmation(references: references) ? L("Delete forever") : L("Trash")
    }

    func act(_ action: MailAction, _ model: AppModel) {
        let references = targets(model)
        guard !references.isEmpty else { return }
        switch action {
        case .reply, .replyAll, .forward: model.act(action)
        case .archive, .trash, .spam:
            file(action, references, role: role(model), model)
        case .unread: model.engine.setSeen(references: references, seen: false)
        case .flag: model.engine.setFlagged(references: references, flagged: !flagged(model))
        }
    }

    func file(_ action: MailAction, _ refs: [MessageRef], role: FolderRole?, _ model: AppModel) {
        if action == .trash, model.engine.needsConfirmation(references: refs) {
            model.pendingDeletion = refs
            return
        }
        switch action {
        case .archive: model.engine.archive(references: refs)
        case .trash: model.engine.moveToTrash(references: refs)
        case .spam:
            if role == .junk { model.engine.moveToInbox(references: refs) }
            else { model.engine.reportSpam(references: refs) }
        default: return
        }
        advance(after: refs, model)
    }

    func move(_ references: [MessageRef], to folder: FolderView, _ model: AppModel) {
        model.engine.moveTo(references: references, folder: folder.id)
        advance(after: references.filter { $0.mailbox != folder.id }, model)
    }

    /// Keep a surviving member of the same conversation, then prefer the next older row.
    func advance(after refs: [MessageRef], _ model: AppModel) {
        guard picked.count == 1, let current = model.selected, refs.contains(current),
              let index = model.list.items.firstIndex(where: { picked.contains($0.id) }) else { return }
        let items = model.list.items
        let next = Self.neighbor(in: items, index: index, removing: refs)
        pendingAdvance = (model.list.place, current, next)
    }

    private var pendingAdvance: (place: Place, removed: MessageRef, next: MessageRef?)?

    func didClose(_ old: MessageRef?, _ model: AppModel) {
        guard let pending = pendingAdvance else { return }
        pendingAdvance = nil
        guard pending.removed == old, model.selected == nil, model.list.place == pending.place,
              model.place == pending.place, picked.count <= 1 else { return }
        guard let next = pending.next, let row = model.list.items.first(where: { $0.members.contains(next) }) else {
            picked = []
            return
        }
        picked = [row.id]
        model.selected = next
    }

    nonisolated static func neighbor(in rows: [MailRow], index: Int, removing refs: [MessageRef]) -> MessageRef? {
        let candidates = Array(rows[index...]) + rows[..<index].reversed()
        return candidates.lazy.filter { !$0.draft }.flatMap(\.members).first { !refs.contains($0) }
    }

    func folders(_ model: AppModel, for selection: [MessageRef]? = nil) -> [FolderView] {
        let references = selection ?? targets(model)
        guard let first = references.first else { return [] }
        let folders = model.folders(of: first)
        return folders.filter { folder in
            references.dropFirst().allSatisfy { reference in
                reference.workspace == first.workspace && model.folders(of: reference).contains { $0.id == folder.id }
            }
        }
    }

    /// Keeps a composer's state for the window that opens with its key.
    func adopt(_ draft: ComposeDraft, _ model: AppModel) -> String {
        let key = UUID().uuidString
        composers[key] = ComposerState(draft: draft, model: model)
        return key
    }
}
