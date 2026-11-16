import AppKit
import SwiftUI

@main
struct OpenTeamsApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()

    var body: some Scene {
        Window("OpenTeams", id: "main") {
            RootView()
                .environment(model)
                .frame(minWidth: 820, minHeight: 520)
        }
        .windowToolbarStyle(.unified(showsTitle: true))
        .defaultSize(width: 1280, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandMenu("Gehe zu") {
                Button("Wechseln zu …") { withAnimation(.snappy(duration: 0.18)) { model.switcher.toggle() } }
                    .keyboardShortcut("k", modifiers: .command)
                Button("Suchen") { NotificationCenter.default.post(name: .focusSearch, object: nil) }
                    .keyboardShortcut("f", modifiers: .command)
                Divider()
                Button("Vorheriges Gespräch") { model.move(-1) }
                    .keyboardShortcut(.upArrow, modifiers: .option)
                Button("Nächstes Gespräch") { model.move(1) }
                    .keyboardShortcut(.downArrow, modifiers: .option)
                Button("Vorheriges ungelesenes Gespräch") { model.move(-1, unread: true) }
                    .keyboardShortcut(.upArrow, modifiers: [.option, .shift])
                Button("Nächstes ungelesenes Gespräch") { model.move(1, unread: true) }
                    .keyboardShortcut(.downArrow, modifiers: [.option, .shift])
                Divider()
                Button("Assistent neben dem Gespräch") { model.engine.toggleAssistantBeside() }
                    .keyboardShortcut("j", modifiers: .command)
                    .disabled(!model.assistant.available)
                Button("Neuer Chat mit dem Assistenten") { model.engine.newAssistantChat() }
                    .keyboardShortcut("j", modifiers: [.command, .shift])
                    .disabled(!model.assistant.available)
                Divider()
                Button("Thread schließen") { model.engine.closeThread() }
                    .keyboardShortcut(.escape, modifiers: [])
                    .disabled(model.thread == nil)
            }
            CommandGroup(replacing: .help) {
                Button("Tastenkürzel") { model.shortcuts = true }
                    .keyboardShortcut("/", modifiers: .command)
            }
            CommandGroup(after: .appInfo) {
                if model.account.phase == .ready && !model.demo {
                    Button("Abmelden") { model.engine.signOut() }
                }
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

extension Notification.Name {
    static let focusSearch = Notification.Name("OpenTeamsFocusSearch")
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack(alignment: .bottom) {
            switch model.account.phase {
            case .starting:
                ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .signedOut, .signingIn:
                SignInPane()
                    .transition(.opacity)
            case .ready:
                WorkspacePane()
                    .transition(.opacity)
            }
            if let notice = model.notice {
                NoticeToast(text: notice)
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .task { Tour.run(model) }
    }
}

struct NoticeToast: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.callout)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(.regularMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(.separator))
            .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
    }
}

struct SignInPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 20) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
            Text("Willkommen bei OpenTeams")
                .font(.largeTitle.weight(.semibold))
            Text("Kanäle, Direktnachrichten und Threads deines Workspace.")
                .foregroundStyle(.secondary)
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text("Melde dich im Browser an …").foregroundStyle(.secondary)
                }
                .frame(height: 36)
            } else {
                Button {
                    model.engine.signIn()
                } label: {
                    Text("Mit Openbase anmelden").frame(minWidth: 220)
                }
                .controlSize(.large)
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(48)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
    }
}
