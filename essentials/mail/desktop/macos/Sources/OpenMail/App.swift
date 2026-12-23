import AppKit
import SwiftUI

@main
struct OpenMailApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    @State private var desk = Desk()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        Window("Mail", id: "main") {
            MacRoot()
                .environment(model)
                .environment(desk)
                .frame(minWidth: 960, minHeight: 600)
        }
        .defaultSize(width: 1280, height: 820)
        .onChange(of: phase) { _, new in
            switch new {
            case .active: model.cameToFront()
            case .background: model.wentToBack()
            default: break
            }
        }
        .commands { MailMenus(model: model, desk: desk) }

        // Each mail is written in a window of its own, as in Mail.
        WindowGroup(for: String.self) { $key in
            ComposeWindow(key: key)
                .environment(model)
                .environment(desk)
        }
        .defaultSize(width: 720, height: 620)
        .commandsRemoved()

        Settings {
            Form { SettingsSections() }
                .formStyle(.grouped)
                .frame(width: 480)
                .frame(minHeight: 420)
                .environment(model)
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

/// The menu bar holds every command of the toolbar and the list, with Mail's keys.
struct MailMenus: Commands {
    let model: AppModel
    let desk: Desk

    var body: some Commands {
        let ready = model.account.phase == .ready
        let open = model.message != nil && model.message?.loading == false && model.selected == model.message?.reference && desk.picked.count <= 1
        let targets = !desk.targets(model).isEmpty
        CommandGroup(replacing: .newItem) {
            Button(L("New mail")) { model.compose(.new) }
                .keyboardShortcut("n")
                .disabled(!ready || model.senders.isEmpty)
        }
        CommandGroup(replacing: .printItem) {
            Button(L("Print…")) {
                if let message = model.message { printMail(message) }
            }
            .keyboardShortcut("p").disabled(!open)
        }
        CommandGroup(after: .textEditing) {
            Button(L("Search")) { desk.searching = true }
                .keyboardShortcut("f", modifiers: [.command, .option])
                .disabled(!ready)
        }
        CommandMenu(L("Message")) {
            Button(L("Reply")) { model.act(.reply) }.keyboardShortcut("r").disabled(!open)
            Button(L("Reply all")) { model.act(.replyAll) }.keyboardShortcut("r", modifiers: [.command, .shift]).disabled(!open)
            Button(L("Forward")) { model.act(.forward) }.keyboardShortcut("f", modifiers: [.command, .shift]).disabled(!open)
            Divider()
            Group {
                Button(L("Archive")) { desk.act(.archive, model) }.keyboardShortcut("a", modifiers: [.command, .control])
                    .disabled(!desk.canFile(model) || desk.role(model) == .archive)
                Button(desk.trashTitle(model, desk.targets(model))) { desk.act(.trash, model) }.keyboardShortcut(.delete)
                Button(L("Mark as unread")) { desk.act(.unread, model) }.keyboardShortcut("u", modifiers: [.command, .shift])
                Button(desk.flagged(model) ? L("Remove star") : L("Star")) { desk.act(.flag, model) }.keyboardShortcut("l", modifiers: [.command, .shift])
                Button(desk.role(model) == .junk ? L("Not spam") : L("Report spam")) { desk.act(.spam, model) }.keyboardShortcut("j", modifiers: [.command, .shift])
                    .disabled(!desk.canFile(model))
            }
            .disabled(!targets)
            Divider()
            Button(L("Newer")) { model.step(-1) }
                .keyboardShortcut(.upArrow, modifiers: [.command, .option])
                .disabled((model.position?.index ?? 0) == 0)
            Button(L("Older")) { model.step(1) }
                .keyboardShortcut(.downArrow, modifiers: [.command, .option])
                .disabled(model.position.map { $0.index + 1 >= $0.count } ?? true)
            Divider()
            Button(L("Refresh")) { model.engine.refresh() }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                .disabled(!ready)
        }
        // ⌘1 shows the mail of all, ⌘2 to ⌘9 one workspace each.
        CommandMenu(L("Workspaces")) {
            if ready && model.workspaces.count > 1 {
                shown(L("All workspaces"), nil, key: 1)
                ForEach(Array(model.workspaces.prefix(8).enumerated()), id: \.element.id) { index, workspace in
                    shown(workspace.name, workspace.id, key: index + 2)
                }
                Divider()
            }
            Button(L("Add workspace")) { model.addWorkspace() }
                .disabled(!ready || model.demo)
        }
    }

    private func shown(_ name: String, _ id: String?, key: Int) -> some View {
        Toggle(name, isOn: Binding(get: { model.workspace?.id == id }, set: { _ in model.engine.selectWorkspace(id: id) }))
            .keyboardShortcut(KeyEquivalent(Character(String(key))), modifiers: .command)
    }
}
