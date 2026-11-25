import AppKit
import Carbon.HIToolbox
import ServiceManagement
import SwiftUI

enum Preferences {
    static let autoLock = "autoLockSeconds"
    static let lockOnSleep = "lockOnSleep"
    static let clipboard = "clipboardSeconds"
    static let shortcut = "quickAccessShortcut"
    static let fillPasswords = "fillPasswords"
    static let autoFillHint = "autoFillHintShown"
    static let websiteIcons = "showWebsiteIcons"

    static let autoLockChoices: [(Int, String)] = [
        (60, "1 minute"), (5 * 60, "5 minutes"), (10 * 60, "10 minutes"),
        (30 * 60, "30 minutes"), (60 * 60, "1 hour"), (4 * 60 * 60, "4 hours"),
    ]
    static let clipboardChoices: [(Int, String)] = [
        (30, "30 seconds"), (90, "90 seconds"), (3 * 60, "3 minutes"), (0, "Never"),
    ]

    static func register() {
        UserDefaults.standard.register(defaults: [autoLock: 5 * 60, lockOnSleep: true, clipboard: 90, fillPasswords: true, websiteIcons: true])
    }

    static var autoLockSeconds: Int {
        let value = UserDefaults.standard.integer(forKey: autoLock)
        return autoLockChoices.contains { $0.0 == value } ? value : 5 * 60
    }

    static var clipboardSeconds: Int { UserDefaults.standard.integer(forKey: clipboard) }

    static var locksOnSleep: Bool { UserDefaults.standard.bool(forKey: lockOnSleep) }

    static var fillsPasswords: Bool { UserDefaults.standard.bool(forKey: fillPasswords) }

    static var showsWebsiteIcons: Bool { UserDefaults.standard.bool(forKey: websiteIcons) }
}

struct Shortcut: Codable, Equatable {
    var keyCode: UInt32
    var modifiers: UInt32
    var key: String

