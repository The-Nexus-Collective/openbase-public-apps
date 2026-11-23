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
        .windowToolbarStyle(.unifiedCompact(showsTitle: true))
        .defaultSize(width: 1280, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandMenu(L("Go")) {
                Button(L("Back")) { model.engine.goBack() }
                    .keyboardShortcut("[", modifiers: .command)
                    .disabled(!model.sidebar.canGoBack)
                Button(L("Forward")) { model.engine.goForward() }
                    .keyboardShortcut("]", modifiers: .command)
                    .disabled(!model.sidebar.canGoForward)
                Divider()
                Button(L("Switch to …")) { withAnimation(.snappy(duration: 0.18)) { model.switcher.toggle() } }
                    .keyboardShortcut("k", modifiers: .command)
                Button(L("Search")) { NotificationCenter.default.post(name: .focusSearch, object: nil) }
                    .keyboardShortcut("f", modifiers: .command)
                Divider()
                Button(L("Previous conversation")) { model.move(-1) }
                    .keyboardShortcut(.upArrow, modifiers: .option)
                Button(L("Next conversation")) { model.move(1) }
                    .keyboardShortcut(.downArrow, modifiers: .option)
                Button(L("Previous unread conversation")) { model.move(-1, unread: true) }
                    .keyboardShortcut(.upArrow, modifiers: [.option, .shift])
                Button(L("Next unread conversation")) { model.move(1, unread: true) }
                    .keyboardShortcut(.downArrow, modifiers: [.option, .shift])
                Divider()
                Button(L("Assistant beside the conversation")) { model.engine.toggleAssistantBeside() }
                    .keyboardShortcut("j", modifiers: .command)
                    .disabled(!model.assistant.available)
                Button(L("New chat with the assistant")) { model.engine.newAssistantChat() }
                    .keyboardShortcut("j", modifiers: [.command, .shift])
                    .disabled(!model.assistant.available)
                Divider()
                // The profile lies over the thread in the column at the right and closes first.
                Button(model.profileOpen ? L("Close profile") : L("Close thread")) {
                    if model.profileOpen { model.closeProfile() } else { model.engine.closeThread() }
                }
                .keyboardShortcut(.escape, modifiers: [])
                .disabled(!model.profileOpen && model.thread == nil)
            }
            CommandGroup(replacing: .help) {
                Button(L("Keyboard shortcuts")) { model.shortcuts = true }
                    .keyboardShortcut("/", modifiers: .command)
            }
            CommandGroup(after: .appInfo) {
                if model.account.phase == .ready && !model.demo {
                    Button(L("Sign out")) { model.engine.signOut() }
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
            Text(L("Welcome to OpenTeams"))
                .font(.largeTitle.weight(.semibold))
            Text(L("Channels, direct messages and threads of your workspace."))
                .foregroundStyle(.secondary)
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text(L("Sign in in the browser …")).foregroundStyle(.secondary)
                }
                .frame(height: 36)
            } else {
                Button {
                    model.engine.signIn()
                } label: {
                    Text(L("Sign in with OpenBase.one")).frame(minWidth: 220)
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
