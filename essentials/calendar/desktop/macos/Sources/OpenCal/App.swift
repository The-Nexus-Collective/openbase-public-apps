import AppKit
import SwiftUI

@main
struct OpenCalApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    @State private var board = Board()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        Window("OpenCal", id: "main") {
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
                    NSApp.sendAction(Selector(("redo:")), to: nil, from: nil)
                }
                .keyboardShortcut("z", modifiers: [.command, .shift])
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
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
