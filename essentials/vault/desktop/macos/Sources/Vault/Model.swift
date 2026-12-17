import AppKit
import LocalAuthentication
import Observation
import Security
import SwiftUI
import VaultText
import VaultHardwareKey

@Observable
@MainActor
final class AppModel {
    let engine: Engine
    var biometrics: Bool
    var touchIDSetup = TouchIDSetup()
    let icons: WebsiteIcons
    private let bridge = Bridge()
    private let identities = CredentialIdentities()
    @ObservationIgnored private var workspaceIds: Set<String>?

    var account: AccountView
    var screen: ScreenView
    var vaultQuery = ""
    var vaultSearchPresented = false
    var quick: QuickView
    var watchtower: WatchtowerView
    var breachCheck: Bool
    var sort: ItemSort
    var watch: WatchFilter?
    var manage: ManageView?
    var creatingVault = false
    var vaultToDelete: VaultRemovalTarget?

    func deletionTarget(for vault: String) -> VaultRemovalTarget? {
        guard screen.state == .unlocked, let workspace = account.current,
              let row = screen.vaults.first(where: { $0.id == vault && $0.canDelete }) else { return nil }
        return VaultRemovalTarget(workspace: workspace, row: row)
    }

    func deleteVault(_ target: VaultRemovalTarget) {
        guard screen.state == .unlocked, account.current == target.workspace else { return }
        engine.deleteSharedVault(vault: target.row.id, version: target.row.version)
    }
    var editingVaultDetails = false
    var importing: ImportView?
    var importShown = false
    var exportShown = false
    var trash: TrashView?
    var history: HistoryView?
    var windows: [QuickItem] = []
    var moving: PendingMove?
    var picked: Set<ItemRef> = []
    var pendingBulk: PendingBulk?
    var tagging: [ItemRow]?
    var renamingTag: String?
    var deletingTag: String?
    @ObservationIgnored var dragged: (token: String, rows: [ItemRow])?
    @ObservationIgnored var reportedBulk: UInt32?
    var deletingPasskey: ItemView?
    var unsyncedShown = false
    var shortcutsShown = false
    var fingerprintWorkspace: String?
    var deletingItem = false
    var deletingWindowItem: ItemWindowKey?
    var commitSigningShown = false
    var notice: String?
    private(set) var hardwareKeyPending = false
    @ObservationIgnored private let hardwareAuthorization = HardwareAuthorization()
    var hardwareKeyAvailable: Bool { HardwareAuthorization.available }
    var canUnlockWithSecurityKey: Bool {
        hardwareKeyAvailable && screen.state == .locked && screen.securityKey != nil && screen.securityKeyDue == nil
    }
    var hotKeys: [HotKey: Shortcut]
    var hotKeyProblems: [HotKey: String] = [:]
    static weak var shared: AppModel?
    @ObservationIgnored private var editorExit = EditorExit()
    var discardEditorPrompt = false
    var signOutPrompt = false
    @ObservationIgnored private var pendingLink: (url: String, link: OtpAuth)?
    @ObservationIgnored private(set) var quickAccess: QuickAccess?
    @ObservationIgnored private var keys: HotKeys?
    @ObservationIgnored var openMain: OpenWindowAction?
    @ObservationIgnored private var generator: GeneratorPanel?
    @ObservationIgnored let largeTypePanel = LargeType()
    @ObservationIgnored var secretWanted: SecretRequest?
    @ObservationIgnored var held: HeldReveal?
    @ObservationIgnored var autoShown: Set<String> = []
    @ObservationIgnored var pendingItemLink: ItemLink?
    @ObservationIgnored var focusedWindow: ItemWindowKey?
    private var noticeSerial = 0
    @ObservationIgnored private var traced = ""
    @ObservationIgnored private var tracedProblem: String?
    @ObservationIgnored private var browserServer: BrowserServer?
    @ObservationIgnored private var integrationWorkspaces: Set<String> = []
    var sshConfigProblem: String?
    var requestWaiting: String?
    var activity: [ActivityEntry] = []
    @ObservationIgnored let sshApprovals = SshApprovals()
    @ObservationIgnored private(set) var sshAgent: SshAgentServer?
    @ObservationIgnored let cliSessions = CliSessions()
    @ObservationIgnored private(set) var cliServer: CliServer?

