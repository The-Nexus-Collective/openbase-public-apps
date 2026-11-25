import AppKit
import SwiftUI

extension ItemView {
    var secretFields: [Field] {
        let concealed = sections.flatMap { section in
            section.fields.filter { $0.concealed && $0.kind != "otp" }.map { Field.concealed(section: section.index, field: $0.index) }
        }
        return (hasPassword ? [.password] : []) + concealed
    }

    var hasSecrets: Bool { !secretFields.isEmpty }

    var anySecretShown: Bool {
        password != nil || sections.contains { $0.fields.contains { $0.concealed && $0.kind != "otp" && $0.value != nil } }
    }
}

extension AppModel {
    func copyShortcut(in window: NSWindow?) {
        let selecting = (window?.firstResponder as? NSTextView).map { $0.selectedRange().length > 0 } ?? false
        guard let window, window.identifier?.rawValue.hasPrefix("main") == true, window.attachedSheet == nil, !selecting,
              screen.state == .unlocked, screen.item?.username != nil
        else {
            NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: nil)
            return
        }
        copy(.username)
    }

    func toggleSecrets() {
        guard screen.state == .unlocked, let item = screen.item else { return }
        let show = !item.anySecretShown
        for field in item.secretFields {
            engine.reveal(field: field, shown: show)
        }
    }

    func showShortcuts() {
        showMain()
        shortcutsShown = true
    }
}

struct ShortcutsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    private var groups: [(String, [(String, String)])] {
        [
            ("Vault", [
                (model.shortcut.display, "Show or hide Quick Access, from any app"),
                ("⇧⌘L", "Lock"),
                ("⌘,", "Settings"),
                ("⌘/", "Keyboard shortcuts"),
                ("⌥⌘G", "Password generator"),
            ]),
            ("Navigation", [
                ("⌘1", "All items"),
                ("⌘2 – ⌘9", "Vaults, in sidebar order"),
            ]),
            ("Items", [
                ("⌘N", "New login"),
                ("⇧⌘N", "New vault"),
                ("⌘E", "Edit the item"),
                ("⌘S", "Save changes"),
                ("esc", "Cancel an edit"),
                ("⌘D", "Duplicate the item"),
                ("⌘C", "Copy the username"),
                ("⇧⌘C", "Copy the password"),
                ("⌥⌘C", "Copy the one-time code"),
                ("⌘R", "Reveal or conceal secure fields"),
            ]),
            ("Quick Access", [
                ("↑ ↓", "Choose an item or a field"),
                ("⇥ or ⌘→", "Show the item's fields"),
                ("↩", "Copy the chosen field"),
                ("⌘C", "Copy the username"),
                ("⇧⌘C", "Copy the password"),
                ("⌥⌘C", "Copy the one-time code"),
                ("⌘O", "Open the item in Vault"),
                ("esc", "Go back or close"),
            ]),
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Form {
                ForEach(groups, id: \.0) { title, rows in
                    Section(title) {
                        ForEach(rows, id: \.1) { keys, action in
                            LabeledContent(action) {
                                Text(keys).font(.body.monospaced()).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 440, height: 560)
    }
}
