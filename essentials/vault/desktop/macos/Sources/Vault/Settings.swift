import AppKit
import Carbon.HIToolbox
import ServiceManagement
import SwiftUI
import VaultText

enum Preferences {
    static let autoLock = "autoLockSeconds"
    static let lockOnSleep = "lockOnSleep"
    static let clipboard = "clipboardSeconds"
    static let shortcut = "quickAccessShortcut"
    static let lockShortcut = "lockShortcut"
    static let showVaultShortcut = "showVaultShortcut"
    static let fillPasswords = "fillPasswords"
    static let autoFillHint = "autoFillHintShown"
    static let websiteIcons = "showWebsiteIcons"
    static let markdownNotes = "markdownNotes"
    static let holdOption = "holdOptionToReveal"
    static let alwaysShow = "alwaysShowSecrets"
    static let requirePassword = "requirePasswordSeconds"
    static let sshAgent = "sshAgent"
    static let sshAsk = "sshAskApproval"
    static let sshRemember = "sshRememberSeconds"
    static let sshKeyNames = "sshShowKeyNames"
    static let cli = "cliIntegration"
    static let cliWrite = "cliWriteItems"
    static let activity = "recordActivity"

    static let autoLockOptions: [Int] = [60, 5 * 60, 10 * 60, 30 * 60, 60 * 60, 4 * 60 * 60]
    static let clipboardOptions: [Int] = [30, 90, 3 * 60, 0]
    static let requirePasswordOptions: [Int] = [14 * 86_400, 30 * 86_400, 0]
    static let sshRememberOptions: [Int] = [0, -1, 4 * 3600, 12 * 3600, 24 * 3600]

    static let shared: UserDefaults = AutoFillSetup.container == nil ? .standard : UserDefaults(suiteName: AutoFillSetup.group) ?? .standard

    static func requireLabel(seconds: Int) -> String {
        switch seconds {
        case 14 * 86_400: tr("settings.every2Weeks")
        case 30 * 86_400: tr("settings.every30Days")
        default: tr("settings.never")
        }
    }

    static func rememberLabel(seconds: Int) -> String {
        switch seconds {
        case 0: tr("settings.sshUntilLock")
        case -1: tr("settings.sshUntilQuit")
        default: tr("settings.sshForHours", count: seconds / 3600)
        }
    }

    static func label(seconds: Int) -> String {
        if seconds == 0 { return tr("settings.never") }
        if seconds % 3600 == 0 { return tr("settings.hours", count: seconds / 3600) }
        if seconds % 60 == 0 { return tr("settings.minutes", count: seconds / 60) }
        return tr("settings.seconds", count: seconds)
    }

    static func register() {
        UserDefaults.standard.register(defaults: [autoLock: 5 * 60, lockOnSleep: true, clipboard: 90, fillPasswords: true, websiteIcons: true, markdownNotes: true, holdOption: false, alwaysShow: false])
        UserDefaults.standard.register(defaults: [sshAgent: false, sshAsk: SshAsk.application.rawValue, sshRemember: 0, sshKeyNames: false])
        UserDefaults.standard.register(defaults: [cli: false, cliWrite: false, activity: false])
        shared.register(defaults: [requirePassword: requirePasswordOptions[0]])
    }

    static var requirePasswordSeconds: Int {
        let value = shared.integer(forKey: requirePassword)
        return requirePasswordOptions.contains(value) ? value : requirePasswordOptions[0]
    }

    static var autoLockSeconds: Int {
        let value = UserDefaults.standard.integer(forKey: autoLock)
        return autoLockOptions.contains(value) ? value : 5 * 60
    }

    static var clipboardSeconds: Int { UserDefaults.standard.integer(forKey: clipboard) }

    static var locksOnSleep: Bool { UserDefaults.standard.bool(forKey: lockOnSleep) }

    static var fillsPasswords: Bool { UserDefaults.standard.bool(forKey: fillPasswords) }

    static var showsWebsiteIcons: Bool { UserDefaults.standard.bool(forKey: websiteIcons) }

    static var holdsOptionToReveal: Bool { UserDefaults.standard.bool(forKey: holdOption) }

    static var alwaysShowsSecrets: Bool { UserDefaults.standard.bool(forKey: alwaysShow) }

    static var usesSshAgent: Bool { UserDefaults.standard.bool(forKey: sshAgent) }

    static var recordsActivity: Bool { UserDefaults.standard.bool(forKey: activity) }

