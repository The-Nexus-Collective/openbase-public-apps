import AppKit
import SwiftUI
import VaultText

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
                Menu(tr("menu.newItem")) {
                    NewItemMenu(engine: model.engine, shortcut: true)
                }
                .disabled(model.screen.state != .unlocked || !model.canAddItem)
                Button(tr("menu.newVault")) { model.creatingVault = true }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                    .disabled(model.screen.state != .unlocked)
                Button(tr("menu.import")) { model.importShown = true }
                    .disabled(model.screen.state != .unlocked)
                Button(tr("menu.export")) { model.exportShown = true }
                    .disabled(model.screen.state != .unlocked)
                Button(tr("lock")) { model.lockAll() }
                    .keyboardShortcut("l", modifiers: [.command, .shift])
                    .disabled(!model.canLockAll)
                Divider()
                Button(tr("menu.generator")) { model.showGenerator() }
                    .keyboardShortcut("g", modifiers: [.command, .option])
            }
            CommandMenu(tr("menu.item")) {
                let target = model.keyItem(in: NSApp.keyWindow)
                let item = target?.1
                let inMain = target?.0.isMain == true
                Button(tr("menu.copyUsername")) { model.copyShortcutField(.username, in: NSApp.keyWindow) }
                    .disabled(item?.username == nil)
                Button(tr("menu.copyPassword")) { model.copyShortcutField(.password, in: NSApp.keyWindow) }
                    .keyboardShortcut("c", modifiers: [.command, .shift])
                    .disabled(item?.hasPassword != true)
                Button(tr("menu.copyCode")) { model.copyShortcutField(.totp, in: NSApp.keyWindow) }
                    .keyboardShortcut("c", modifiers: [.command, .option])
                    .disabled(item?.oneTime == nil)
                Divider()
                Button(tr("menu.reveal")) { model.toggleSecrets() }
                    .keyboardShortcut("r", modifiers: .command)
                    .disabled(item?.hasSecrets != true)
                Button(tr("menu.largeType")) {
                    if let (host, active) = model.keyItem(in: NSApp.keyWindow) {
                        model.largeType(.password, label: tr("item.password"), of: active, in: host)
                    }
                }
                .disabled(item?.hasPassword != true)
                Divider()
                Button(tr("menu.openWindow")) {
                    if let (host, active) = model.keyItem(in: NSApp.keyWindow), host.isMain {
                        model.openItemWindow(vault: active.vault, item: active.id)
                    }
                }
                .keyboardShortcut("o", modifiers: .command)
                .disabled(!inMain)
                Button(tr("menu.copyLink")) {
                    if let (host, active) = model.keyItem(in: NSApp.keyWindow) {
                        switch host {
                        case .main: model.copyLink(vault: active.vault, item: active.id)
                        case .window(let workspace): model.copyLink(vault: active.vault, item: active.id, workspace: workspace)
                        }
                    }
                }
                .disabled(item == nil)
                if inMain, item?.itemType == SshKeys.itemType {
                    Button(tr("signing.configure")) { model.commitSigningShown = true }
                        .disabled(item.flatMap(SshKeys.publicKey(of:)) == nil)
                }
                Divider()
                Button(tr("scopes.deleteEllipsis")) { model.deleteShortcut(in: NSApp.keyWindow) }
                    .keyboardShortcut(.delete, modifiers: .command)
                    .disabled(!model.canDeleteShortcut(in: NSApp.keyWindow))
                Button(tr("move.duplicate")) { model.duplicateShortcut(in: NSApp.keyWindow) }
                    .keyboardShortcut("d", modifiers: .command)
                    .disabled(item?.editable != true)
                if inMain, let item {
                    ItemCopyMenu(model: model, vault: item.vault, item: item.id, title: item.title, includesDuplicate: false)
                }
                Divider()
                Button(item?.archived == true ? tr("scopes.restoreItem") : tr("scopes.archiveItem")) {
                    if let (host, active) = model.keyItem(in: NSApp.keyWindow), host.isMain {
                        model.setArchived(vault: active.vault, item: active.id, !active.archived)
                    }
                }
                .disabled(!inMain || item?.editable != true)
            }
            CommandGroup(replacing: .pasteboard) {
                Button(tr("menu.cut")) { NSApp.sendAction(#selector(NSText.cut(_:)), to: nil, from: nil) }
                    .keyboardShortcut("x", modifiers: .command)
                Button(tr("copy")) { model.copyShortcut(in: NSApp.keyWindow) }
                    .keyboardShortcut("c", modifiers: .command)
                Button(tr("menu.paste")) { NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: nil) }
                    .keyboardShortcut("v", modifiers: .command)
                Button(tr("menu.selectAll")) { NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: nil) }
                    .keyboardShortcut("a", modifiers: .command)
                Divider()
                Button(tr("menu.find")) { model.focusSearch() }
                    .keyboardShortcut("f", modifiers: .command)
                    .disabled(model.screen.state != .unlocked)
            }
            CommandGroup(before: .sidebar) {
                let unlocked = model.screen.state == .unlocked
                Button(tr("menu.allItems")) { model.selectSidebar(ItemScope.all.sidebarTag) }
                    .keyboardShortcut("1", modifiers: .command)
                    .disabled(!unlocked)
                ForEach(Array(model.screen.vaults.prefix(8).enumerated()), id: \.element.id) { index, vault in
                    Button(shown(vault.name)) { model.selectSidebar(vault.id) }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 2))), modifiers: .command)
                        .disabled(!unlocked)
                }
                Divider()
                Button(tr("menu.keyboardShortcuts")) { model.showShortcuts() }
                    .keyboardShortcut("/", modifiers: .command)
                Divider()
            }
            CommandGroup(replacing: .help) {
                Button(tr("menu.showLog")) { Log.reveal() }
            }
            CommandGroup(after: .appInfo) {
                if model.account.phase == .ready {
                    Button(tr("verify.myFingerprint")) { model.showOwnFingerprint() }
                        .disabled(model.ownFingerprint == nil)
                    Button(tr("account.signOut")) { model.requestSignOut() }
                        .disabled(!model.canRequestSignOut)
                }
            }
        }
        WindowGroup(id: ItemWindowKey.scene, for: ItemWindowKey.self) { $key in
            if let key {
                ItemWindowView(key: key).environment(model)
            }
        }
        .defaultSize(width: 480, height: 620)
        .handlesExternalEvents(matching: [])
        MenuBarExtra {
            MenuBarMenu().environment(model)
        } label: {
            if model.requestWaiting == nil, let glyph = NSImage(named: "MenuBarTemplate") {
                Image(nsImage: glyph).accessibilityLabel("Vault")
            } else {
                Image(systemName: model.requestWaiting == nil ? "lock.shield" : "key.fill").accessibilityLabel("Vault")
            }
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
        if let app = model.requestWaiting {
            Button(tr("menu.request", ["app": app])) { RequestPrompt.showWaiting() }
            Divider()
        }
        Button(tr("menu.quickAccess")) { model.toggleQuickAccess() }
            .keyboardShortcut(model.menuShortcut(.quickAccess))
        Button(tr("menu.openVault")) {
            model.openMain = openWindow
            model.showMain()
        }
        .keyboardShortcut(model.menuShortcut(.showVault))
        Button(tr("menu.generator")) { model.showGenerator() }
        if model.canLockAll {
            Button(tr("lock")) { model.lockAll() }
                .keyboardShortcut(model.menuShortcut(.lock))
        }
        Button(tr("menu.settings")) {
            NSApp.activate(ignoringOtherApps: true)
            openSettings()
        }
        Divider()
        Button(tr("menu.quit")) { NSApp.terminate(nil) }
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
        if CommandLine.arguments.contains("--vault-browser-request") {
            AppModel.shared?.mainWindow?.orderOut(nil)
            return
        }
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
        .alert(tr("account.signOutTitle"), isPresented: Bindable(model).signOutPrompt) {
            Button(tr("cancel"), role: .cancel) {}
            Button(tr("account.signOut"), role: .destructive) { model.confirmSignOut() }
        } message: {
            Text(tr("account.signOutDetail"))
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .sheet(isPresented: Bindable(model).shortcutsShown) { ShortcutsSheet() }
        .sheet(isPresented: Binding(
            get: { model.shownFingerprint != nil },
            set: { if !$0 { model.fingerprintWorkspace = nil } }
        )) {
            if model.shownFingerprint != nil { OwnFingerprintSheet() }
        }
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
            Text(tr("signIn.welcome"))
                .font(.largeTitle.weight(.semibold))
            Text(tr("signIn.detail"))
                .foregroundStyle(.secondary)
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text(tr("signIn.waiting")).foregroundStyle(.secondary)
                }
                .frame(height: 36)
            } else {
                Button {
                    model.engine.signIn()
                } label: {
                    Text(tr("signIn.button")).frame(minWidth: 220)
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