    init() {
        Preferences.register()
        icons = WebsiteIcons(enabled: Preferences.showsWebsiteIcons)
        engine = Self.makeEngine()
        engine.setIdle(seconds: UInt64(Preferences.autoLockSeconds))
        engine.setRequirePassword(seconds: UInt64(Preferences.requirePasswordSeconds))
        hotKeys = Dictionary(uniqueKeysWithValues: HotKey.allCases.compactMap { key in key.saved.map { (key, $0) } })
        biometrics = LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometricsOrWatch, error: nil)
        account = engine.account()
        screen = engine.screen()
        quick = engine.quick()
        watchtower = engine.watchtower()
        breachCheck = Self.loadBreachCheck()
        sort = Self.loadSort()
        engine.setBreachCheck(enabled: breachCheck)
        manage = engine.manage()
        importing = engine.importing()
        trash = engine.trash()
        history = engine.history()
        engine.sortItems(sort: sort)
        bridge.model = self
        Browsers.writeManifests()
        let browsers = BrowserServer(path: Browsers.socketPath, engine: engine, host: self)
        browsers.start()
        browserServer = browsers
        let agent = SshAgentServer(path: SshAgent.socketPath, engine: engine, host: self)
        if Preferences.usesSshAgent { agent.start() }
        sshAgent = agent
        let cli = CliServer(path: CliIntegration.socketPath, engine: engine, host: self, allowsSelf: CliIntegration.allowsSelf)
        if Preferences.usesCli { cli.start() }
        cliServer = cli
        engine.listen(listener: bridge)
        observe()
        quickAccess = QuickAccess(model: self)
        keys = HotKeys { [weak self] key in self?.hotKeyPressed(key) }
        for key in HotKey.allCases { applyHotKey(key) }
        Self.shared = self
        AppLanguage.apply(account)
        NSEvent.addLocalMonitorForEvents(matching: .flagsChanged) { [weak self] event in
            self?.modifiersChanged(event.modifierFlags)
            return event
        }
    }

    private static func makeEngine() -> Engine {
        #if VAULT_WALKTHROUGH
        if let engine = Walkthrough.engine() { return engine }
        #endif
        let dir = AutoFillSetup.dataDirectory()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let origin = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"]
        return Engine(config: Config(dataDir: dir.path, accessGroup: Self.accessGroup, origin: origin))
    }

    private static var accessGroup: String? {
        AutoFillSetup.entitlement("keychain-access-groups")?.first
    }

    func fillPasswordsChanged(_ on: Bool) {
        if on {
            say(tr("notice.autoFillOn"))
        } else {
            identities.clear()
        }
    }

    private func accountChanged() {
        AppLanguage.apply(account)
        switch account.phase {
        case .signedOut:
            signOutPrompt = false
            if workspaceIds != nil { icons.clear() }
            workspaceIds = nil
            identities.clear()
        case .ready:
            let ids = Set(account.workspaces.map(\.id))
            if workspaceIds != ids {
                workspaceIds = ids
                identities.keep(only: ids)
            }
        case .starting, .signingIn:
            break
        }
    }

    func setWebsiteIcons(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: Preferences.websiteIcons)
        icons.setEnabled(on)
    }

    func clearIconCache() {
        icons.clear()
        say(tr("notice.iconsCleared"))
    }

    func toggleQuickAccess() {
        quickAccess?.toggle()
    }

    func setHotKey(_ key: HotKey, _ shortcut: Shortcut?) {
        if let shortcut, hotKeys.contains(where: { $0.key != key && $0.value.keyCode == shortcut.keyCode && $0.value.modifiers == shortcut.modifiers }) {
            NSSound.beep()
            return
        }
        key.save(shortcut)
        hotKeys[key] = shortcut
        applyHotKey(key)
    }

    private func applyHotKey(_ key: HotKey) {
        let shortcut = hotKeys[key]
        hotKeyProblems[key] = keys?.register(key, shortcut) == false
            ? tr("notice.hotKeyRefused", ["shortcut": shortcut?.display ?? ""])
            : nil
    }

    private(set) var allowsAutomaticTouchId = true
    var canLockAll: Bool { !account.unlockedWorkspaces.isEmpty }

    func lockAll() {
        guard canLockAll else { return }
        allowsAutomaticTouchId = false
        lockNow()
    }

    private func lockNow() {
        vaultToDelete = nil
        hardwareAuthorization.cancel()
        engine.lock()
        RequestPrompt.denyPending()
        refresh()
    }

    func enrollHardwareKey(window: NSWindow? = nil) {
        guard hardwareKeyAvailable, !hardwareKeyPending, screen.state == .unlocked,
              screen.securityKeyEnrollable, let workspace = account.current, let window = window ?? NSApp.keyWindow else { return }
        let generation = engine.accessGeneration()
        let existing = screen.securityKey
        hardwareKeyPending = true
        Task { @MainActor in
            defer { hardwareKeyPending = false }
            do {
                let proof: (id: Data, salt: Data, prf: Data)
                if let existing {
                    proof = (existing.id, existing.salt, try await hardwareAuthorization.assert(id: existing.id, salt: existing.salt, window: window))
                } else {
                    proof = try await hardwareAuthorization.register(window: window)
                }
                var bytes = proof.prf
                defer { bytes.resetBytes(in: 0..<bytes.count) }
                guard account.current == workspace, engine.accessIsCurrent(generation: generation), screen.state == .unlocked else { return }
                engine.enrollSecurityKey(workspace: workspace, generation: generation, credential: SecurityKeyCredential(id: proof.id, salt: proof.salt), prf: bytes)
            } catch {
                if !HardwareAuthorization.cancelled(error) { say(tr("securityKey.failed")) }
            }
        }
    }

    func removeHardwareKey() {
        guard !hardwareKeyPending, screen.state == .unlocked, let workspace = account.current else { return }
        engine.removeSecurityKey(workspace: workspace, generation: engine.accessGeneration())
    }

    @discardableResult
    func unlockWithHardwareKey(
        window: NSWindow? = nil,
        stillCurrent: @escaping @MainActor () -> Bool = { true },
        completion: RequestUnlockCompletion? = nil,
        cancelled: @escaping @MainActor () -> Void = {}
    ) -> Bool {
        guard canUnlockWithSecurityKey, !hardwareKeyPending, let workspace = account.current,
              let credential = screen.securityKey, let window = window ?? NSApp.keyWindow else { return false }
        let generation = engine.accessGeneration()
        hardwareKeyPending = true
        Task { @MainActor in
            defer { hardwareKeyPending = false }
            do {
                var proof = try await hardwareAuthorization.assert(id: credential.id, salt: credential.salt, window: window)
                defer { proof.resetBytes(in: 0..<proof.count) }
                guard stillCurrent(), account.current == workspace, engine.accessIsCurrent(generation: generation), screen.state == .locked else {
                    cancelled()
                    return
                }
                engine.unlockSecurityKey(workspace: workspace, generation: generation, id: credential.id, prf: proof, completion: completion)
            } catch {
                if stillCurrent() && !HardwareAuthorization.cancelled(error) { say(tr("securityKey.failed")) }
                cancelled()
            }
        }
        return true
    }

    func hotKeyPressed(_ key: HotKey) {
        Log.info("hot key \(key)")
        switch key {
        case .quickAccess: toggleQuickAccess()
        case .lock: lockAll()
        case .showVault: showMain()
        }
    }

    func menuShortcut(_ key: HotKey) -> KeyboardShortcut? {
        guard hotKeyProblems[key] == nil, let shortcut = hotKeys[key], let equivalent = shortcut.equivalent else { return nil }
        return KeyboardShortcut(equivalent, modifiers: shortcut.eventModifiers)
    }

    func open(_ url: URL) {
        if let link = ItemLink(url: url) {
            pendingItemLink = link
            showMain()
            openPendingItemLink()
            return
        }
        guard url.scheme?.lowercased() == "otpauth" else { return }
        showMain()
        do {
            pendingLink = (url.absoluteString, try parseOtpauth(url: url.absoluteString))
            prefillPending()
            if pendingLink != nil { say(tr("notice.unlockForCode", ["account": pendingLink?.link.issuer ?? tr("notice.thisAccount")])) }
        } catch let error as OtpAuthError {
            say(shown(error.message))
        } catch {
            say(error.localizedDescription)
        }
    }

    private func prefillPending() {
        guard let pending = pendingLink, account.phase == .ready, screen.state == .unlocked, screen.editor == nil else { return }
        pendingLink = nil
        guard let vault = screen.addsTo ?? screen.vaults.first(where: \.editable)?.id else {
            say(tr("notice.noWritableVault", ["workspace": workspaceName]))
            return
        }
        if screen.scope == nil, vault != screen.selected { engine.selectVault(id: vault) }
        engine.newItemFrom(draft: Draft(
            title: pending.link.issuer, kind: .login, itemType: "", username: pending.link.account, password: "", url: "", urlFill: "",
            urls: [], totp: pending.url, sections: [], notes: "", tags: [], favorite: false
        ))
    }

    func noteEditorChange(_ dirty: Bool) {
        if screen.editor != nil { editorExit.dirty = dirty }
    }

    func closeEditor() {
        leaveEditor {}
    }

    func searchVault(_ text: String) {
        vaultQuery = text
        engine.search(query: text)
    }

    func clearVaultSearch() {
        vaultSearchPresented = false
        if !vaultQuery.isEmpty || !screen.query.isEmpty { searchVault("") }
    }

    func changeWorkspace(to id: String, then: @escaping () -> Void = {}) {
        guard account.current != id else { return then() }
        leaveEditor { [weak self] in
            self?.clearVaultSearch()
            self?.engine.selectWorkspace(id: id)
            then()
        }
    }

    private func leaveEditor(then: @escaping () -> Void) {
        guard let editor = screen.editor else { return then() }
        switch editorExit.request(saving: editor.saving, after: then) {
        case .leave:
            engine.cancelEdit()
            then()
        case .ask:
            if !discardEditorPrompt {
                quickAccess?.hide()
                showMain()
                discardEditorPrompt = true
            }
        case .wait:
            break
        }
    }

    func keepEditor() {
        editorExit.keepEditing()
        discardEditorPrompt = false
    }

    func discardEditor() {
        discardEditorPrompt = false
        guard let action = editorExit.discard(), screen.editor?.saving == false else { return }
        engine.cancelEdit()
        action()
    }

    var canRequestSignOut: Bool { account.phase == .ready && screen.editor == nil }

    func requestSignOut() {
        guard canRequestSignOut else { return }
        showMain()
        signOutPrompt = true
    }

    func confirmSignOut() {
        guard canRequestSignOut else { return }
        engine.signOut()
    }

    var ownFingerprint: String? {
        guard account.phase == .ready, account.current != nil, screen.state == .unlocked else { return nil }
        return screen.ownFingerprint
    }

    var shownFingerprint: String? {
        guard let workspace = fingerprintWorkspace, workspace == account.current else { return nil }
        return ownFingerprint
    }

    func showOwnFingerprint() {
        guard ownFingerprint != nil, let workspace = account.current else { return }
        showMain()
        fingerprintWorkspace = workspace
    }

    func showMain() {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        if let window = mainWindow.flatMap({ $0.isVisible || $0.isMiniaturized ? $0 : nil }) {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
        } else {
            openMain?(id: "main")
        }
    }

    func showGenerator() {
        let generator = self.generator ?? GeneratorPanel(model: self)
        self.generator = generator
        generator.show()
    }

    func copy(_ field: Field) {
        guard screen.state == .unlocked, let item = screen.item else { return }
        engine.copy(vault: item.vault, item: item.id, field: field)
    }

    func largeType() {
        guard screen.state == .unlocked, let item = screen.item, item.hasPassword else { return }
        largeType(.password, label: tr("item.password"), of: item, in: .main)
    }

    var workspaceName: String {
        account.workspaces.first { $0.id == account.current }?.name ?? ""
    }

    var canAddItem: Bool {
        screen.editor == nil && screen.addsTo != nil
    }

    var canManage: Bool { canManage(vault: screen.selected) }

    func canManage(vault: String?) -> Bool {
        screen.state == .unlocked && screen.vaults.first { $0.id == vault }?.status == .open
    }

    func openVaultAccess(vault: String?) {
        guard let vault, canManage(vault: vault) else { return }
        editingVaultDetails = false
        engine.manageVault(vault: vault)
    }

    private func trace() {
        let line = "account \(account.phase) screen \(screen.state) item \(screen.item != nil) editor \(screen.editor != nil) manage \(manage != nil) import \(importing != nil) deleted \(trash != nil) history \(history != nil) watchtower \(watch?.rawValue ?? "-") scope \(screen.scope?.kind ?? "-")"
        if line != traced {
            traced = line
            Log.info(line)
        }
        let problem = screen.editor?.problem
        if problem != tracedProblem {
            tracedProblem = problem
            if let problem { Log.error("editor: \(problem)") }
        }
    }

    func refresh() {
        let account = engine.account()
        if self.account != account {
            if self.account.current != account.current {
                hardwareAuthorization.cancel()
                if touchIDSetup.target == nil { touchIDSetup.finish() }
                vaultQuery = ""
                vaultSearchPresented = false
            }
            self.account = account
            accountChanged()
        }
        let screen = engine.screen()
        if screen.state != .unlocked {
            vaultQuery = ""
            vaultSearchPresented = false
        }
        if self.screen != screen { self.screen = screen }
        if let target = touchIDSetup.target {
            touchIDSetup.validate(workspace: account.current, current: engine.accessIsCurrent(generation: target.generation),
                                  unlocked: screen.state == .unlocked)
            if touchIDSetup.status == .interrupted, let message = touchIDMessage { say(message) }
        }
        if fingerprintWorkspace != nil && shownFingerprint == nil { fingerprintWorkspace = nil }
        if screen.editor == nil {
            editorExit = EditorExit()
            discardEditorPrompt = false
        }
        if screen.state != .unlocked { largeTypePanel.close() }
        let unlocked = Set(account.unlockedWorkspaces)
        let previous = integrationWorkspaces
        integrationWorkspaces = unlocked
        if !previous.isSubset(of: unlocked) {
            // The browser's lock event and the local approval stores are still global.
            // Revoke on real session loss, never simply because the sidebar changed.
            RequestPrompt.denyPending()
            browserServer?.broadcast(["type": "locked"])
            sshApprovals.locked()
            cliSessions.clear()
        } else if previous.isEmpty && !unlocked.isEmpty {
            allowsAutomaticTouchId = true
            browserServer?.broadcast(["type": "unlocked"])
        }
        finishBulk()
        let windows = engine.windows()
        if self.windows != windows { self.windows = windows }
        deliverSecret()
        showAlways()
        let quick = engine.quick()
        if self.quick != quick { self.quick = quick }
        let watchtower = engine.watchtower()
        if self.watchtower != watchtower { self.watchtower = watchtower }
        let manage = engine.manage()
        if self.manage != manage { self.manage = manage }
        let importing = engine.importing()
        if self.importing != importing { self.importing = importing }
        let trash = engine.trash()
        if self.trash != trash { self.trash = trash }
        let history = engine.history()
        if self.history != history { self.history = history }
        trace()
        if let text = engine.takeNotice() { say(shown(text)) }
        let sets = engine.takeIdentities()
        if !sets.isEmpty { identities.received(sets) }
        prefillPending()
        openPendingItemLink()
    }

    func removeBrowser(_ browser: Browsers.Known) {
        browserServer?.revoke(browser.key)
        BrowserApprovals.forget(browser.key)
    }

    func copied(_ text: String) {
        let seconds = Preferences.clipboardSeconds
        Clipboard.write(text, clearAfter: seconds)
        if quickAccess?.copied(seconds: seconds) == true { return }
        say(seconds > 0 ? tr("notice.copiedClears", ["time": Duration.seconds(seconds).formatted(.units(allowed: [.minutes, .seconds], width: .wide).locale(Language.shared.locale))]) : tr("notice.copied"))
    }

    func say(_ text: String) {
        quickAccess?.tell(text)
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = text }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(5))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    private func observe() {
        let lock: @Sendable (Notification) -> Void = { [weak self] _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.lockNow() } }
        }
        let sleep: @Sendable (Notification) -> Void = { [weak self] _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { if Preferences.locksOnSleep { self?.lockNow() } } }
        }
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification] {
            workspace.addObserver(forName: name, object: nil, queue: .main, using: sleep)
        }
        workspace.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: .main, using: lock)
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main, using: sleep)
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.engine.wake()
                self?.identities.resume()
            }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.modifiersChanged([]) }
        }
        PasskeyOutbox.listen()
    }
}

