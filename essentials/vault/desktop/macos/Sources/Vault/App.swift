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
                Button("New Vault …") { model.creatingVault = true }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                    .disabled(model.screen.state != .unlocked)
                Button("Import from 1Password …") { model.importShown = true }
                    .disabled(model.screen.state != .unlocked)
                Button("Lock") { model.engine.lock() }
                    .keyboardShortcut("l", modifiers: .command)
                    .disabled(model.screen.state != .unlocked)
                Divider()
                Button("Password Generator…") { model.showGenerator() }
                    .keyboardShortcut("g", modifiers: [.command, .option])
            }
            CommandMenu("Item") {
                let item = model.screen.state == .unlocked ? model.screen.item : nil
                Button("Copy Username") { model.copy(.username) }
                    .keyboardShortcut("c", modifiers: [.command, .shift])
                    .disabled(item?.username == nil)
                Button("Copy Password") { model.copy(.password) }
                    .keyboardShortcut("c", modifiers: [.command, .option])
                    .disabled(item?.hasPassword != true)
                Button("Copy One-Time Code") { model.copy(.totp) }
                    .keyboardShortcut("c", modifiers: [.command, .control])
                    .disabled(item?.oneTime == nil)
                Divider()
                Button("Show Password in Large Type") { model.largeType() }
                    .keyboardShortcut("l", modifiers: [.command, .shift])
                    .disabled(item?.hasPassword != true)
                if let item {
                    ItemCopyMenu(model: model, vault: item.vault, item: item.id, title: item.title, shortcut: true)
                }
            }
            CommandGroup(replacing: .help) {
                Button("Show Log in Finder") { Log.reveal() }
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
        Settings {
            SettingsView().environment(model)
        }
    }
}

struct MenuBarMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        if let key = model.shortcut.equivalent, model.shortcutProblem == nil {
            Button("Quick Access") { model.toggleQuickAccess() }
                .keyboardShortcut(key, modifiers: model.shortcut.eventModifiers)
        } else {
            Button("Quick Access") { model.toggleQuickAccess() }
        }
        Button("Open Vault") {
            model.openMain = openWindow
            model.showMain()
        }
        Button("Password Generator…") { model.showGenerator() }
        if model.screen.state == .unlocked {
            Button("Lock") { model.engine.lock() }
        }
        Button("Settings…") {
            NSApp.activate(ignoringOtherApps: true)
            openSettings()
        }
        Divider()
        Button("Quit Vault") { NSApp.terminate(nil) }
            .keyboardShortcut("q")
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        Log.start()
        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(openURL(_:reply:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    @objc private func openURL(_ event: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
        guard let text = event.paramDescriptor(forKeyword: keyDirectObject)?.stringValue, let url = URL(string: text) else { return }
        MainActor.assumeIsolated { AppModel.shared?.open(url) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationWillTerminate(_ notification: Notification) {
        Log.info("Vault quit")
        MainActor.assumeIsolated { Clipboard.clear() }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow
    #if VAULT_WALKTHROUGH
    @Environment(\.openSettings) private var openSettings
    #endif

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
            #if VAULT_WALKTHROUGH
            Walkthrough.start(model: model, openSettings: openSettings)
            #endif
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
