import Observation
import SwiftUI

/// What a composer holds and does, for the iPhone's sheet and the Mac's window alike: a new mail,
/// an answer or a forward. It goes out from one address of one workspace; an answer starts from
/// the address the mail was sent to. What is written is saved as a draft while writing, and once
/// more when the composer closes.
@Observable
@MainActor
final class ComposerState {
    let draft: ComposeDraft
    @ObservationIgnored private weak var model: AppModel?
    @ObservationIgnored private let session = UUID().uuidString
    @ObservationIgnored private var saving: Task<Void, Never>?
    /// What the composer started with; a change from it is worth a draft.
    @ObservationIgnored private var initial: String?

    var sendError: String?
    var sender: SenderView? {
        didSet { if oldValue != sender { swapSignature(from: oldValue, to: sender) } }
    }
    var to = ""
    var cc = ""
    var bcc = ""
    var subject = ""
    var text = ""
    var files: [NewFile] = []
    var forwardAttachments = true
    var showCopies = false
    /// Something was written that closing must not lose.
    var touched = false
    /// Sent, saved or thrown away: nothing is left to keep.
    private(set) var finished = false

    init(draft: ComposeDraft, model: AppModel) {
        self.draft = draft
        self.model = model
        sendError = draft.sendError
        #if os(iOS)
        sender = draft.sender
        #else
        sender = draft.sender ?? model.senders.first
        #endif
        to = draft.to.joined(separator: ", ")
        cc = draft.cc.joined(separator: ", ")
        bcc = draft.bcc.joined(separator: ", ")
        showCopies = !draft.cc.isEmpty || !draft.bcc.isEmpty
        subject = draft.subject
        text = draft.body
        #if !os(iOS)
        // A folder the person can only read names no sender: the first one's signature goes along.
        if draft.sender == nil, draft.draft == nil, text.isEmpty { text = model.signatureBlock(sender?.workspace) }
        #endif
        files = draft.attachments
        forwardAttachments = draft.forwardAttachments
        initial = fingerprint
        // A draft opened again or a mail taken back holds writing: closing asks what becomes of it.
        touched = !text.isEmpty && text != model.signatureBlock(sender?.workspace)
    }

    var title: String {
        switch draft.mode {
        case .new: L("New mail")
        case .reply, .replyAll: L("Reply")
        case .forward: L("Forward")
        }
    }

    var canSend: Bool {
        let addresses = recipients(to) + recipients(cc) + recipients(bcc)
        return sender != nil && !addresses.isEmpty && addresses.allSatisfy { model?.engine.validRecipient(value: $0) == true }
    }

    func invalid(_ value: String) -> String? {
        recipients(value).first { model?.engine.validRecipient(value: $0) == false }
    }

    /// The mail answered or forwarded, when it is the one open in the reader.
    var quoted: (header: String, text: String)? {
        guard draft.mode != .new, let message = model?.message, message.reference == draft.reply, !message.text.isEmpty else { return nil }
        let from = message.from.map(\.label).joined(separator: ", ")
        let when = Date(seconds: message.date).formatted(date: .abbreviated, time: .shortened)
        let header = draft.mode == .forward ? L("Forwarded message") : L("On %1$@, %2$@ wrote:", when, from)
        return (header, message.text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Everything a draft keeps, to tell whether it changed.
    var fingerprint: String {
        [sender?.address ?? "", to, cc, bcc, subject, text, files.map(\.path).joined(separator: "|")].joined(separator: "\u{1}")
    }

    /// Called when the fingerprint changed: the draft is saved a moment after writing stops.
    func changed() {
        sendError = nil
        guard let initial, fingerprint != initial, !finished else { return }
        touched = true
        saving?.cancel()
        saving = Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let mail = outgoing() else { return }
            model?.engine.saveDraft(session: session, mail: mail, closing: false)
        }
    }

    /// The signature follows the sender to another workspace, unless the person changed it.
    private func swapSignature(from old: SenderView?, to new: SenderView?) {
        guard let model, old?.workspace != new?.workspace else { return }
        let before = model.signatureBlock(old?.workspace)
        let after = model.signatureBlock(new?.workspace)
        if !before.isEmpty, text.hasSuffix(before) {
            text = String(text.dropLast(before.count)) + after
        } else if before.isEmpty, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            text = after
        }
    }

    func close(keeping: Bool) {
        guard !finished else { return }
        saving?.cancel()
        finished = true
        if keeping, let mail = outgoing() {
            model?.engine.saveDraft(session: session, mail: mail, closing: true)
        } else if !keeping {
            model?.engine.discardDraft(session: session, draft: draft.draft)
        }
    }

    func send() {
        guard canSend, !finished, let mail = outgoing() else { return }
        saving?.cancel()
        finished = true
        model?.send(session: session, mail: mail)
    }

    func recipients(_ value: String) -> [String] {
        value.split(whereSeparator: { $0 == "," || $0 == ";" }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// Asks for addresses that start like the last one typed into a field.
    func suggest(_ value: String) {
        guard let sender else { return }
        let last = value.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "," || $0 == ";" }).last.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        model?.suggestions = []
        model?.engine.suggest(workspace: sender.workspace, query: last)
    }

    /// The field with its last address replaced by the suggestion picked.
    func picking(_ suggestion: SuggestionView, in value: String) -> String {
        var parts = value.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "," || $0 == ";" }).map { $0.trimmingCharacters(in: .whitespaces) }
        if !parts.isEmpty { parts.removeLast() }
        parts.append(suggestion.address)
        return parts.filter { !$0.isEmpty }.joined(separator: ", ") + ", "
    }

    func attach(_ urls: [URL]) {
        guard let model else { return }
        files += urls.compactMap { Host.adopt($0, demo: model.demo) }
    }

    func attach(data: Data, type: String?) {
        guard let model else { return }
        let name = "\(L("Photo"))-\(files.count + 1).\(type ?? "jpg")"
        if let file = Host.adopt(data: data, name: name, demo: model.demo) { files.append(file) }
    }

    private func outgoing() -> OutgoingMail? {
        guard let sender else { return nil }
        return OutgoingMail(
            workspace: sender.workspace,
            account: sender.account,
            from: sender.address,
            to: recipients(to),
            cc: recipients(cc),
            bcc: recipients(bcc),
            subject: subject,
            body: text,
            mode: draft.mode,
            reply: draft.reply,
            attachments: files,
            forwardAttachments: draft.mode == .forward && draft.hasOriginalAttachments && forwardAttachments,
            draft: draft.draft
        )
    }
}
