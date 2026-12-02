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
        if let text = window?.firstResponder as? NSTextView, text.isEditable || text.selectedRange().length > 0 {
            NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: nil)
            return
        }
        copyShortcutField(.username, in: window)
    }

    func copyShortcutField(_ field: Field, in window: NSWindow?) {
        guard let (host, item) = keyItem(in: window) else { return }
        copyField(field, of: item, in: host)
    }

    var mainWindow: NSWindow? {
        NSApp.windows.first { $0.identifier?.rawValue.hasPrefix("main") == true }
    }

    private func bulkDeleteRows(in window: NSWindow?) -> [ItemRow] {
        guard let window, window == mainWindow, window.attachedSheet == nil,
              screen.state == .unlocked, screen.editor == nil, watch == nil, trash == nil
        else { return [] }
        let rows = pickedRows
        return rows.count > 1 ? rows : []
    }

    func canDeleteShortcut(in window: NSWindow?) -> Bool {
        if let text = window?.firstResponder as? NSTextView, text.isEditable { return true }
        return !bulkDeleteRows(in: window).isEmpty || keyItem(in: window)?.1.editable == true
    }

    func deleteShortcut(in window: NSWindow?) {
        if let editor = window?.firstResponder as? NSTextView, editor.isEditable {
            editor.deleteToBeginningOfLine(nil)
            return
        }
        let rows = bulkDeleteRows(in: window)
        if !rows.isEmpty {
            pendingBulk = PendingBulk(rows: rows, action: .delete)
            return
        }
        guard let (host, item) = keyItem(in: window), item.editable else { return }
        switch host {
        case .main:
            deletingItem = true
        case .window(let workspace):
            deletingWindowItem = ItemWindowKey(workspace: workspace, vault: item.vault, item: item.id)
        }
    }

    func duplicateShortcut(in window: NSWindow?) {
        guard let (host, item) = keyItem(in: window), item.editable else { return }
        switch host {
        case .main: engine.duplicateItem(vault: item.vault, item: item.id)
        case .window(let workspace): engine.duplicateItemInWorkspace(workspace: workspace, vault: item.vault, item: item.id)
        }
    }

    func focusSearch() {
        showMain()
        guard let window = mainWindow, screen.state == .unlocked else { return }
        if let item = window.toolbar?.items.lazy.compactMap({ $0 as? NSSearchToolbarItem }).first {
            item.beginSearchInteraction()
        } else if let field = window.contentView?.superview.flatMap({ Self.searchField(in: $0) }) {
            window.makeFirstResponder(field)
        }
    }

    private static func searchField(in view: NSView) -> NSSearchField? {
        if let field = view as? NSSearchField { return field }
        return view.subviews.lazy.compactMap { searchField(in: $0) }.first
    }

    func toggleSecrets() {
        guard let (host, item) = keyItem(in: NSApp.keyWindow) else { return }
        let show = !item.anySecretShown
        for field in item.secretFields {
            reveal(field, show, of: item, in: host)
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

    private var global: [(String, String)] {
        var rows: [(String, String)] = []
        if let shortcut = model.hotKeys[.quickAccess] { rows.append((shortcut.display, tr("shortcuts.quickAccess"))) }
        if let shortcut = model.hotKeys[.showVault] { rows.append((shortcut.display, tr("shortcuts.showVault"))) }
        if let shortcut = model.hotKeys[.lock] { rows.append((shortcut.display, tr("shortcuts.lockAnywhere"))) }
        if model.hotKeys[.lock] != HotKey.lock.standard { rows.append(("⇧⌘L", tr("lock"))) }
        return rows
    }

    private var holdOption: [(String, String)] {
        Preferences.holdsOptionToReveal ? [("⌥", tr("shortcuts.holdOption"))] : []
    }

    private var groups: [(String, [(String, String)])] {
        [
            (tr("vault"), global + [
                ("⌘,", tr("shortcuts.settings")),
                ("⌘/", tr("shortcuts.keyboard")),
                ("⌥⌘G", tr("shortcuts.generator")),
            ]),
            (tr("shortcuts.navigation"), [
                ("⌘1", tr("shortcuts.allItems")),
                ("⌘2 – ⌘9", tr("shortcuts.vaults")),
            ]),
            (tr("shortcuts.items"), [
                ("⌘F", tr("shortcuts.search")),
                ("⌘N", tr("shortcuts.newLogin")),
                ("⇧⌘N", tr("shortcuts.newVault")),
                ("⌘E", tr("shortcuts.edit")),
                ("⌘S", tr("shortcuts.save")),
                ("esc", tr("shortcuts.cancelEdit")),
                ("⌘D", tr("shortcuts.duplicate")),
                ("⌫", tr("shortcuts.archive")),
                ("⌘C", tr("shortcuts.copyUsername")),
                ("⇧⌘C", tr("shortcuts.copyPassword")),
                ("⌥⌘C", tr("shortcuts.copyCode")),
                ("⌘R", tr("shortcuts.reveal")),
                ("⌘O", tr("shortcuts.openWindow")),
                ("⌘⌫", tr("shortcuts.delete")),
            ] + holdOption),
            (tr("shortcuts.quickAccessGroup"), [
                ("↑ ↓", tr("shortcuts.choose")),
                (tr("shortcuts.tabOrRight"), tr("shortcuts.showFields")),
                ("↩", tr("shortcuts.copyField")),
                ("⌘C", tr("shortcuts.copyUsername")),
                ("⇧⌘C", tr("shortcuts.copyPassword")),
                ("⌥⌘C", tr("shortcuts.copyCode")),
                ("⌘O", tr("shortcuts.openWindow")),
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