    static let standard = ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 27, minorVersion: 0, patchVersion: 0))
        ? Shortcut(keyCode: UInt32(kVK_ANSI_Backslash), modifiers: UInt32(optionKey | cmdKey), key: "\\")
        : Shortcut(keyCode: UInt32(kVK_Space), modifiers: UInt32(shiftKey | cmdKey), key: "Space")

    static var saved: Shortcut {
        guard let data = UserDefaults.standard.data(forKey: Preferences.shortcut),
              let shortcut = try? JSONDecoder().decode(Shortcut.self, from: data) else { return .standard }
        return shortcut
    }

    func save() {
        if let data = try? JSONEncoder().encode(self) { UserDefaults.standard.set(data, forKey: Preferences.shortcut) }
    }

    var display: String {
        var text = ""
        if modifiers & UInt32(controlKey) != 0 { text += "⌃" }
        if modifiers & UInt32(optionKey) != 0 { text += "⌥" }
        if modifiers & UInt32(shiftKey) != 0 { text += "⇧" }
        if modifiers & UInt32(cmdKey) != 0 { text += "⌘" }
        return text + key
    }

    var equivalent: KeyEquivalent? {
        if keyCode == UInt32(kVK_Space) { return .space }
        guard key.count == 1, let character = key.lowercased().first else { return nil }
        return KeyEquivalent(character)
    }

    var eventModifiers: SwiftUI.EventModifiers {
        var flags: SwiftUI.EventModifiers = []
        if modifiers & UInt32(controlKey) != 0 { flags.insert(.control) }
        if modifiers & UInt32(optionKey) != 0 { flags.insert(.option) }
        if modifiers & UInt32(shiftKey) != 0 { flags.insert(.shift) }
        if modifiers & UInt32(cmdKey) != 0 { flags.insert(.command) }
        return flags
    }

    init(keyCode: UInt32, modifiers: UInt32, key: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.key = key
    }

    init?(event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        var modifiers: UInt32 = 0
        if flags.contains(.control) { modifiers |= UInt32(controlKey) }
        if flags.contains(.option) { modifiers |= UInt32(optionKey) }
        if flags.contains(.shift) { modifiers |= UInt32(shiftKey) }
        if flags.contains(.command) { modifiers |= UInt32(cmdKey) }
        guard modifiers & UInt32(controlKey | optionKey | cmdKey) != 0 else { return nil }
        let names: [Int: String] = [
            kVK_Space: "Space", kVK_Return: "↩", kVK_Tab: "⇥", kVK_Delete: "⌫", kVK_ForwardDelete: "⌦",
            kVK_LeftArrow: "←", kVK_RightArrow: "→", kVK_UpArrow: "↑", kVK_DownArrow: "↓",
            kVK_Home: "↖", kVK_End: "↘", kVK_PageUp: "⇞", kVK_PageDown: "⇟",
            kVK_F1: "F1", kVK_F2: "F2", kVK_F3: "F3", kVK_F4: "F4", kVK_F5: "F5", kVK_F6: "F6",
            kVK_F7: "F7", kVK_F8: "F8", kVK_F9: "F9", kVK_F10: "F10", kVK_F11: "F11", kVK_F12: "F12",
        ]
        let key = names[Int(event.keyCode)] ?? event.charactersIgnoringModifiers?.uppercased() ?? ""
        guard !key.isEmpty, !key.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
        self.init(keyCode: UInt32(event.keyCode), modifiers: modifiers, key: key)
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(Preferences.autoLock) private var autoLock = 5 * 60
    @AppStorage(Preferences.lockOnSleep) private var lockOnSleep = true
    @AppStorage(Preferences.clipboard) private var clipboard = 90
    @AppStorage(Preferences.fillPasswords) private var fillPasswords = true
    @AppStorage(Preferences.websiteIcons) private var websiteIcons = true
    @State private var launchAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginProblem: String?

    var body: some View {
        Form {
            Section("Security") {
                Picker("Lock after the Mac is idle for", selection: $autoLock) {
                    ForEach(Preferences.autoLockChoices, id: \.0) { Text($0.1).tag($0.0) }
                }
                Toggle("Lock when the Mac sleeps or the screen locks", isOn: $lockOnSleep)
                Picker("Clear the clipboard after copying", selection: $clipboard) {
                    ForEach(Preferences.clipboardChoices, id: \.0) { Text($0.1).tag($0.0) }
                }
                touchId
            }
            if AutoFillSetup.available {
                Section("AutoFill") {
                    Toggle(isOn: $fillPasswords) {
                        Text("Fill passwords in Safari and apps")
                        Text("macOS learns the websites and usernames of your logins, never their passwords or codes.")
                    }
                    Button("Open AutoFill Settings…") { AutoFillSetup.openSettings() }
                }
            }
            Section("Website Icons") {
                Toggle(isOn: $websiteIcons) {
                    Text("Show website icons")
                    Text("Vault downloads each login's icon directly from its website.")
                }
                Button("Clear Icon Cache") { model.clearIconCache() }
            }
            Section("General") {
                Toggle("Open Vault when you log in", isOn: Binding(get: { launchAtLogin }, set: setLaunchAtLogin))
                if let loginProblem {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(loginProblem).font(.callout).foregroundStyle(.secondary)
                        Button("Open Login Items Settings") { SMAppService.openSystemSettingsLoginItems() }
                            .buttonStyle(.link)
                    }
                }
                LabeledContent("Quick Access shortcut") {
                    ShortcutRecorder(shortcut: model.shortcut) { model.setShortcut($0) }
                }
                if let problem = model.shortcutProblem {
                    Text(problem).font(.callout).foregroundStyle(.red)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 520)
        .fixedSize(horizontal: false, vertical: true)
        .onChange(of: autoLock) { _, seconds in model.engine.setIdle(seconds: UInt64(seconds)) }
        .onChange(of: fillPasswords) { _, on in model.fillPasswordsChanged(on) }
        .onChange(of: websiteIcons) { _, on in model.setWebsiteIcons(on) }
        .onAppear { refreshLaunchAtLogin() }
    }

    @ViewBuilder private var touchId: some View {
        if model.screen.touchId && model.biometrics && model.account.current != nil {
            Toggle(isOn: Binding(
                get: { model.screen.quickUnlock },
                set: { model.engine.setQuickUnlock(enabled: $0) }
            )) {
                Text("Unlock \(model.workspaceName) with Touch ID")
                if !model.screen.quickUnlock && model.screen.state != .unlocked {
                    Text("Unlock this workspace first to turn on Touch ID.")
                }
            }
            .disabled(!model.screen.quickUnlock && model.screen.state != .unlocked)
        }
    }

    private func setLaunchAtLogin(_ enabled: Bool) {
        do {
            if enabled { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            loginProblem = nil
        } catch {
            loginProblem = enabled
                ? "macOS did not let Vault open at login: \(error.localizedDescription)"
                : "macOS did not remove Vault from login items: \(error.localizedDescription)"
        }
        refreshLaunchAtLogin()
    }

    private func refreshLaunchAtLogin() {
        let status = SMAppService.mainApp.status
        launchAtLogin = status == .enabled || status == .requiresApproval
        if status == .requiresApproval {
            loginProblem = "Allow Vault in System Settings › General › Login Items to finish."
        }
    }
}

struct ShortcutRecorder: View {
    let shortcut: Shortcut
    let change: (Shortcut) -> Void
    @State private var recording = false
    @State private var monitor: Any?

    var body: some View {
        HStack(spacing: 8) {
            Button {
                recording ? stop() : start()
            } label: {
                Text(recording ? "Type a shortcut…" : shortcut.display)
                    .frame(minWidth: 120)
            }
            .toolTip(recording ? "Press keys with ⌘, ⌥ or ⌃. Esc cancels." : "Click to record a new shortcut")
            if shortcut != .standard && !recording {
                Button("Reset") { change(.standard) }
                    .buttonStyle(.link)
            }
        }
        .onDisappear { stop() }
    }

    private func start() {
        recording = true
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            if event.keyCode == UInt16(kVK_Escape) && event.modifierFlags.intersection(.deviceIndependentFlagsMask).isEmpty {
                stop()
                return nil
            }
            guard let recorded = Shortcut(event: event) else {
                NSSound.beep()
                return nil
            }
            stop()
            change(recorded)
            return nil
        }
    }

    private func stop() {
        recording = false
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }
}
