import AppKit
import SwiftUI
import VaultText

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
            (tr("vault"), [
                (model.shortcut.display, tr("shortcuts.quickAccess")),
                ("⇧⌘L", tr("lock")),
                ("⌘,", tr("shortcuts.settings")),
                ("⌘/", tr("shortcuts.keyboard")),
                ("⌥⌘G", tr("shortcuts.generator")),
            ]),
            (tr("shortcuts.navigation"), [
                ("⌘1", tr("shortcuts.allItems")),
                ("⌘2 – ⌘9", tr("shortcuts.vaults")),
            ]),
            (tr("shortcuts.items"), [
                ("⌘N", tr("shortcuts.newLogin")),
                ("⇧⌘N", tr("shortcuts.newVault")),
                ("⌘E", tr("shortcuts.edit")),
                ("⌘S", tr("shortcuts.save")),
                ("esc", tr("shortcuts.cancelEdit")),
                ("⌘D", tr("shortcuts.duplicate")),
                ("⌘C", tr("shortcuts.copyUsername")),
                ("⇧⌘C", tr("shortcuts.copyPassword")),
                ("⌥⌘C", tr("shortcuts.copyCode")),
                ("⌘R", tr("shortcuts.reveal")),
            ]),
            (tr("shortcuts.quickAccessGroup"), [
                ("↑ ↓", tr("shortcuts.choose")),
                (tr("shortcuts.tabOrRight"), tr("shortcuts.showFields")),
                ("↩", tr("shortcuts.copyField")),
                ("⌘C", tr("shortcuts.copyUsername")),
                ("⇧⌘C", tr("shortcuts.copyPassword")),
                ("⌥⌘C", tr("shortcuts.copyCode")),
                ("⌘O", tr("shortcuts.openItem")),
                ("esc", tr("shortcuts.back")),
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
                Button(tr("done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 440, height: 560)
    }
}
