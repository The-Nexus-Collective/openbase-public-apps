import AppKit
import SwiftUI

@main
struct CalendarApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    @State private var board = Board()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        Window(L("Calendar"), id: "main") {
            MacRoot()
                .environment(model)
                .environment(board)
                .frame(minWidth: 900, minHeight: 600)
        }
        .defaultSize(width: 1280, height: 820)
        .onChange(of: phase) { _, new in
            if new == .active { model.cameToFront() }
        }
        .commands {
            // The editor's text fields need the arrows and ⌘T themselves.
            let ready = model.account.phase == .ready && model.editing == nil
            let open = model.event.flatMap { $0.row.key == model.selected && !$0.loading ? $0 : nil }
            CommandGroup(replacing: .newItem) {
                Button(L("New event")) { model.create() }
                    .keyboardShortcut("n")
                    .disabled(!ready)
                Button(L("Duplicate")) {
                    if let open { model.duplicate(open) }
                }
                .keyboardShortcut("d")
                .disabled(!ready || open == nil)
            }
            // Undo takes back the last change of an event; in a text field it stays the field's.
            CommandGroup(replacing: .undoRedo) {
                Button(L("Undo")) {
                    if NSApp.keyWindow?.firstResponder is NSText {
                        NSApp.sendAction(Selector(("undo:")), to: nil, from: nil)
                    } else {
                        model.undo()
                    }
                }
                .keyboardShortcut("z")
                Button(L("Redo")) {
                    if NSApp.keyWindow?.firstResponder is NSText {
                        NSApp.sendAction(Selector(("redo:")), to: nil, from: nil)
                    } else if ready {
                        model.engine.redo()
                    }
                }
                .keyboardShortcut("z", modifiers: [.command, .shift])
                .disabled(!model.canRedo && !board.searching && model.editing == nil && board.quick == nil)
            }
            CommandGroup(after: .textEditing) {
                Button(L("Search")) { board.searching = true }
                    .keyboardShortcut("f")
                    .disabled(!ready)
            }
            CommandGroup(before: .toolbar) {
                Button(L("Day")) { board.span = .day }
                    .keyboardShortcut("1")
                    .disabled(!ready)
                Button(L("Week")) { board.span = .week }
                    .keyboardShortcut("2")
                    .disabled(!ready)
                Button(L("Month")) { board.span = .month }
                    .keyboardShortcut("3")
                    .disabled(!ready)
                Divider()
                Button(L("Three days")) { board.span = .threeDays }
                    .keyboardShortcut("4")
                    .disabled(!ready)
                Button(L("Schedule")) { board.span = .schedule }
                    .keyboardShortcut("5")
                    .disabled(!ready)
                Divider()
                Button(L("Today")) { model.go(to: .now) }
                    .keyboardShortcut("t")
                    .disabled(!ready)
                Button(L("Previous")) { board.step(-1, model) }
                    .keyboardShortcut(.leftArrow)
                    .disabled(!ready)
                Button(L("Next")) { board.step(1, model) }
                    .keyboardShortcut(.rightArrow)
                    .disabled(!ready)
                Divider()
                Button(L("Refresh")) { model.engine.refresh() }
                    .keyboardShortcut("r")
                    .disabled(!ready)
                Divider()
                // The workspaces of the menu at the sidebar's foot, so the menu bar has every command.
                // ⌘1 to ⌘3 are the views, so these take ⌃⌘.
                let spaces = model.workspaces
                if spaces.count > 1 {
                    Toggle(L("All workspaces"), isOn: Binding(
                        get: { model.shownWorkspace == nil },
                        set: { _ in model.onlyWorkspace = nil }
                    ))
                    .keyboardShortcut("0", modifiers: [.control, .command])
                    .disabled(!ready)
                    ForEach(Array(spaces.prefix(9).enumerated()), id: \.element.id) { index, space in
                        Toggle(space.name, isOn: Binding(
                            get: { model.shownWorkspace == space.id },
                            set: { _ in model.onlyWorkspace = space.id }
                        ))
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: [.control, .command])
                        .disabled(!ready)
                    }
                }
                if !model.demo {
                    Button(L("Add workspace")) { model.addWorkspace() }
                        .disabled(!ready)
                }
                if spaces.count > 1 || !model.demo { Divider() }
            }
        }
        Settings {
            SettingsView()
                .environment(model)
                .formStyle(.grouped)
                .frame(width: 480)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    /// Started from a shell (`swift run`, the tour) the program is no app bundle yet; it still
    /// gets a Dock icon and the front.
    func applicationDidFinishLaunching(_ notification: Notification) {
        guard Bundle.main.bundleURL.pathExtension != "app" else { return }
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