final class Bridge: Listener, @unchecked Sendable {
    weak var model: AppModel?

    func changed() {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.refresh() }
        }
    }

    func clipboard(text: String, generation: UInt64) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let model = self?.model, model.engine.accessIsCurrent(generation: generation) else { return }
                model.copied(text)
            }
        }
    }
}

@MainActor
enum Clipboard {
    private static let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
    private static let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
    private static var written: Int?

    static func write(_ text: String, clearAfter seconds: Int) {
        let board = NSPasteboard.general
        board.declareTypes([.string, concealed, transient], owner: nil)
        board.setString(text, forType: .string)
        board.setData(Data(), forType: concealed)
        board.setData(Data(), forType: transient)
        let count = board.changeCount
        guard seconds > 0 else {
            written = nil
            return
        }
        written = count
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            if written == count { clear() }
        }
    }

    static func clear() {
        guard let count = written else { return }
        written = nil
        if NSPasteboard.general.changeCount == count { NSPasteboard.general.clearContents() }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            .sRGB,
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

func formatFingerprint(_ value: String) -> String {
    stride(from: 0, to: value.count, by: 4).map { start in
        let from = value.index(value.startIndex, offsetBy: start)
        return String(value[from..<(value.index(from, offsetBy: 4, limitedBy: value.endIndex) ?? value.endIndex)])
    }.joined(separator: " ")
}
