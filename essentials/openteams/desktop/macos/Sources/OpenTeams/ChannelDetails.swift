import SwiftUI

struct ChannelDetails: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The channel as it was when the sheet opened: what is saved is what the person changed since,
    /// in that channel, whatever a colleague changed or whichever conversation opened meanwhile.
    @State private var conv: ConversationView
    @State private var name: String
    @State private var topic: String
    @State private var purpose: String
    @State private var isPublic: Bool
    @State private var confirming = false
    @State private var publishing = false

    init(conv: ConversationView) {
        _conv = State(initialValue: conv)
        _name = State(initialValue: conv.title)
        _topic = State(initialValue: conv.topic)
        _purpose = State(initialValue: conv.purpose)
        _isPublic = State(initialValue: conv.kind == .channel)
    }

    private var admin: Bool { conv.canManageMembers }
    private var normalized: String { channelName(raw: name) }
    private var changed: Bool {
        topic != conv.topic || (admin && (normalized != conv.title || purpose != conv.purpose || isPublic != (conv.kind == .channel)))
    }

    var body: some View {
        Form {
            Section("#\(conv.title)") {
                TextField(L("Name"), text: $name).disabled(!admin)
                if name != normalized { Text("#\(normalized)").foregroundStyle(.secondary) }
                TextField(L("Topic (optional)"), text: $topic, axis: .vertical).lineLimit(1...3)
                TextField(L("Purpose"), text: $purpose, axis: .vertical).lineLimit(2...5).disabled(!admin)
                Toggle(L("Public – anyone in the workspace can join"), isOn: $isPublic)
                    .disabled(!admin || conv.mandatory)
            }
            .disabled(conv.archived || !conv.member)
            if admin && !conv.mandatory {
                Section {
                    Button(conv.archived ? L("Restore channel") : L("Archive channel…")) {
                        if conv.archived { archive(false) } else { confirming = true }
                    }
                    .disabled(changed)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 470, height: 370)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(L("Save")) {
                    if isPublic && conv.kind == .private { publishing = true } else { save() }
                }
                .disabled(!changed || normalized.isEmpty || normalized.count > 80 || topic.count > 250 || purpose.count > 1000)
            }
        }
        .alert(L("Archive #%@?", conv.title), isPresented: $confirming) {
            Button(L("Cancel"), role: .cancel) {}
            Button(L("Archive"), role: .destructive) { archive(true) }
        } message: { Text(L("People can still read and search messages, but can no longer post.")) }
        .alert(L("Make #%@ public?", conv.title), isPresented: $publishing) {
            Button(L("Cancel"), role: .cancel) {}
            Button(L("Make public")) { save() }
        } message: { Text(L("Anyone in this workspace will be able to read the channel history.")) }
    }

    private func archive(_ archived: Bool) {
        model.engine.archiveChannel(channel: conv.channel, archived: archived)
        dismiss()
    }

    private func save() {
        model.engine.updateChannel(
            channel: conv.channel, name: admin && normalized != conv.title ? normalized : nil,
            topic: topic != conv.topic ? topic : nil, purpose: admin && purpose != conv.purpose ? purpose : nil,
            public: admin && isPublic != (conv.kind == .channel) ? isPublic : nil
        )
        dismiss()
    }
}
