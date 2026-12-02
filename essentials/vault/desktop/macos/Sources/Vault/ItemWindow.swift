import AppKit
import SwiftUI
import VaultText

struct ItemWindowKey: Codable, Hashable {
    static let scene = "item"

    var workspace: String
    var vault: String
    var item: String
}

struct ItemWindowView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.controlActiveState) private var active
    let key: ItemWindowKey
    @State private var seen = false

    private var entry: QuickItem? {
        model.windows.first { $0.workspace == key.workspace && $0.item.vault == key.vault && $0.item.id == key.item }
    }

    var body: some View {
        Group {
            if let entry {
                ItemDetail(item: entry.item, host: .window(key.workspace))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(minWidth: 380, minHeight: 320)
        .navigationTitle(entry.map { shown($0.item.title) } ?? "")
        .deleteConfirmation(isPresented: Binding(
            get: { model.deletingWindowItem == key },
            set: { shown in if !shown && model.deletingWindowItem == key { model.deletingWindowItem = nil } }
        )) {
            guard entry?.item.editable == true else { return }
            model.engine.deleteItemInWorkspace(workspace: key.workspace, vault: key.vault, item: key.item)
        }
        .onAppear {
            guard model.account.phase == .ready, model.account.current != key.workspace || model.screen.state == .unlocked else {
                dismiss()
                return
            }
            model.engine.openWindow(workspace: key.workspace, vault: key.vault, item: key.item)
        }
        .onDisappear {
            model.engine.closeWindow(workspace: key.workspace, vault: key.vault, item: key.item)
            if model.focusedWindow == key { model.focusedWindow = nil }
            if model.deletingWindowItem == key { model.deletingWindowItem = nil }
        }
        .onChange(of: entry == nil) { _, missing in
            if !missing {
                seen = true
            } else if seen {
                dismiss()
            }
        }
        .onChange(of: active, initial: true) { _, state in
            if state == .key {
                model.focusedWindow = key
            } else if model.focusedWindow == key {
                model.focusedWindow = nil
            }
        }
    }
}
