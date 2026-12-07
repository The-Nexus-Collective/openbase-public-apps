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

    /// What the commands act on: every mail of the picked conversations, or the open mail.
    func targets(_ model: AppModel) -> [MessageRef] {
        let members = rows(model).flatMap(\.members)
        if !members.isEmpty { return members }
        return model.message.map { [$0.reference] } ?? []
    }

    func flagged(_ model: AppModel) -> Bool {
        let rows = rows(model)
        return rows.isEmpty ? model.message?.flagged == true : rows.allSatisfy(\.flagged)
    }

    func junk(_ model: AppModel) -> Bool {
        model.list.role == .junk || (rows(model).isEmpty && model.message?.role == .junk)
    }

    func act(_ action: MailAction, _ model: AppModel) {
        let references = targets(model)
        guard !references.isEmpty else { return }
        switch action {
        case .reply, .replyAll, .forward: model.act(action)
        case .archive: model.engine.archive(references: references)
        case .trash: model.engine.trash(references: references)
        case .unread: model.engine.setSeen(references: references, seen: false)
        case .flag: model.engine.setFlagged(references: references, flagged: !flagged(model))
        case .spam: junk(model) ? model.engine.moveToInbox(references: references) : model.engine.reportSpam(references: references)
        }
    }

    /// The folders the picked mail can move to: those of its one mail account.
    func folders(_ model: AppModel) -> [FolderView] {
        let references = targets(model)
        let accounts = Set(references.map { "\($0.workspace)/\($0.mailbox.split(separator: ":").first ?? "")" })
        guard accounts.count == 1, let first = references.first else { return [] }
        return model.folders(of: first)
    }

    /// Keeps a composer's state for the window that opens with its key.
    func adopt(_ draft: ComposeDraft, _ model: AppModel) -> String {
        let key = UUID().uuidString
        composers[key] = ComposerState(draft: draft, model: model)
        return key
    }
}
