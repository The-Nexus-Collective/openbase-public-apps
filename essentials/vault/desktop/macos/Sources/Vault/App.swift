import AppKit
import SwiftUI

@main
struct VaultApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()

    var body: some Scene {
        Window("Vault", id: "main") {
            RootView()
                .environment(model)
                .frame(minWidth: 760, minHeight: 480)
        }
        .windowToolbarStyle(.unified(showsTitle: true))
        .defaultSize(width: 1100, height: 700)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Item") { model.engine.newItem() }
                    .keyboardShortcut("n", modifiers: .command)
                    .disabled(model.screen.state != .unlocked || !model.canAddItem)
                Button("Lock") { model.engine.lock() }
                    .keyboardShortcut("l", modifiers: .command)
                    .disabled(model.screen.state != .unlocked)
            }
            CommandGroup(after: .appInfo) {
                if model.account.phase == .ready {
                    Button("Sign out") { model.engine.signOut() }
                }
            }
        }
        MenuBarExtra("Vault", systemImage: "lock.shield") {
            MenuBarMenu().environment(model)
        }
    }
}

struct MenuBarMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("Quick Access") { model.toggleQuickAccess() }
            .keyboardShortcut(.space, modifiers: [.option, .shift])
        Button("Open Vault") {
            model.openMain = openWindow
            model.showMain()
        }
        if model.screen.state == .unlocked {
            Button("Lock") { model.engine.lock() }
        }
        Divider()
        Button("Quit Vault") { NSApp.terminate(nil) }
            .keyboardShortcut("q")
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationWillTerminate(_ notification: Notification) {
        MainActor.assumeIsolated { Clipboard.clear() }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        ZStack(alignment: .bottom) {
            switch model.account.phase {
            case .starting:
                ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .signedOut, .signingIn:
                SignInPane().transition(.opacity)
            case .ready:
                WorkspacePane().transition(.opacity)
            }
            if let notice = model.notice {
                NoticeToast(text: notice)
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .onAppear {
            model.openMain = openWindow
            NSApp.setActivationPolicy(.regular)
        }
        .onDisappear { NSApp.setActivationPolicy(.accessory) }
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
            Text("Welcome to Vault")
                .font(.largeTitle.weight(.semibold))
            Text("Your workspace's passwords and secrets, decrypted only on this Mac.")
                .foregroundStyle(.secondary)
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text("Sign in in the browser …").foregroundStyle(.secondary)
                }
                .frame(height: 36)
            } else {
                Button {
                    model.engine.signIn()
                } label: {
                    Text("Sign in with OpenBase.one").frame(minWidth: 220)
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