    static var sshAskFor: SshAsk { SshAsk(rawValue: UserDefaults.standard.string(forKey: sshAsk) ?? "") ?? .application }

    static var sshRememberSeconds: Int {
        let value = UserDefaults.standard.integer(forKey: sshRemember)
        return sshRememberOptions.contains(value) ? value : 0
    }

    static var showsSshKeyNames: Bool { UserDefaults.standard.bool(forKey: sshKeyNames) }

    static var usesCli: Bool { UserDefaults.standard.bool(forKey: cli) }
    static var cliWrites: Bool { UserDefaults.standard.bool(forKey: cliWrite) }
}

struct Shortcut: Codable, Equatable {
    var keyCode: UInt32
    var modifiers: UInt32
    var key: String

    static let standard = ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 27, minorVersion: 0, patchVersion: 0))
        ? Shortcut(keyCode: UInt32(kVK_ANSI_Backslash), modifiers: UInt32(optionKey | cmdKey), key: "\\")
        : Shortcut(keyCode: UInt32(kVK_Space), modifiers: UInt32(shiftKey | cmdKey), key: "Space")

    var display: String {
        var text = ""
        if modifiers & UInt32(controlKey) != 0 { text += "⌃" }
        if modifiers & UInt32(optionKey) != 0 { text += "⌥" }
        if modifiers & UInt32(shiftKey) != 0 { text += "⇧" }
        if modifiers & UInt32(cmdKey) != 0 { text += "⌘" }
        return text + (keyCode == UInt32(kVK_Space) ? tr("shortcut.space") : key)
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
    @AppStorage(Preferences.markdownNotes) private var markdownNotes = true
    @AppStorage(Preferences.holdOption) private var holdOption = false
    @AppStorage(Preferences.alwaysShow) private var alwaysShow = false
    @AppStorage(Preferences.requirePassword, store: Preferences.shared) private var requirePassword = Preferences.requirePasswordOptions[0]
    @State private var launchAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginProblem: String?
    @State private var browsers = BrowserApprovals.all()
    @AppStorage(Preferences.sshAgent) private var sshAgent = false
    @AppStorage(Preferences.sshAsk) private var sshAsk = SshAsk.application
    @AppStorage(Preferences.sshRemember) private var sshRemember = 0
    @AppStorage(Preferences.sshKeyNames) private var sshKeyNames = false
    @AppStorage(Preferences.cli) private var cli = false
    @AppStorage(Preferences.cliWrite) private var cliWrite = false
    @AppStorage(Preferences.activity) private var recordActivity = false
    @State private var installShown = false
    @State private var activityShown = false

    var body: some View {
        TabView {
            generalTab.tabItem { Label(tr("settings.general"), systemImage: "gearshape") }
            securityTab.tabItem { Label(tr("settings.security"), systemImage: "lock") }
            if AutoFillSetup.available || !browsers.isEmpty {
                autoFillTab.tabItem { Label(tr("settings.autoFill"), systemImage: "text.cursor") }
            }
            developerTab.tabItem { Label(tr("settings.developer"), systemImage: "chevron.left.forwardslash.chevron.right") }
        }
        .modifier(TouchIDConfirmation(source: .settings))
        .onChange(of: autoLock) { _, seconds in model.engine.setIdle(seconds: UInt64(seconds)) }
        .onChange(of: fillPasswords) { _, on in model.fillPasswordsChanged(on) }
        .onChange(of: websiteIcons) { _, on in model.setWebsiteIcons(on) }
        .onChange(of: alwaysShow) { _, on in model.alwaysShowChanged(on) }
        .onChange(of: requirePassword) { _, seconds in model.engine.setRequirePassword(seconds: UInt64(max(seconds, 0))) }
        .onChange(of: sshAgent) { _, on in model.setSshAgent(on) }
        .onChange(of: recordActivity) { _, on in model.setRecordsActivity(on) }
        .onChange(of: sshAsk) { model.sshApprovals.clear() }
        .onChange(of: sshRemember) { model.sshApprovals.clear() }
        .onChange(of: cli) { _, on in model.setCliIntegration(on) }
        .onAppear { refreshLaunchAtLogin() }
    }

    private var generalTab: some View {
        Form {
            Section(tr("settings.general")) {
                Toggle(tr("settings.openAtLogin"), isOn: Binding(get: { launchAtLogin }, set: setLaunchAtLogin))
                Toggle(tr("settings.markdownNotes"), isOn: $markdownNotes)
                if let loginProblem {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(loginProblem).font(.callout).foregroundStyle(.secondary)
                        Button(tr("settings.openLoginItems")) { SMAppService.openSystemSettingsLoginItems() }
                            .buttonStyle(.link)
                    }
                }
                ForEach(HotKey.allCases, id: \.self) { key in
                    LabeledContent(key.label) {
                        ShortcutRecorder(shortcut: model.hotKeys[key], standard: key.standard) { model.setHotKey(key, $0) }
                    }
                    if let problem = model.hotKeyProblems[key] {
                        Text(problem).font(.callout).foregroundStyle(.red)
                    }
                }
            }
            Section(tr("settings.websiteIcons")) {
                Toggle(isOn: $websiteIcons) {
                    Text(tr("settings.showWebsiteIcons"))
                    Text(tr("settings.websiteIconsDetail"))
                }
                Button(tr("settings.clearIconCache")) { model.clearIconCache() }
            }
        }
        .formStyle(.grouped)
        .frame(width: 560)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var securityTab: some View {
        Form {
            Section(tr("settings.security")) {
                Picker(tr("settings.lockAfterIdle"), selection: $autoLock) {
                    ForEach(Preferences.autoLockOptions, id: \.self) { Text(Preferences.label(seconds: $0)).tag($0) }
                }
                Toggle(tr("settings.lockOnSleep"), isOn: $lockOnSleep)
                Picker(tr("settings.clearClipboard"), selection: $clipboard) {
                    ForEach(Preferences.clipboardOptions, id: \.self) { Text(Preferences.label(seconds: $0)).tag($0) }
                }
                touchId
                Toggle(tr("settings.holdOption"), isOn: $holdOption)
                Toggle(tr("settings.alwaysShow"), isOn: $alwaysShow)
            }
            if model.hardwareKeyAvailable {
                Section(tr("securityKey.title")) {
                    if model.screen.securityKey == nil || model.screen.securityKeyDue != nil {
                        Button(model.screen.securityKey == nil ? tr("securityKey.add") : tr("securityKey.renew")) {
                            model.enrollHardwareKey()
                        }
                        .disabled(!model.screen.securityKeyEnrollable || model.hardwareKeyPending)
                        if !model.screen.securityKeyEnrollable {
                            Text(tr("securityKey.needsPassword")).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    if model.screen.securityKey != nil {
                        Button(tr("securityKey.remove"), role: .destructive) { model.removeHardwareKey() }
                            .disabled(model.screen.state != .unlocked || model.hardwareKeyPending)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 560)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var autoFillTab: some View {
        Form {
            if AutoFillSetup.available {
                Section(tr("settings.autoFill")) {
                    Toggle(isOn: $fillPasswords) {
                        Text(tr("settings.fillPasswords"))
                        Text(tr("settings.fillPasswordsDetail"))
                    }
                    Button(tr("settings.openAutoFill")) { AutoFillSetup.openSettings() }
                }
            }
            if !browsers.isEmpty {
                Section {
                    ForEach(browsers, id: \.browser.key) { entry in
                        LabeledContent(entry.browser.name) {
                            HStack {
                                Text(entry.allowed ? tr("settings.browserAllowed") : tr("settings.browserDenied")).foregroundStyle(.secondary)
                                Button(tr("settings.removeBrowser")) {
                                    model.removeBrowser(entry.browser)
                                    browsers = BrowserApprovals.all()
                                }
                            }
                        }
                    }
                } header: {
                    Text(tr("settings.browsers"))
                } footer: {
                    Text(tr("settings.browsersDetail")).foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 560)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var developerTab: some View {
        Form {
            developer
            commandLine
        }
        .formStyle(.grouped)
        .frame(width: 560)
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var touchId: some View {
        if model.screen.touchId, let workspace = model.account.current {
            Toggle(isOn: Binding(
                get: { model.screen.quickUnlock },
                set: { model.changeTouchID($0, workspace: workspace, from: .settings) }
            )) {
                Text(tr("settings.touchIdWorkspace", ["workspace": model.workspaceName]))
                if let message = model.touchIDMessage {
                    Text(message)
                } else if case .saving = model.touchIDSetup.phase {
                    Text(tr("settings.touchIdSaving"))
                } else if !model.screen.quickUnlock && model.screen.state == .locked {
                    Text(tr("settings.touchIdUnlockFirst"))
                }
            }
            .disabled(model.touchIDSetup.target != nil || (!model.screen.quickUnlock && model.screen.state != .locked && model.screen.state != .unlocked))
            if model.screen.quickUnlock {
                Toggle(isOn: Binding(
                    get: { model.screen.macPassword },
                    set: { model.engine.setMacPassword(enabled: $0) }
                )) {
                    Text(tr("settings.macPassword"))
                    Text(tr("settings.macPasswordDetail"))
                }
                .disabled(model.screen.state != .unlocked)
                Picker(selection: $requirePassword) {
                    ForEach(Preferences.requirePasswordOptions, id: \.self) { Text(Preferences.requireLabel(seconds: $0)).tag($0) }
                } label: {
                    Text(tr("settings.requirePassword"))
                    Text(tr("settings.requirePasswordDetail"))
                }
            }
        }
    }

    private var developer: some View {
        Section {
            Toggle(tr("settings.sshAgent"), isOn: $sshAgent)
            Picker(tr("settings.sshAsk"), selection: $sshAsk) {
                Text(tr("settings.sshAskApplication")).tag(SshAsk.application)
                Text(tr("settings.sshAskSession")).tag(SshAsk.session)
                Text(tr("settings.sshAskRequest")).tag(SshAsk.request)
            }
            if sshAsk != .request {
                Picker(tr("settings.sshRemember"), selection: $sshRemember) {
                    ForEach(Preferences.sshRememberOptions, id: \.self) { Text(Preferences.rememberLabel(seconds: $0)).tag($0) }
                }
            }
            Toggle(tr("settings.sshKeyNames"), isOn: $sshKeyNames)
            if sshAgent, model.sshConfigProblem != nil {
                Text(tr("settings.sshConfigProblem", ["path": "~/.config/Vault/ssh/agent.toml"]))
                    .font(.callout)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(tr("settings.sshConfig"))
                HStack(alignment: .top) {
                    Text(SshAgent.config)
                        .font(.system(.callout, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(tr("copy")) {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(SshAgent.config, forType: .string)
                        model.say(tr("notice.copied"))
                    }
                }
            }
        } header: {
            Text(tr("settings.developer"))
        } footer: {
            Text(tr("settings.sshMaxTries")).foregroundStyle(.secondary)
        }
    }

    private var commandLine: some View {
        Section {
            Toggle(tr("settings.cli"), isOn: $cli)
            if cli {
                Toggle(tr("settings.cliWrite"), isOn: $cliWrite)
            }
            Button(tr("settings.cliInstall")) { installShown = true }
            Toggle(tr("settings.activity"), isOn: $recordActivity)
            if recordActivity {
                Button(tr("settings.activityShow")) { activityShown = true }
            }
        } footer: {
            Text(tr("settings.cliDetail") + " " + tr("settings.cliWriteDetail") + " " + tr("settings.activityDetail")).foregroundStyle(.secondary)
        }
        .sheet(isPresented: $installShown) { CliInstallSheet() }
        .sheet(isPresented: $activityShown) { ActivitySheet() }
    }

    private func setLaunchAtLogin(_ enabled: Bool) {
        do {
            if enabled { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            loginProblem = nil
        } catch {
            loginProblem = enabled
                ? tr("settings.loginAddFailed", ["reason": error.localizedDescription])
                : tr("settings.loginRemoveFailed", ["reason": error.localizedDescription])
        }
        refreshLaunchAtLogin()
    }

    private func refreshLaunchAtLogin() {
        let status = SMAppService.mainApp.status
        launchAtLogin = status == .enabled || status == .requiresApproval
        if status == .requiresApproval {
            loginProblem = tr("settings.loginNeedsApproval")
        }
    }
}

struct ShortcutRecorder: View {
    let shortcut: Shortcut?
    let standard: Shortcut?
    let change: (Shortcut?) -> Void
    @State private var recording = false
    @State private var monitor: Any?

    var body: some View {
        HStack(spacing: 8) {
            Button {
                recording ? stop() : start()
            } label: {
                Text(recording ? tr("settings.typeShortcut") : shortcut?.display ?? tr("settings.noShortcut"))
                    .frame(minWidth: 120)
            }
            .toolTip(recording ? tr("settings.shortcutHelp") : tr("settings.recordShortcut"))
            if shortcut != nil && !recording {
                Button(tr("settings.clear")) { change(nil) }
                    .buttonStyle(.link)
            }
            if let standard, shortcut != standard && !recording {
                Button(tr("settings.reset")) { change(standard) }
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
