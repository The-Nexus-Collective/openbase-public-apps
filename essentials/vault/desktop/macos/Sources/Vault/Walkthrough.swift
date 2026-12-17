#if VAULT_WALKTHROUGH
import AppKit
import Carbon.HIToolbox
import CoreImage.CIFilterBuiltins
import SwiftUI
import VaultText

@MainActor
enum Walkthrough {
    static let password = "walkthrough-master"
    private static var started = false
    private static var steps = 0
    private static var pastedIssuer: String?
    private static var agentReply: Data?
    static var sshApproval: Bool?
    static let agentSocket = FileManager.default.temporaryDirectory.appendingPathComponent("vault-agent-\(getpid())/agent.sock").path
    static var cliApproval: Bool?
    static var agentConfig: String?
    static let cliSocket = FileManager.default.temporaryDirectory.appendingPathComponent("vault-agent-\(getpid())/cli.sock").path
    private static var cliReply: [String: Any]?

    static var active: Bool { ProcessInfo.processInfo.environment["VAULT_WALKTHROUGH"] == "1" }

    static func engine() -> Engine? {
        guard active else { return nil }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("vault-walkthrough-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        log("data in \(dir.path)")
        return Engine.walkthrough(dataDir: dir.path)
    }

    static func start(model: AppModel, openSettings: OpenSettingsAction) {
        guard active, !started else { return }
        started = true
        let began = Date()
        Task { @MainActor in
            await run(model, openSettings)
            log("passed \(steps) steps in \(Int(Date().timeIntervalSince(began))) s")
            exit(0)
        }
    }

    private static func log(_ line: String) {
        FileHandle.standardOutput.write(Data("walkthrough: \(line)\n".utf8))
    }

    private static var lastSeen: String?

    private static func seen(_ titles: [String]) -> [String] {
        let line = titles.joined(separator: ", ")
        if line != lastSeen {
            lastSeen = line
            log("  saw [\(line)]")
        }
        return titles
    }

    private static func fail(_ model: AppModel, _ why: String) -> Never {
        log("FAILED: \(why) (screen \(model.screen.state), phase \(model.account.phase))")
        exit(1)
    }

    private static func settled(_ check: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(20)
        while !check() {
            if Date() > deadline { return false }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return true
    }

    private static let shots: Set<String> = [
        "open GitHub", "item Cloud Console", "edit Issue Tracker", "edit Issue Tracker with every field type", "new item", "vault settings", "item history", "import sheet",
        "keyboard shortcuts", "Large Type", "Recently Deleted", "watchtower passkey issues", "password generator PIN", "settings",
        "Lock hot key", "Quick Access with recent items", "Quick Access: Tab shows the detail row",
        "a request while locked shows the unlock prompt, not the main window",
    ]

    private static func shoot(_ name: String) {
        guard let directory = ProcessInfo.processInfo.environment["VAULT_WALKTHROUGH_SHOTS"] else { return }
        try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        let slug = name.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "-" }.reduce("") { $0 + String($1) }
        let windows = NSApp.windows.filter { $0.isVisible && $0.frame.width > 80 && $0.frame.height > 80 }
        for (index, window) in windows.enumerated() {
            guard let view = window.contentView?.superview ?? window.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
            view.cacheDisplay(in: view.bounds, to: rep)
            guard let png = rep.representation(using: .png, properties: [:]) else { continue }
            try? png.write(to: URL(fileURLWithPath: "\(directory)/\(String(format: "%03d", steps))-\(index)-\(slug).png"))
        }
    }

    private static func step(_ model: AppModel, _ name: String, until done: () -> Bool, _ action: () -> Void) async {
        steps += 1
        log("\(steps). \(name)")
        action()
        if !(await settled(done)) { fail(model, "\(name) did not finish") }
        if shots.contains(name) { shoot(name) }
        try? await Task.sleep(for: .milliseconds(150))
    }

    private static func editorCompleteness(_ model: AppModel, tracker: ItemRow) async {
        guard EditorFieldIdentity.verifiesIndependentReveal() else {
            fail(model, "editor reveal did not stay with its field")
        }
        await step(model, "edit Issue Tracker again", until: { model.screen.editor?.item == tracker.id }) {
            model.engine.editItem(vault: tracker.vault, item: tracker.id)
        }
        let samples = [
            "password": "Kz8-Pw4-Lm2-Qx7",
            "url": "https://help.example.com",
            "email": "help@example.com",
            "phone": "+47 22 33 44 55",
            "date": IsoDay.text(Date().addingTimeInterval(10 * 86_400)),
            "otp": "otpauth://totp/Tracker:walker?secret=JBSWY3DPEHPK3PXP&issuer=Tracker",
            "securityAnswer": "violet-harbour-lantern",
            "address": "Storgata 1\n0155 Oslo",
            "signIn": tracker.id,
        ]
        let kinds = TypedField.allCases.map(\.kind)
        let moved = Array(kinds.dropFirst()) + [kinds[0]]
        await step(model, "save another website, a field of every type moved by drag, a date with an expiry alert, and a suggested tag", until: {
            guard let item = model.screen.item, model.screen.editor == nil, item.id == tracker.id else { return false }
            let fields = item.sections.last?.fields ?? []
            return item.links.map(\.url).contains("https://status.example.com") && fields.map(\.kind) == moved
                && fields.first { $0.kind == "otp" }?.oneTime != nil && model.watchtower.expiring.contains { $0.id == tracker.id } && item.tags.contains("tracker") && item.tags.contains { $0.caseInsensitiveCompare("work") == .orderedSame }
        }) {
            guard var draft = model.screen.editor?.draft else { return }
            draft.urls.append(LinkDraft(label: "Status", url: "https://status.example.com", origin: nil, fill: "host"))
            draft.sections.append(SectionDraft(
                title: "Support",
                fields: TypedField.allCases.map { FieldDraft(label: $0.name, value: samples[$0.kind] ?? "", concealed: $0.concealed, origin: nil, kind: $0.kind, id: "", expiryAlert: $0.kind == "date") },
                origin: nil
            ))
            _ = draft.moveField(section: draft.sections.count - 1, from: 0, to: kinds.count - 1)
            let suggested = tagSuggestions(for: "WO", known: model.screen.tags.map(\.name), taken: draft.tags).first ?? ""
            model.engine.saveItem(draft: draft.addingTags(from: "tracker, \(suggested)"))
        }
        await step(model, "paste a one-time password QR code from the clipboard", until: { pastedIssuer == "Tracker" }) {
            pastedIssuer = nil
            copyQrCode(samples["otp"] ?? "")
            Task { @MainActor in
                if case .found(_, let link) = await ScreenScan.clipboardCode() { pastedIssuer = link.issuer }
            }
        }
    }

    private static func copyQrCode(_ text: String) {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        guard let code = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)) else { return }
        let framed = code.composited(over: CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -64, dy: -64)))
        guard let image = CIContext().createCGImage(framed, from: framed.extent) else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.writeObjects([NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))])
    }

    private static func panels() -> [NSWindow] {
        NSApp.windows.filter { $0 is QuickPanel && $0.isVisible }
    }

    private static func itemWindows() -> [NSWindow] {
        NSApp.windows.filter { $0.identifier?.rawValue.hasPrefix(ItemWindowKey.scene) == true && $0.isVisible }
    }

    private static func setPreference(_ key: String, _ on: Bool) {
        UserDefaults.standard.set(on, forKey: key)
    }

    private static func detailPolish(_ model: AppModel) async -> ItemView {
        let notes = NoteMarkdown.blocks("# Wi-Fi\nThe **router** is in the _hall_.\nSecond line\n\n- one\n  - two\n3. three\n> quoted\n\n---\n\n```\nlet x = 1\n```\n    indented")
        let expected: [NoteBlock] = [
            .heading(1, "Wi-Fi"), .paragraph("The **router** is in the _hall_.\nSecond line"), .bullet(0, "one"), .bullet(1, "two"),
            .numbered(0, "3", "three"), .quote("quoted"), .rule, .code("let x = 1"), .code("indented"),
        ]
        await step(model, "Markdown notes: blocks", until: { notes == expected }) { log("notes: \(notes)") }
        await step(model, "Markdown notes: bold and a bare link", until: {
            let styled = NoteMarkdown.inline("**Router** at https://192.168.1.1/admin")
            return String(styled.characters) == "Router at https://192.168.1.1/admin" && styled.runs.contains { $0.link?.absoluteString == "https://192.168.1.1/admin" }
                && styled.runs.contains { $0.inlinePresentationIntent == .stronglyEmphasized }
        }) {}

        let vault = { (name: String) in model.screen.vaults.first { $0.name == name } }
        guard let personal = vault("Personal"), let work = vault("Work") else { fail(model, "the seeded vaults are missing") }
        await step(model, "vault Personal for detail polish", until: { model.screen.selected == personal.id && model.watch == nil }) { model.selectSidebar(personal.id) }
        guard let github = model.screen.items.first(where: { $0.title == "GitHub" }) else { fail(model, "Personal lacks GitHub") }
        await step(model, "open GitHub", until: { model.screen.item?.id == github.id && model.screen.item?.oneTime != nil }) {
            model.engine.openItem(vault: github.vault, item: github.id)
        }
        guard let item = model.screen.item, let username = item.username else { fail(model, "GitHub has no username") }
        await step(model, "Large Type for the username keeps the screen awake", until: { !panels().isEmpty && model.largeTypePanel.keepsAwake }) {
            model.largeType(text: username, label: tr("item.username"))
        }
        await step(model, "close Large Type and let the screen sleep", until: { panels().isEmpty && !model.largeTypePanel.keepsAwake }) { panels().forEach { $0.close() } }
        await step(model, "Large Type for the one-time code", until: { !panels().isEmpty }) {
            model.largeType(.totp, label: tr("item.oneTimeCode"), of: item, in: .main)
        }
        await step(model, "close the one-time code", until: { panels().isEmpty }) { panels().forEach { $0.close() } }
        await step(model, "Large Type for the password conceals it again", until: { !panels().isEmpty && model.screen.item?.password == nil && model.secretWanted == nil }) {
            model.largeType(.password, label: tr("item.password"), of: item, in: .main)
        }
        await step(model, "close the password", until: { panels().isEmpty }) { panels().forEach { $0.close() } }

        guard let main = model.mainWindow else { fail(model, "no main window") }
        main.makeKeyAndOrderFront(nil)
        await step(model, "Option does nothing while the setting is off", until: { model.held == nil && model.screen.item?.password == nil }) {
            model.modifiersChanged(.option)
        }
        model.modifiersChanged([])
        setPreference(Preferences.holdOption, true)
        await step(model, "hold Option reveals the password", until: { model.screen.item?.password != nil && model.held != nil }) { model.modifiersChanged(.option) }
        await step(model, "release Option conceals it", until: { model.screen.item?.password == nil && model.held == nil }) { model.modifiersChanged([]) }
        await step(model, "Option with Command does not reveal", until: { model.held == nil && model.screen.item?.password == nil }) {
            model.modifiersChanged([.option, .command])
        }
        await step(model, "keyboard shortcuts list hold Option", until: { model.shortcutsShown }) { model.showShortcuts() }
        await step(model, "close keyboard shortcuts after hold Option", until: { !model.shortcutsShown }) { model.shortcutsShown = false }
        setPreference(Preferences.holdOption, false)

        setPreference(Preferences.alwaysShow, true)
        await step(model, "Always show passwords reveals the open item", until: { model.screen.item?.password != nil }) { model.alwaysShowChanged(true) }
        await step(model, "hold Option conceals while always shown", until: { model.screen.item?.password == nil }) {
            setPreference(Preferences.holdOption, true)
            model.modifiersChanged(.option)
        }
        await step(model, "release Option shows again", until: { model.screen.item?.password != nil }) { model.modifiersChanged([]) }
        setPreference(Preferences.holdOption, false)
        await step(model, "vault Work while always shown", until: { model.screen.selected == work.id }) { model.selectSidebar(work.id) }
        guard let console = model.screen.items.first(where: { $0.title == "Cloud Console" }) else { fail(model, "Work lacks Cloud Console") }
        await step(model, "another item opens with its secrets shown", until: {
            model.screen.item?.id == console.id && model.screen.item.map { item in !item.secretFields.isEmpty && item.secretFields.allSatisfy { item.value(of: $0) != nil } } == true
        }) {
            model.engine.openItem(vault: console.vault, item: console.id)
        }
        setPreference(Preferences.alwaysShow, false)
        await step(model, "Always show passwords off conceals them", until: { model.screen.item?.anySecretShown == false }) { model.alwaysShowChanged(false) }

        let wifis = ItemScope.category(name: "Wireless Router")
        await step(model, "category Wi-Fi for the QR code", until: { model.screen.scope == wifis && model.screen.items.contains { $0.title == "Office Wi-Fi" } }) {
            model.selectSidebar(wifis.sidebarTag)
        }
        guard let office = model.screen.items.first(where: { $0.title == "Office Wi-Fi" }) else { fail(model, "Office Wi-Fi is not listed") }
        await step(model, "open Office Wi-Fi", until: { model.screen.item?.id == office.id && model.screen.item?.wifi?.network == "Walker Office" }) {
            model.engine.openItem(vault: office.vault, item: office.id)
        }
        guard let wifiItem = model.screen.item, let wifi = wifiItem.wifi, let secret = wifi.password else { fail(model, "Office Wi-Fi has no QR code fields") }
        var payload = ""
        await step(model, "Wi-Fi QR code with the network password, concealed again", until: {
            payload == "WIFI:T:WPA;S:Walker Office;P:Office-WiFi-2026;;" && model.screen.item?.value(of: secret) == nil && model.secretWanted == nil
        }) {
            model.withSecret(secret, of: wifiItem, in: .main) { password in payload = wifiQr(network: wifi.network, security: wifi.security, password: password) }
        }
        guard WifiCode(network: wifi.network, payload: payload).png != nil else { fail(model, "the Wi-Fi QR code did not render") }

        let board = { NSPasteboard.general.string(forType: .string) ?? "" }
        await step(model, "Copy Private Link", until: { board().hasPrefix("vault://open?") && model.notice?.hasPrefix("Private link copied") == true }) {
            model.copyLink(vault: office.vault, item: office.id)
        }
        guard let copied = URL(string: board()), let parsed = ItemLink(url: copied), parsed.vault == office.vault, parsed.item == office.id,
              parsed.workspace == model.account.current, !board().contains("Office"), !board().contains("Walker")
        else { fail(model, "the private link is not opaque IDs only") }
        await step(model, "vault Personal before the link", until: { model.screen.selected == personal.id && model.screen.item == nil }) { model.selectSidebar(personal.id) }
        await step(model, "the private link opens the item", until: { model.screen.item?.id == office.id && model.screen.selected == office.vault && model.screen.scope == nil }) {
            model.open(copied)
        }
        guard let missing = ItemLink(workspace: parsed.workspace, vault: office.vault, item: "missing-item").url else { fail(model, "no link") }
        await step(model, "a link to a missing item says so", until: { model.notice?.hasPrefix("Vault can't find the linked item") == true }) {
            model.notice = nil
            model.open(missing)
        }
        await step(model, "a link to another workspace says so", until: { model.notice?.hasPrefix("Vault can't find the linked item") == true && model.pendingItemLink == nil }) {
            model.notice = nil
            if let other = ItemLink(workspace: "no-such-workspace", vault: office.vault, item: office.id).url { model.open(other) }
        }

        await step(model, "Open in New Window", until: { model.windows.map(\.item.id) == [office.id] && itemWindows().count == 1 }) {
            model.openItemWindow(vault: office.vault, item: office.id)
        }
        guard let window = model.windows.first else { fail(model, "no item window") }
        let host = ItemHost.window(window.workspace)
        await step(model, "keyboard commands target the active item window", until: {
            let target = model.keyItem(in: NSApp.keyWindow)
            return target?.0 == host && target?.1.id == office.id
        }) { itemWindows().first?.makeKeyAndOrderFront(nil) }
        let shownInWindow = { model.windows.first?.item.value(of: secret) }
        await step(model, "reveal in the window leaves the main item concealed", until: { shownInWindow() == "Office-WiFi-2026" && model.screen.item?.value(of: secret) == nil }) {
            model.reveal(secret, true, of: window.item, in: host)
        }
        await step(model, "copy from the window", until: { model.notice?.hasPrefix("Copied") == true }) {
            model.notice = nil
            model.copyField(secret, of: window.item, in: host)
        }
        await step(model, "the same item opens the same window", until: { model.windows.count == 1 && itemWindows().count == 1 }) {
            model.openItemWindow(vault: office.vault, item: office.id)
        }
        await step(model, "close the item window", until: { model.windows.isEmpty && itemWindows().isEmpty }) { itemWindows().forEach { $0.close() } }
        await step(model, "Command-O on the open item", until: { model.windows.map(\.item.id) == [office.id] && itemWindows().count == 1 }) {
            model.openItemWindow(vault: office.vault, item: office.id)
        }
        await step(model, "close it again", until: { model.windows.isEmpty && itemWindows().isEmpty }) { itemWindows().forEach { $0.close() } }
        return wifiItem
    }

    private static func run(_ model: AppModel, _ openSettings: OpenSettingsAction) async {
        guard RequestQueue<String>.verifiesOrder() else { fail(model, "approval queue did not retain both requests") }
        var folds = VaultSidebarFolds("")
        folds.toggle(.vaults)
        folds.toggle(.tags)
        let stored = VaultSidebarFolds(folds.stored)
        guard stored.visibleSelection("vault", in: .vaults) == nil,
              stored.visibleSelection("tag", in: .tags) == nil,
              stored.visibleSelection("category", in: .categories) == "category",
              stored.visibleSelection("archive", in: nil) == "archive" else {
            fail(model, "folded sections did not hide only their own rows")
        }
        folds.toggle(.vaults)
        guard folds.visibleSelection("vault", in: .vaults) == "vault", folds.isFolded(.tags) else {
            fail(model, "opening Vaults disturbed the stored Tags section")
        }
        let ready = await settled { model.account.phase == .ready && model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 }
        if !ready { fail(model, "the seeded workspace did not open") }
        log("unlocked with \(model.screen.vaults.map(\.name).joined(separator: ", "))")

        var total = 0
        for vault in model.screen.vaults {
            await step(model, "vault \(vault.name)", until: { model.screen.selected == vault.id && model.watch == nil && model.trash == nil }) {
                model.selectSidebar(vault.id)
            }
            total += model.screen.items.count
            for row in model.screen.items {
                await step(model, "item \(row.title)", until: { model.screen.item?.id == row.id }) {
                    model.engine.openItem(vault: row.vault, item: row.id)
                }
            }
        }

        if !model.breachCheck { model.setBreachCheck(true) }
        let checked = await settled { model.watchtower.breachCheck && model.watchtower.checking == 0 && !model.watchtower.breached.isEmpty }
        if !checked { fail(model, "the breach check did not finish") }
        let titles = { (rows: [WatchRow]) in rows.map(\.title) }
        await step(model, "watchtower passkey issues", until: {
            titles(model.watchtower.passkeyAvailable).contains("Cloud Console") && titles(model.watchtower.sharedAfterRemoval).contains("GitHub")
                && titles(model.watchtower.weakBesidePasskey).contains("GitHub")
        }) {
            log("passkey issues: \(titles(model.watchtower.passkeyAvailable)) \(titles(model.watchtower.sharedAfterRemoval)) \(titles(model.watchtower.weakBesidePasskey))")
        }
        await step(model, "watchtower second round issues", until: {
            titles(model.watchtower.twoFactorAvailable).contains("Cloud Console") && titles(model.watchtower.expired).contains("Cloud Console")
                && titles(model.watchtower.expiring).contains("Passport") && titles(model.watchtower.duplicates).contains("Issue Tracker")
        }) {
            log("second round: \(titles(model.watchtower.twoFactorAvailable)) \(titles(model.watchtower.expired)) \(titles(model.watchtower.expiring)) \(titles(model.watchtower.duplicates))")
        }
        guard let router = model.watchtower.weak.first(where: { $0.title == "Home Router" }) else { fail(model, "Home Router is not weak") }
        await step(model, "watchtower: ignore one alert of Home Router", until: {
            !model.watchtower.weak.contains { $0.key == router.key } && model.watchtower.ignored.contains { $0.key == router.key && $0.issue == WatchFilter.weak.rawValue }
                && model.watchtower.unsecured.contains { $0.key == router.key }
        }) {
            model.ignore(router, alerts: [WatchFilter.weak.rawValue], true)
        }
        for filter in WatchFilter.allCases {
            await step(model, "watchtower \(filter.title)", until: { model.watch == filter }) {
                model.selectSidebar(filter.tag)
            }
            let shown = filter == .all ? WatchFilter.issues : [filter]
            guard let row = shown.flatMap({ $0.rows(model.watchtower) }).first else { fail(model, "\(filter.title) lists nothing") }
            await step(model, "watchtower \(filter.title): \(row.title)", until: { model.screen.item?.id == row.id }) {
                model.openWatched(row)
            }
        }
        await step(model, "watchtower: restore the ignored alert", until: { model.watchtower.weak.contains { $0.key == router.key } && model.watchtower.ignored.isEmpty }) {
            model.ignore(router, alerts: [WatchFilter.weak.rawValue], false)
        }
        await step(model, "breach check off", until: { !model.watchtower.breachCheck }) { model.setBreachCheck(false) }
        await step(model, "breach check on", until: { model.watchtower.breachCheck && model.watchtower.checking == 0 }) { model.setBreachCheck(true) }

        await sidebar(model, total: total)

        await step(model, "Recently Deleted", until: { model.trash?.loading == false && model.trash?.rows.isEmpty == false }) {
            model.selectSidebar(RecentlyDeleted.tag)
        }

        guard let work = model.screen.vaults.first(where: { $0.name == "Work" }) else { fail(model, "no Work vault") }
        await step(model, "vault Work", until: { model.screen.selected == work.id && model.trash == nil }) {
            model.selectSidebar(work.id)
        }
        guard let tracker = model.screen.items.first(where: { $0.title == "Issue Tracker" }),
              let console = model.screen.items.first(where: { $0.title == "Cloud Console" })
        else { fail(model, "the Work vault lacks its seeded items") }

        await step(model, "item Cloud Console", until: { model.screen.item?.id == console.id }) {
            model.engine.openItem(vault: console.vault, item: console.id)
        }
        await step(model, "reveal a concealed field", until: { model.screen.item?.sections.first?.fields.contains { $0.concealed && $0.value != nil } == true }) {
            model.engine.reveal(field: .concealed(section: 0, field: 1), shown: true)
        }
        await step(model, "edit Cloud Console", until: { model.screen.editor?.item == console.id }) {
            model.engine.editItem(vault: console.vault, item: console.id)
        }
        await step(model, "cancel the edit", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }

        await step(model, "item Issue Tracker", until: { model.screen.item?.id == tracker.id }) {
            model.engine.openItem(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "reveal password", until: { model.screen.item?.password != nil }) {
            model.engine.reveal(field: .password, shown: true)
        }
        await step(model, "hide password", until: { model.screen.item?.password == nil }) {
            model.engine.reveal(field: .password, shown: false)
        }
        await step(model, "Command-R reveals the secure fields", until: { model.screen.item?.password != nil }) { model.toggleSecrets() }
        await step(model, "Command-R conceals them again", until: { model.screen.item?.password == nil }) { model.toggleSecrets() }
        await findAndDelete(model, tracker: tracker.id)
        await step(model, "keyboard shortcuts", until: { model.shortcutsShown }) { model.showShortcuts() }
        await step(model, "close keyboard shortcuts", until: { !model.shortcutsShown }) { model.shortcutsShown = false }
        await step(model, "Large Type", until: { !panels().isEmpty }) { model.largeType() }
        await step(model, "close Large Type", until: { panels().isEmpty }) { panels().forEach { $0.close() } }
        await step(model, "item history", until: { (model.history?.versions.count ?? 0) >= 3 }) {
            model.engine.openHistory(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "close item history", until: { model.history == nil }) { model.engine.closeHistory() }
        await step(model, "password history", until: { model.history?.passwords?.entries.count == 2 && model.history?.passwords?.entries.allSatisfy { $0.value == nil } == true }) {
            model.engine.openPasswordHistory(vault: tracker.vault, item: tracker.id, field: .password)
        }
        await step(model, "reveal a replaced password", until: { model.history?.passwords?.entries.last?.value == "first-Pass-2024" }) {
            model.engine.revealOldPassword(index: 1, shown: true)
        }
        await step(model, "close password history", until: { model.history == nil }) { model.engine.closeHistory() }
        await step(model, "edit Issue Tracker", until: { model.screen.editor?.item == tracker.id }) {
            model.engine.editItem(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "save Issue Tracker", until: { model.screen.editor == nil && model.screen.item?.id == tracker.id }) {
            guard var draft = model.screen.editor?.draft else { return }
            draft.notes += "\nChecked by the walkthrough."
            model.engine.saveItem(draft: draft)
        }
        await editorCompleteness(model, tracker: tracker)
        await step(model, "edit Issue Tracker with every field type", until: { model.screen.editor?.item == tracker.id }) {
            model.engine.editItem(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "cancel editing Issue Tracker", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }
        await step(model, "new item", until: { model.screen.editor != nil && model.screen.editor?.item == nil }) { model.engine.newItem() }
        await step(model, "cancel the new item", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }

        await step(model, "manage access to this vault", until: { model.manage?.vault == work.id && !model.editingVaultDetails }) {
            model.editingVaultDetails = true
            model.openVaultAccess(vault: work.id)
        }
        await step(model, "close access management", until: { model.manage == nil }) { model.engine.manageVault(vault: nil) }
        model.openVaultAccess(vault: nil)
        model.openVaultAccess(vault: "not-an-open-vault")
        await step(model, "no access sheet without an open vault", until: { model.manage == nil
            && !model.canManage(vault: nil) && !model.canManage(vault: "not-an-open-vault") }) {}
        await step(model, "new vault sheet", until: { model.creatingVault }) { model.creatingVault = true }
        await step(model, "close new vault sheet", until: { !model.creatingVault }) { model.creatingVault = false }
        await step(model, "import sheet", until: { model.importShown }) { model.importShown = true }
        await step(model, "close import sheet", until: { !model.importShown && model.importing == nil }) {
            model.engine.closeImport()
            model.importShown = false
        }

        await step(model, "search", until: { model.screen.query == "bank" && !model.screen.items.isEmpty }) { model.engine.search(query: "bank") }
        await step(model, "clear search", until: { model.screen.query.isEmpty }) { model.engine.search(query: "") }
        await copies(model)

        let options = GeneratorOptions.saved
        var pin = options
        pin.kind = .pin
        pin.save()
        let rated = { generatePassword(recipe: GeneratorOptions.saved.recipe).map { pinStrength(pin: $0) >= 2 } == true }
        await step(model, "password generator PIN", until: { !panels().isEmpty && rated() }) { model.showGenerator() }
        await step(model, "close password generator", until: { panels().isEmpty }) { panels().forEach { $0.close() } }
        options.save()
        await quickAccess(model)
        await step(model, "Command-C copies the username of Bank", until: { model.screen.item?.title == "Bank" && model.notice?.hasPrefix("Copied") == true }) {
            model.notice = nil
            model.copyShortcut(in: NSApp.windows.first { $0.identifier?.rawValue.hasPrefix("main") == true })
        }

        let tiles = { model.icons.requested > 0 && model.icons.pending == 0 && model.icons.images.isEmpty }
        await step(model, "website icons fall back to tiles offline", until: tiles) {}
        await step(model, "website icons off", until: { !model.icons.enabled && model.icons.requested == 0 }) { model.setWebsiteIcons(false) }
        await step(model, "website icons on", until: { model.icons.enabled && tiles() }) { model.setWebsiteIcons(true) }
        await step(model, "clear icon cache", until: { model.notice?.hasPrefix("Vault removed the website icons") == true && tiles() }) {
            model.clearIconCache()
        }

        await hotKeys(model)

        let before = Set(NSApp.windows.map(ObjectIdentifier.init))
        let opened = { NSApp.windows.filter { !before.contains(ObjectIdentifier($0)) && $0.isVisible && !($0 is NSPanel) } }
        await step(model, "settings", until: { !opened().isEmpty }) { openSettings() }
        await step(model, "close settings", until: { opened().isEmpty }) { opened().forEach { $0.close() } }

        await bulk(model)
        await tagsAndSearch(model)
        let linked = await detailPolish(model)

        await step(model, "item window for the lock", until: { model.windows.count == 1 && !itemWindows().isEmpty }) {
            model.openItemWindow(vault: linked.vault, item: linked.id)
        }
        await step(model, "Lock hot key", until: { model.screen.state == .locked && model.windows.isEmpty && itemWindows().isEmpty }) { model.hotKeyPressed(.lock) }
        guard let link = ItemLink(workspace: model.account.current ?? "", vault: linked.vault, item: linked.id).url else { fail(model, "no private link") }
        await step(model, "private link while locked asks to unlock", until: { model.pendingItemLink != nil && model.notice?.hasPrefix("Unlock Vault to open the linked item") == true }) {
            model.open(link)
        }
        await step(model, "unlock opens the linked item", until: {
            model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 && model.screen.item?.id == linked.id && model.pendingItemLink == nil
        }) {
            model.engine.unlock(password: password)
        }
        await step(model, "watchtower All issues after unlock", until: { model.watch == .all }) { model.selectSidebar(WatchFilter.all.tag) }
        await lockedQuickAccess(model)
        await unlockOptions(model)
        await exportAndImport(model)
        await agent(model)
        await commandLine(model)
    }

    private static func agent(_ model: AppModel) async {
        guard let key = try? sshGenerateKey(kind: .ed25519), let blob = key.publicKey.split(separator: " ").dropFirst().first.flatMap({ Data(base64Encoded: String($0)) }) else {
            fail(model, "the engine did not generate an SSH key")
        }
        await step(model, "a personal vault for SSH keys", until: { model.screen.vaults.contains { $0.name == "Private" } }) { model.engine.walkthroughPersonalVault() }
        guard let personal = model.screen.vaults.first(where: { $0.name == "Private" }) else { fail(model, "the personal vault is missing") }
        await step(model, "vault Private", until: { model.screen.selected == personal.id && model.screen.scope == nil && model.watch == nil && model.screen.addsTo == personal.id }) {
            model.selectSidebar(personal.id)
        }
        await make(model, "SSH Key", "Walkthrough Key", ["private_key": key.privateKey, "public_key": key.publicKey, "fingerprint": key.fingerprint, "key_type": key.keyType])
        let path = SshAgent.socketPath
        await step(model, "SSH agent on", until: { model.sshAgent?.running == true && FileManager.default.fileExists(atPath: path) }) { model.setSshAgent(true) }
        let listed = Data([12, 0, 0, 0, 1]) + sshString(blob) + sshString(Data("Walkthrough Key".utf8))
        await step(model, "the agent lists the personal SSH key", until: { agentReply == listed }) { ask(path, Data([11])) }
        let none = Data([12, 0, 0, 0, 0])
        agentConfig = "[[ssh-keys]]\nitem = \"walkthrough key\"\n"
        await step(model, "agent.toml offers the key it names", until: { agentReply == listed }) { ask(path, Data([11])) }
        agentConfig = "[[ssh-keys]]\nvault = \"Nowhere\"\n"
        await step(model, "agent.toml that names no key offers none", until: { agentReply == none && model.sshConfigProblem == nil }) { ask(path, Data([11])) }
        agentConfig = "[[ssh-keys]\n"
        await step(model, "a broken agent.toml offers no keys and shows a problem", until: { agentReply == none && model.sshConfigProblem != nil }) { ask(path, Data([11])) }
        agentConfig = nil
        await step(model, "without agent.toml the personal key is offered again", until: { agentReply == listed && model.sshConfigProblem == nil }) { ask(path, Data([11])) }
        let data = Data("walkthrough session".utf8)
        let sign = Data([13]) + sshString(blob) + sshString(data) + Data([0, 0, 0, 0])
        let verified = { agentReply.map { sshAgentVerify(publicKey: key.publicKey, data: data, reply: $0) } == true }
        UserDefaults.standard.set(true, forKey: Preferences.activity)
        sshApproval = true
        await step(model, "an approved sign request verifies", until: verified) { ask(path, sign) }
        await step(model, "activity records the SSH signature", until: {
            model.activity.last.map { $0.kind == .ssh && $0.request == "Walkthrough Key" && $0.allowed } == true
        }) {}
        sshApproval = false
        await step(model, "the approval is remembered for the app and key", until: verified) { ask(path, sign) }
        UserDefaults.standard.set(SshAsk.request.rawValue, forKey: Preferences.sshAsk)
        await step(model, "asked for each request, a denied request fails", until: { agentReply == Data([5]) }) { ask(path, sign) }
        UserDefaults.standard.removeObject(forKey: Preferences.sshAsk)
        sshApproval = nil
        await step(model, "SSH agent off removes the socket", until: { model.sshAgent?.running == false && !FileManager.default.fileExists(atPath: path) }) {
            model.setSshAgent(false)
        }
    }

    private static func sshString(_ data: Data) -> Data {
        withUnsafeBytes(of: UInt32(data.count).bigEndian) { Data($0) } + data
    }

    private static func ask(_ path: String, _ message: Data) {
        agentReply = nil
        let frame = sshString(message)
        Task { @MainActor in agentReply = await Task.detached { exchange(path, frame) }.value ?? Data() }
    }

    nonisolated private static func exchange(_ path: String, _ frame: Data) -> Data? {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8) + [0]
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { return nil }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let connected = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        guard connected == 0, frame.withUnsafeBytes({ write(fd, $0.baseAddress, $0.count) }) == frame.count else { return nil }
        let read = { (count: Int) -> Data? in
            var data = Data(count: count)
            var offset = 0
            while offset < count {
                let n = data.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress! + offset, count - offset) }
                if n <= 0 { return nil }
                offset += n
            }
            return data
        }
        guard let head = read(4) else { return nil }
        return read(Int(head.reduce(0) { $0 << 8 | UInt32($1) }))
    }

    private static func commandLine(_ model: AppModel) async {
        let path = CliIntegration.socketPath
        guard let row = model.screen.items.first(where: { $0.title == "Walkthrough Key" }) else { fail(model, "the SSH key item is missing") }
        let publicKey = { model.screen.item?.sections.lazy.compactMap { s in s.fields.first { $0.id == "public_key" }.map { (s, $0) } }.first }
        await step(model, "command-line integration on, with Walkthrough Key open", until: {
            model.cliServer?.running == true && FileManager.default.fileExists(atPath: path) && model.screen.item?.id == row.id && publicKey()?.1.value != nil
        }) {
            model.setCliIntegration(true)
            model.engine.openItem(vault: row.vault, item: row.id)
        }
        guard let item = model.screen.item, let found = publicKey(), let value = found.1.value else { fail(model, "Walkthrough Key has no public key") }
        let (section, field) = found
        cliApproval = true
        await step(model, "obv reads the public key by its secret reference", until: { cliReply?["value"] as? String == value }) {
            askCli(path, ["op": "read", "reference": "obv://private/walkthrough key/PUBLIC KEY"])
        }
        let beforeCopy = NSPasteboard.general.changeCount
        var copied = ""
        await step(model, "Copy Secret Reference writes a new reference", until: {
            guard NSPasteboard.general.changeCount != beforeCopy,
                  let reference = NSPasteboard.general.string(forType: .string),
                  reference.hasPrefix("obv://Private/Walkthrough Key/") else { return false }
            copied = reference
            return true
        }) {
            model.copySecretReference(.concealed(section: section.index, field: field.index), of: item)
        }
        await step(model, "Copy Secret Reference resolves to the same value", until: { cliReply?["values"] as? [String] == [value] }) {
            askCli(path, ["op": "resolve", "references": [copied]])
        }
        await step(model, "an unknown secret reference is an error", until: { cliReply?["code"] as? String == "not_found" }) {
            askCli(path, ["op": "read", "reference": "obv://Private/Walkthrough Key/nothing"])
        }
        await step(model, "activity records the command-line request", until: {
            model.activity.last.map { $0.kind == .cli && $0.request == "obv read obv://Private/Walkthrough Key/nothing" && $0.allowed } == true
        }) {}
        await step(model, "obv item list shows Walkthrough Key by title and ID", until: {
            (cliReply?["items"] as? [[String: Any]])?.contains { $0["title"] as? String == "Walkthrough Key" && $0["id"] as? String == row.id } == true
        }) {
            askCli(path, ["op": "items", "vault": "private"])
        }
        await step(model, "obv item get returns the public key field with its reference", until: {
            let fields = (cliReply?["item"] as? [String: Any])?["fields"] as? [[String: Any]]
            return fields?.contains { $0["value"] as? String == value && ($0["reference"] as? String)?.hasPrefix("obv://Private/Walkthrough Key/") == true } == true
        }) {
            askCli(path, ["op": "item", "item": "walkthrough key"])
        }
        await step(model, "obv whoami names the workspace", until: {
            (cliReply?["account"] as? [String: String])?["workspace_id"] == model.account.current
        }) {
            askCli(path, ["op": "whoami"])
        }
        await step(model, "a change is refused while obv may only read", until: { cliReply?["code"] as? String == "writes_off" }) {
            askCli(path, ["op": "create", "vault": "private", "title": "Deploy key", "assignments": ["password=made-by-obv"]])
        }
        var created = ""
        await step(model, "obv item create makes an item in the personal vault", until: {
            guard let made = cliReply?["item"] as? [String: Any], made["title"] as? String == "Deploy key", let id = made["id"] as? String else { return false }
            created = id
            return model.screen.items.contains { $0.id == id }
        }) {
            UserDefaults.standard.set(true, forKey: Preferences.cliWrite)
            askCli(path, ["op": "create", "vault": "private", "title": "Deploy key", "assignments": ["username=deployer", "password=made-by-obv"]])
        }
        await step(model, "obv item edit changes a field", until: {
            let fields = (cliReply?["item"] as? [String: Any])?["fields"] as? [[String: Any]]
            return fields?.contains { $0["label"] as? String == "username" && $0["value"] as? String == "shipper" } == true
        }) {
            askCli(path, ["op": "edit", "item": "Deploy key", "assignments": ["username=shipper"]])
        }
        await step(model, "activity records the change", until: {
            model.activity.last.map { $0.kind == .cli && $0.request == "obv item edit Deploy key" && $0.allowed } == true
        }) {}
        await step(model, "obv item delete removes it from the list", until: {
            (cliReply?["deleted"] as? [String: Any])?["title"] as? String == "Deploy key" && !model.screen.items.contains { $0.id == created }
        }) {
            askCli(path, ["op": "delete", "item": "Deploy key"])
        }
        await step(model, "obv vault create makes a vault with you as its only member", until: {
            guard let made = cliReply?["vault"] as? [String: Any], let id = made["id"] as? String else { return false }
            return model.screen.vaults.contains { $0.id == id && $0.name == "Shipped by obv" }
        }) {
            askCli(path, ["op": "create_vault", "name": "Shipped by obv"])
        }
        UserDefaults.standard.set(false, forKey: Preferences.cliWrite)
        cliApproval = nil
        await step(model, "lock before a command-line request", until: { model.screen.state == .locked }) { model.engine.lock() }
        await step(model, "a request while locked shows the unlock prompt, not the main window", until: { RequestPrompt.shown?.locked == true }) {
            askCli(path, ["op": "read", "reference": "obv://private/walkthrough key/PUBLIC KEY"])
        }
        await step(model, "unlocking in the prompt approves the request", until: { cliReply?["value"] as? String == value && RequestPrompt.shown == nil }) {
            RequestPrompt.shown?.password = password
            RequestPrompt.shown?.unlock()
        }
        await step(model, "turning activity off clears it", until: { model.activity.isEmpty }) {
            UserDefaults.standard.set(false, forKey: Preferences.activity)
            model.setRecordsActivity(false)
        }
        await step(model, "command-line integration off removes the socket", until: { model.cliServer?.running == false && !FileManager.default.fileExists(atPath: path) }) {
            model.setCliIntegration(false)
        }
    }

    private static func askCli(_ path: String, _ request: [String: Any]) {
        cliReply = nil
        guard let body = try? JSONSerialization.data(withJSONObject: request) else { return }
        let frame = sshString(body)
        Task { @MainActor in
            let data = await Task.detached { exchange(path, frame) }.value ?? Data()
            cliReply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        }
    }

    private static func unlockOptions(_ model: AppModel) async {
        let opened = { model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 }
        await step(model, "quick unlock on, master password every 30 days", until: { model.screen.quickUnlock && model.screen.passwordDue == nil && !model.screen.macPassword }) {
            model.engine.setRequirePassword(seconds: 30 * 86_400)
            model.engine.setQuickUnlock(workspace: model.account.current ?? "", generation: model.engine.accessGeneration(), enabled: true, completion: nil)
        }
        await step(model, "Mac password on", until: { model.screen.macPassword }) { model.engine.setMacPassword(enabled: true) }
        await step(model, "lock with quick unlock on", until: { model.screen.state == .locked && model.screen.passwordDue == nil }) { model.engine.lock() }
        await step(model, "quick unlock after 29 days", until: opened) {
            model.engine.walkthroughAge(days: 29)
            model.engine.quickUnlock()
        }
        await step(model, "lock after 31 days asks for the master password", until: { model.screen.state == .locked && model.screen.passwordDue == .expired }) {
            model.engine.walkthroughAge(days: 2)
            model.engine.lock()
        }
        await step(model, "quick unlock is refused after the interval", until: { model.screen.state == .locked && model.screen.problem != nil }) { model.engine.quickUnlock() }
        await step(model, "the master password turns quick unlock back on", until: {
            opened() && model.screen.quickUnlock && model.screen.macPassword && model.screen.passwordDue == nil
        }) {
            model.engine.unlock(password: password)
        }
        await step(model, "lock after a restart asks for the master password", until: { model.screen.state == .locked && model.screen.passwordDue == .restarted }) {
            model.engine.walkthroughRestart()
            model.engine.lock()
        }
        await step(model, "quick unlock is refused after the restart", until: { model.screen.state == .locked && model.screen.problem != nil }) { model.engine.quickUnlock() }
        await step(model, "unlock after the restart", until: { opened() && model.screen.passwordDue == nil }) { model.engine.unlock(password: password) }
        await step(model, "Mac password and quick unlock off again", until: { opened() && !model.screen.quickUnlock && !model.screen.macPassword }) {
            model.engine.setMacPassword(enabled: false)
            model.engine.setQuickUnlock(workspace: model.account.current ?? "", generation: model.engine.accessGeneration(), enabled: false, completion: nil)
            model.engine.setRequirePassword(seconds: UInt64(Preferences.requirePasswordSeconds))
        }
    }

    private static var exported: Result<ExportFile, ExportError>?

    private static func exportFile(_ model: AppModel, _ password: String, _ format: ExportFormat) {
        exported = nil
        Task { @MainActor in exported = await exportVaults(model.engine, password: password, format: format) }
    }

    private static var exportedFile: ExportFile? {
        if case .success(let file)? = exported { return file }
        return nil
    }

    private static func importFile(_ model: AppModel, _ label: String, _ bytes: Data, name: String, into target: String?, imported: UInt32, already: UInt32 = 0) async {
        await step(model, "import \(label): read", until: { model.importing?.sources.first?.name == name && model.importing?.running == false }) {
            model.engine.importFile(bytes: bytes, includeArchived: true)
        }
        await step(model, "import \(label)", until: {
            model.importing?.running == false && model.importing?.reports.first.map { $0.imported == imported && $0.already == already } == true
        }) {
            model.engine.setImportTarget(index: 0, target: target)
            model.engine.startImport()
        }
        await step(model, "close the \(label) import", until: { model.importing == nil }) { model.engine.closeImport() }
    }

    private static func exportAndImport(_ model: AppModel) async {
        await step(model, "export sheet", until: { model.exportShown }) { model.exportShown = true }
        await step(model, "close export sheet", until: { !model.exportShown }) { model.exportShown = false }
        await step(model, "export refuses a wrong master password", until: { if case .failure? = exported { return true } else { return false } }) {
            exportFile(model, "not-the-master-password", .onePux)
        }
        await step(model, "export 1PUX after the master password", until: { exportedFile.map { $0.bytes.starts(with: Data("PK".utf8)) && $0.items > 0 } == true }) {
            exportFile(model, password, .onePux)
        }
        guard let pux = exportedFile else { fail(model, "the 1PUX export is missing") }
        await step(model, "export CSV", until: { exportedFile.map { $0.bytes.starts(with: Data("\"Title\",\"Url\"".utf8)) && $0.items > 0 } == true }) {
            exportFile(model, password, .csv)
        }
        guard let csv = exportedFile else { fail(model, "the CSV export is missing") }
        exported = nil
        await step(model, "the 1PUX export reads back with every vault and item", until: {
            model.importing?.sources.count == model.screen.vaults.count && model.importing?.sources.reduce(0, { $0 + $1.items }) == pux.items
        }) {
            model.engine.importFile(bytes: pux.bytes, includeArchived: true)
        }
        await step(model, "close the 1PUX import", until: { model.importing == nil }) { model.engine.closeImport() }

        let bitwarden = Data(#"{"encrypted":false,"folders":[{"id":"f1","name":"Walkthrough Folder"}],"items":[{"id":"b1","type":1,"name":"Bitwarden Forge","folderId":"f1","favorite":false,"login":{"username":"walker","password":"Bw-Fake-Pass-1","uris":[{"uri":"https://forge.example.com"}]}},{"id":"b2","type":2,"name":"Bitwarden Note","notes":"fake note"}]}"#.utf8)
        await importFile(model, "Bitwarden JSON", bitwarden, name: "Bitwarden", into: nil, imported: 2)
        await step(model, "the Bitwarden folder is a tag", until: { model.screen.tags.contains { $0.name == "Walkthrough Folder" } }) {}
        guard let target = model.screen.vaults.first(where: { $0.name == "Bitwarden" })?.id else { fail(model, "no Bitwarden vault") }
        let bitwardenCsv = Data("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWalkthrough Folder,1,login,Bitwarden Mail,,,0,https://mail.example.com,walker,Bw-Fake-Pass-2,\n,,note,Bitwarden Recipe,flour,,0,,,,\n".utf8)
        await importFile(model, "Bitwarden CSV", bitwardenCsv, name: "Bitwarden", into: target, imported: 2)
        let apple = Data("Title,URL,Username,Password,Notes,OTPAuth\r\nApple Shop,https://shop.example.com,walker,Ap-Fake-Pass-1,\"two\nlines\",\r\n".utf8)
        await importFile(model, "Apple Passwords", apple, name: "Apple Passwords", into: nil, imported: 1)
        guard let applePasswords = model.screen.vaults.first(where: { $0.name == "Apple Passwords" })?.id else { fail(model, "no Apple Passwords vault") }
        await importFile(model, "Apple Passwords again", apple, name: "Apple Passwords", into: applePasswords, imported: 0, already: 1)
        await importFile(model, "the CSV export", csv.bytes, name: "CSV", into: nil, imported: csv.items)
        await step(model, "a CSV without known columns fails clearly", until: { model.importing?.problem != nil && model.importing?.sources.isEmpty == true }) {
            model.engine.importFile(bytes: Data("Name,Colour\nA,blue\n".utf8), includeArchived: false)
        }
        await step(model, "close the failed import", until: { model.importing == nil }) { model.engine.closeImport() }
        await sshKeys(model)
    }

    private static var generatedKey: Result<SshKeyView, SshKeyError>?
    private static var exportedKey: String?

    private static func sshKeys(_ model: AppModel) async {
        guard let work = model.screen.vaults.first(where: { $0.name == "Work" }) else { fail(model, "no Work vault for the SSH key") }
        await step(model, "vault Work for an SSH key", until: { model.screen.selected == work.id && model.screen.addsTo == work.id }) { model.selectSidebar(work.id) }
        let ids = { Set(model.screen.editor?.draft.sections.flatMap { $0.fields.map(\.id) } ?? []) }
        await step(model, "new SSH Key", until: {
            model.screen.editor?.draft.itemType == SshKeys.itemType && model.screen.editor?.item == nil && ids().isSuperset(of: SshKeys.derived.union([SshKeys.privateKey]))
        }) {
            model.engine.newItemOf(itemType: SshKeys.itemType)
        }
        generatedKey = nil
        await step(model, "Generate New Key makes an Ed25519 key", until: { if case .success(let key)? = generatedKey { return key.keyType == "ed25519" } else { return false } }) {
            Task { @MainActor in generatedKey = await SshKeys.generate(.ed25519) }
        }
        guard case .success(let generated)? = generatedKey else { fail(model, "no generated SSH key") }
        let title = "Walkthrough SSH Key"
        let field = { (id: String) in model.screen.item?.sections.flatMap(\.fields).first { $0.id == id } }
        await step(model, "save the generated key with its public key, fingerprint and type", until: {
            model.screen.editor == nil && model.screen.item?.title == title && field(SshKeys.publicKey)?.value == generated.publicKey
                && field("fingerprint")?.value == generated.fingerprint && field("key_type")?.value == "ed25519"
        }) {
            guard let draft = model.screen.editor?.draft else { return }
            var item = SshKeys.filled(draft, with: generated)
            item.title = title
            model.engine.saveItem(draft: item)
        }
        guard let section = model.screen.item?.sections.first(where: { $0.fields.contains { $0.id == SshKeys.privateKey } }),
              let index = section.fields.first(where: { $0.id == SshKeys.privateKey })?.index
        else { fail(model, "the SSH Key has no private key field") }
        let secret = Field.concealed(section: section.index, field: index)
        let trimmed = { (text: String) in text.trimmingCharacters(in: .whitespacesAndNewlines) }
        await step(model, "the stored private key derives the same public key and fingerprint", until: {
            guard let stored = model.screen.item?.value(of: secret), case .success(let view) = SshKeys.inspect(stored) else { return false }
            return trimmed(stored) == trimmed(generated.privateKey) && view.publicKey == field(SshKeys.publicKey)?.value && view.fingerprint == field("fingerprint")?.value
        }) {
            model.engine.reveal(field: secret, shown: true)
        }
        guard let stored = model.screen.item?.value(of: secret) else { fail(model, "the private key is not shown") }
        exportedKey = nil
        await step(model, "export as PKCS#8 reads back to the same fingerprint", until: {
            guard let exportedKey, trimmed(exportedKey) != trimmed(stored), case .success(let view) = SshKeys.inspect(exportedKey) else { return false }
            return view.fingerprint == generated.fingerprint && trimmed(view.privateKey) == trimmed(stored)
        }) {
            Task { @MainActor in exportedKey = await SshKeys.export(stored, .pkcs8, passphrase: nil) }
        }
        await step(model, "commit signing points Git at the bundled helper, the private key concealed again", until: {
            model.screen.item?.value(of: secret) == nil && CommitSigning.snippet(publicKey: generated.publicKey).contains("signingkey = \(generated.publicKey)\n")
                && FileManager.default.isExecutableFile(atPath: CommitSigning.program)
        }) {
            model.engine.reveal(field: secret, shown: false)
        }
    }

    private static func menuItems(_ menu: NSMenu?) -> [NSMenuItem] {
        menu?.items.flatMap { [$0] + menuItems($0.submenu) } ?? []
    }

    private static func findAndDelete(_ model: AppModel, tracker: String) async {
        guard let main = model.mainWindow else { fail(model, "no main window") }
        let commands = { (key: String) in
            menuItems(NSApp.mainMenu).filter { $0.keyEquivalent == key && $0.keyEquivalentModifierMask.intersection(.deviceIndependentFlagsMask) == .command }
        }
        log("Command-F menu items: \(commands("f").map(\.title)), Command-Delete menu items: \(commands("\u{8}").map(\.title))")
        await step(model, "Command-F reaches Edit › Find first", until: { commands("f").first?.title == "Find" }) {}
        let searching = { (main.firstResponder as? NSTextView)?.delegate is NSSearchField }
        await step(model, "Command-F focuses search", until: searching) { model.focusSearch() }
        await step(model, "Command-Delete in the search field edits the text", until: { searching() && !model.deletingItem }) {
            model.deleteShortcut(in: main)
        }
        await step(model, "leave the search field", until: { !searching() }) { main.makeFirstResponder(nil) }
        await step(model, "Command-Delete asks before deleting", until: { model.deletingItem }) { model.deleteShortcut(in: main) }
        log("delete confirmation as a sheet: \(main.attachedSheet != nil)")
        await step(model, "cancel the delete", until: { !model.deletingItem && main.attachedSheet == nil && model.screen.item?.id == tracker }) {
            model.deletingItem = false
        }
        let original = model.picked
        let selection = Set(model.screen.items.prefix(2).map(\.ref))
        guard selection.count == 2 else { fail(model, "not enough entries to verify multi-selection") }
        await step(model, "Command-Delete targets the visible selection, not the hidden item", until: {
            model.pendingBulk.map { Set($0.rows.map(\.ref)) } == selection && model.keyItem(in: main) == nil && !model.deletingItem
        }) {
            model.picked = selection
            model.deleteShortcut(in: main)
        }
        model.pendingBulk = nil
        model.picked = original
    }

    private static func hotKeys(_ model: AppModel) async {
        await step(model, "global Quick Access and Lock hot keys", until: {
            model.hotKeys[.lock] == HotKey.lock.standard && model.hotKeys[.quickAccess] != nil && model.hotKeys[.showVault] == nil
                && model.hotKeyProblems.isEmpty
        }) {}
        let show = Shortcut(keyCode: UInt32(kVK_ANSI_V), modifiers: UInt32(controlKey | optionKey | cmdKey), key: "V")
        await step(model, "record a Show Vault hot key", until: { model.hotKeys[.showVault] == show && model.hotKeyProblems[.showVault] == nil }) {
            model.setHotKey(.showVault, show)
        }
        await step(model, "a hot key Vault already uses is refused", until: { model.hotKeys[.lock] == HotKey.lock.standard }) {
            model.setHotKey(.lock, show)
        }
        guard let main = model.mainWindow else { fail(model, "no main window") }
        await step(model, "minimize Vault", until: { main.isMiniaturized }) { main.miniaturize(nil) }
        await step(model, "Show Vault hot key", until: { !main.isMiniaturized && main.isVisible }) { model.hotKeyPressed(.showVault) }
        await step(model, "keyboard shortcuts with the hot keys", until: { model.shortcutsShown }) { model.showShortcuts() }
        await step(model, "close keyboard shortcuts again", until: { !model.shortcutsShown }) { model.shortcutsShown = false }
        await step(model, "clear the Show Vault hot key", until: { model.hotKeys[.showVault] == nil && model.hotKeyProblems[.showVault] == nil }) {
            model.setHotKey(.showVault, nil)
        }
        await step(model, "clear the Lock hot key", until: { model.hotKeys[.lock] == nil }) { model.setHotKey(.lock, nil) }
        await step(model, "Lock hot key back to its default", until: { model.hotKeys[.lock] == HotKey.lock.standard && model.hotKeyProblems[.lock] == nil }) {
            model.setHotKey(.lock, HotKey.lock.standard)
        }
    }

    private static func press(_ code: Int, _ characters: String, _ flags: NSEvent.ModifierFlags = []) {
        guard let panel = panels().first,
              let event = NSEvent.keyEvent(
                  with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                  windowNumber: panel.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters,
                  isARepeat: false, keyCode: UInt16(code)
              )
        else { return }
        panel.sendEvent(event)
    }

    private static func quickAccess(_ model: AppModel) async {
        guard let quick = model.quickAccess else { fail(model, "Quick Access is missing") }
        let titles = { quick.rows.map(\.title) }
        await step(model, "Quick Access with recent items", until: { !panels().isEmpty && !model.quick.items.isEmpty && model.quick.recent.first?.title == "Intranet" && quick.recentCount == 1 }) {
            model.toggleQuickAccess()
        }
        await step(model, "Quick Access: down arrow", until: { quick.selection == 1 }) { press(kVK_DownArrow, "\u{F701}", [.numericPad, .function]) }
        await step(model, "Quick Access: up arrow", until: { quick.selection == 0 }) { press(kVK_UpArrow, "\u{F700}", [.numericPad, .function]) }
        await step(model, "Quick Access: no matches", until: { model.quick.query == "zzzz-nothing" && model.quick.items.isEmpty && quick.rows.isEmpty }) {
            quick.query = "zzzz-nothing"
        }
        await step(model, "Quick Access: search github", until: { model.quick.query == "github" && titles().first == "GitHub" && quick.selection == 0 }) {
            quick.query = "github"
        }
        await step(model, "Quick Access: Tab shows the detail row", until: { quick.detail && quick.fields.count >= 2 }) { press(kVK_Tab, "\t") }
        await step(model, "Quick Access: next field", until: { quick.detailSelection == 1 }) { press(kVK_DownArrow, "\u{F701}", [.numericPad, .function]) }
        await step(model, "Quick Access: copy a field", until: { quick.message?.contains("copied") == true }) { press(kVK_Return, "\r") }
        await step(model, "Quick Access closes after copying", until: { panels().isEmpty }) {}

        await step(model, "Quick Access again", until: { !panels().isEmpty && model.quick.recent.first?.title == "GitHub" }) { model.toggleQuickAccess() }
        await step(model, "Quick Access: search github again", until: { titles().first == "GitHub" && quick.item?.title == "GitHub" }) { quick.query = "github" }
        await step(model, "Quick Access: Command-Right shows the detail row", until: { quick.detail }) { press(kVK_RightArrow, "\u{F703}", [.command, .numericPad, .function]) }
        await step(model, "Quick Access: Escape hides the detail row", until: { !quick.detail && !panels().isEmpty }) { press(kVK_Escape, "\u{1B}") }
        await step(model, "Quick Access: Shift-Command-C copies the password", until: { quick.message?.hasPrefix("Password copied") == true }) {
            press(kVK_ANSI_C, "c", [.command, .shift])
        }
        await step(model, "Quick Access closes after the password", until: { panels().isEmpty }) {}

        await step(model, "Quick Access to open an item", until: { !panels().isEmpty && !model.quick.items.isEmpty }) { model.toggleQuickAccess() }
        await step(model, "Quick Access: search bank", until: { titles().first == "Bank" }) { quick.query = "bank" }
        await step(model, "Quick Access: Command-O opens Bank in a new window", until: { panels().isEmpty && model.windows.map(\.item.title) == ["Bank"] && !itemWindows().isEmpty }) {
            press(kVK_ANSI_O, "o", [.command])
        }
        await step(model, "close the Bank window", until: { model.windows.isEmpty && itemWindows().isEmpty }) { itemWindows().forEach { $0.close() } }
        await step(model, "open Bank in the main window", until: { model.screen.item?.title == "Bank" }) {
            if let bank = model.screen.items.first(where: { $0.title == "Bank" }) { model.engine.openItem(vault: bank.vault, item: bank.id) }
        }

        await step(model, "Quick Access for a card", until: { !panels().isEmpty && !model.quick.items.isEmpty }) { model.toggleQuickAccess() }
        await step(model, "Quick Access: search the card", until: { titles().first == "Company Visa" && quick.item?.title == "Company Visa" && quick.primary == .concealed(section: 0, field: 2) }) {
            quick.query = "company visa"
        }
        await step(model, "Quick Access: Return copies the card number", until: { quick.message?.hasPrefix("Number copied") == true }) { press(kVK_Return, "\r") }
        await step(model, "Quick Access closes after the card number", until: { panels().isEmpty }) {}
        for (title, primary, copied) in [
            ("Database Server", Field.concealed(section: 0, field: 2), "Password copied"),
            ("Deploy Token", Field.concealed(section: 0, field: 1), "Credential copied"),
            ("Office Wi-Fi", Field.concealed(section: 0, field: 6), "Wireless network password copied"),
        ] {
            await step(model, "Quick Access for \(title)", until: { !panels().isEmpty && !model.quick.items.isEmpty }) { model.toggleQuickAccess() }
            await step(model, "Quick Access: search \(title)", until: { titles().first == title && quick.item?.title == title && quick.primary == primary }) {
                quick.query = title.lowercased()
            }
            await step(model, "Quick Access: Return copies the \(title) primary field", until: { quick.message?.hasPrefix(copied) == true }) { press(kVK_Return, "\r") }
            await step(model, "Quick Access closes after \(title)", until: { panels().isEmpty }) {}
        }
        await step(model, "Quick Access to close", until: { !panels().isEmpty && !model.quick.items.isEmpty }) { model.toggleQuickAccess() }
        await step(model, "Quick Access: Escape closes", until: { panels().isEmpty && model.quick.items.isEmpty }) { press(kVK_Escape, "\u{1B}") }
    }

    private static func lockedQuickAccess(_ model: AppModel) async {
        guard let quick = model.quickAccess else { fail(model, "Quick Access is missing") }
        await step(model, "lock for Quick Access", until: { model.screen.state == .locked }) { model.engine.lock() }
        await step(model, "Quick Access asks to unlock", until: { !panels().isEmpty && quick.unlocking != nil && quick.unlockReady }) { model.toggleQuickAccess() }
        await step(model, "Quick Access: unlock and search", until: { quick.unlocking == nil && !model.quick.items.isEmpty && !panels().isEmpty }) {
            quick.password = password
            quick.submitUnlock()
        }
        await step(model, "Quick Access: close after unlock", until: { panels().isEmpty }) { press(kVK_Escape, "\u{1B}") }
        let open = await settled { model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 }
        if !open { fail(model, "the workspace did not stay unlocked after Quick Access") }
    }

    private static func copies(_ model: AppModel) async {
        let titles = { model.screen.items.map(\.title) }
        for (query, found) in [("family@example", ["Streaming"]), ("code", ["GitHub"]), ("AKIAWALKTHROUGH", ["Cloud Console"]), ("q8Lr-Wd2t", [])] {
            await step(model, "search \(query)", until: { model.screen.query == query && titles() == found }) { model.engine.search(query: query) }
        }
        await step(model, "clear search", until: { model.screen.query.isEmpty }) { model.engine.search(query: "") }

        let vault = { (name: String) in model.screen.vaults.first { $0.name == name } }
        guard let personal = vault("Personal"), let work = vault("Work"), let family = vault("Family") else { fail(model, "the seeded vaults are missing") }
        await step(model, "vault Personal", until: { model.screen.selected == personal.id }) { model.selectSidebar(personal.id) }
        guard let github = model.screen.items.first(where: { $0.title == "GitHub" }) else { fail(model, "Personal lacks GitHub") }
        await step(model, "Duplicate GitHub", until: { model.screen.item?.title == "GitHub copy" && titles().contains("GitHub copy") }) {
            model.engine.duplicateItem(vault: github.vault, item: github.id)
        }
        guard let copy = model.screen.item else { fail(model, "the duplicate is not open") }
        await step(model, "Move to Work: confirmation", until: { model.moving != nil }) {
            model.moving = PendingMove(vault: copy.vault, item: copy.id, title: copy.title, from: personal.name, to: work)
        }
        await step(model, "Move to Work", until: { model.moving == nil && model.screen.item?.vault == work.id && model.screen.item?.title == "GitHub copy" }) {
            model.moving = nil
            model.engine.moveItem(vault: copy.vault, item: copy.id, to: work.id)
        }
        guard let moved = model.screen.item else { fail(model, "the moved item is not open") }
        await step(model, "Copy to Family", until: { model.screen.item?.vault == family.id && model.screen.item?.title == "GitHub copy" }) {
            model.engine.copyItem(vault: moved.vault, item: moved.id, to: family.id)
        }
        await step(model, "vault Personal without the moved copy", until: { model.screen.selected == personal.id && !titles().contains("GitHub copy") }) {
            model.selectSidebar(personal.id)
        }
    }

    private static func sidebar(_ model: AppModel, total: Int) async {
        let titles = { model.screen.items.map(\.title) }
        let vaults = { Set(model.screen.items.map(\.vaultName)).count }
        await step(model, "All Items", until: { model.screen.scope == .all && model.screen.selected == nil && titles().count == total && vaults() == 3 && model.screen.allCount == total }) {
            model.selectSidebar(ItemScope.all.sidebarTag)
        }
        let orders: [(SortBy, Bool, [String])] = [
            (.title, true, ["Bank", "Cloud Console"]),
            (.title, false, ["Wi-Fi", "Streaming"]),
            (.created, true, ["GitHub", "Bank"]),
            (.created, false, ["Recipes", "Streaming"]),
            (.modified, true, ["GitHub", "Email"]),
            (.title, true, ["Bank", "Cloud Console"]),
        ]
        for (by, ascending, first) in orders {
            let order = ItemSort(by: by, ascending: ascending)
            await step(model, "sort by \(by.title) \(ascending ? "ascending" : "descending")", until: { model.sort == order && Array(titles().prefix(2)) == first }) {
                model.setSort(order)
            }
            if by == .modified {
                let oldest = titles()
                let newest = ItemSort(by: .modified, ascending: false)
                await step(model, "sort by \(by.title) descending", until: { model.sort == newest && Array(titles().prefix(2)) == Array(oldest.reversed().prefix(2)) }) {
                    model.setSort(newest)
                }
                log("modified, newest first: \(titles().prefix(3))")
            }
        }
        await step(model, "new item from All Items needs a destination", until: { model.screen.editor?.vault == "" }) {
            model.engine.newItem()
        }
        guard let personal = model.screen.vaults.first(where: { $0.name == "Personal" }) else { fail(model, "no Personal vault for the new item") }
        await step(model, "choose Personal in the new-item editor", until: { model.screen.editor?.vault == personal.id }) {
            model.engine.chooseItemVault(vault: personal.id)
        }
        await step(model, "cancel the new item", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }

        await step(model, "Favorites", until: { model.screen.scope == .favorites && titles() == ["Bank", "GitHub", "Streaming"] && model.screen.favoriteCount == 3 }) {
            model.selectSidebar(ItemScope.favorites.sidebarTag)
        }
        guard model.screen.tags.filter({ $0.name.lowercased() == "work" }).count == 1, let work = model.screen.tags.first(where: { $0.name == "work" }), work.count == 3 else {
            fail(model, "work and Work are not one tag of 3 items")
        }
        let tag = ItemScope.tag(name: work.name)
        await step(model, "tag work", until: { model.screen.scope == tag && titles().count == Int(work.count) && vaults() == 2 }) {
            model.selectSidebar(tag.sidebarTag)
        }
        guard let intranet = model.screen.items.first(where: { $0.title == "Intranet" }) else { fail(model, "the work tag lacks Intranet") }
        let favorite = { model.screen.items.first { $0.id == intranet.id }?.favorite }
        await step(model, "context menu: Add to Favorites", until: { favorite() == true }) { model.toggleFavorite(intranet) }
        await step(model, "Favorites with Intranet", until: { model.screen.scope == .favorites && titles().contains("Intranet") }) {
            model.selectSidebar(ItemScope.favorites.sidebarTag)
        }
        guard let added = model.screen.items.first(where: { $0.id == intranet.id }) else { fail(model, "Intranet is not a favorite") }
        await step(model, "context menu: Remove from Favorites", until: { !titles().contains("Intranet") }) { model.toggleFavorite(added) }
        await step(model, "back to tag work", until: { model.screen.scope == tag && favorite() == false }) { model.selectSidebar(tag.sidebarTag) }
        await step(model, "context menu: Copy Password", until: { model.notice?.hasPrefix("Copied") == true }) { model.copy(.password, of: intranet) }
        await step(model, "context menu: Edit", until: { model.screen.editor?.item == intranet.id }) {
            model.engine.editItem(vault: intranet.vault, item: intranet.id)
        }
        await step(model, "cancel the edit", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }
        await passkeys(model)
        await archive(model)
        await categories(model)
        await unsynced(model)
    }

    private static func bulk(_ model: AppModel) async {
        guard let personal = model.screen.vaults.first(where: { $0.name == "Personal" }) else { fail(model, "no Personal vault") }
        await step(model, "vault Personal for multi-select", until: { model.screen.selected == personal.id && model.screen.items.count >= 2 }) {
            model.selectSidebar(personal.id)
        }
        let rows = Array(model.screen.items.filter { !$0.hasPasskey && $0.editable }.prefix(2))
        guard rows.count == 2 else { fail(model, "Personal lacks two plain items") }
        let ids = Set(rows.map(\.id))
        let current = { model.screen.items.filter { ids.contains($0.id) } }
        let finished = { model.screen.bulk == nil && !model.bulkRunning }
        await step(model, "Command-click a second item", until: { model.pickedRows.count == 2 }) { model.picked = Set(rows.map(\.ref)) }
        await step(model, "bulk: add a tag", until: { finished() && current().allSatisfy { $0.tags.contains("walkthrough") } && model.notice?.hasPrefix("Tag") == true }) {
            model.runBulk(model.pickedRows, .addTag(tag: "walkthrough"))
        }
        await step(model, "bulk: the tag lists both items", until: { model.screen.tags.first { $0.name == "walkthrough" }?.count == 2 }) {}
        await step(model, "bulk: remove the tag", until: { finished() && current().allSatisfy { !$0.tags.contains("walkthrough") } && model.pickedRows.count == 2 }) {
            model.runBulk(model.pickedRows, .removeTag(tag: "walkthrough"))
        }
        let copies = Set(rows.map { "\($0.title) copy" })
        let copied = { model.screen.items.filter { copies.contains($0.title) } }
        await step(model, "bulk: Copy to Personal duplicates", until: { finished() && copied().count == 2 }) {
            model.runBulk(model.pickedRows, .copy(to: personal.id))
        }
        await step(model, "select the copies", until: { Set(model.pickedRows.map(\.title)) == copies }) { model.picked = Set(copied().map(\.ref)) }
        await step(model, "drag the copies onto Recently Deleted", until: { model.pendingBulk?.rows.count == 2 }) {
            guard let first = copied().first else { return }
            _ = model.dropped([model.dragPayload(first)], on: .deleted)
        }
        await step(model, "confirm deleting the copies", until: { finished() && copied().isEmpty && model.notice?.contains("Recently Deleted") == true }) {
            model.confirmBulk()
        }
        await step(model, "clear the selection", until: { model.pickedRows.isEmpty }) { model.picked = [] }
    }

    private static func tagsAndSearch(_ model: AppModel) async {
        let titles = { model.screen.items.map(\.title) }
        let finished = { model.screen.bulk == nil && !model.bulkRunning }
        let tag = { (name: String) in model.screen.tags.first { $0.name == name } }
        let underWork = { (row: ItemRow) in row.tags.contains { $0.lowercased() == "work" || $0.lowercased().hasPrefix("work/") } }
        await step(model, "All Items before the filters", until: { model.screen.scope == .all && model.screen.query.isEmpty }) {
            model.engine.search(query: "")
            model.selectSidebar(ItemScope.all.sidebarTag)
        }
        let favoriteWork = model.screen.items.filter { $0.favorite && underWork($0) }.map(\.title).sorted()
        let workCount = model.screen.items.filter(underWork).count
        guard favoriteWork.contains("GitHub"), workCount >= 3 else { fail(model, "no favorite GitHub tagged work: \(favoriteWork), \(workCount) items tagged work") }
        await step(model, "search: =tag:work =favorite", until: { model.screen.query == "=tag:work =favorite" && seen(titles()).sorted() == favoriteWork }) {
            log("  expecting [\(favoriteWork.joined(separator: ", "))]")
            model.engine.search(query: "=tag:work =favorite")
        }
        await step(model, "search: a quoted phrase in one vault", until: { !model.vaultQuery.isEmpty && seen(titles()) == ["Streaming"] }) {
            log("  expecting [Streaming]")
            model.searchVault("=vault:fam \"family@example\"")
        }
        await step(model, "select Favorites while searching", until: {
            model.screen.query.isEmpty && model.vaultQuery.isEmpty && !model.vaultSearchPresented && model.screen.scope == .favorites
        }) { model.selectSidebar(ItemScope.favorites.sidebarTag) }
        await step(model, "select All Items after leaving search", until: { model.screen.scope == .all }) {
            model.selectSidebar(ItemScope.all.sidebarTag)
        }
        await step(model, "Rename Tag: sheet", until: { model.renamingTag == "work" }) { model.renamingTag = "work" }
        await step(model, "Rename Tag work to Office/Work", until: {
            finished() && tag("Office")?.count == UInt32(workCount) && tag("Office/Work")?.parent == "Office" && !model.screen.tags.contains { $0.name.lowercased() == "work" }
                && model.notice?.hasPrefix("Tag renamed") == true
        }) {
            log("  expecting \(workCount) items under Office")
            model.renamingTag = nil
            model.renameTag("work", to: "Office/Work")
        }
        let office = ItemScope.tag(name: "Office")
        await step(model, "parent tag Office lists the nested items", until: { model.screen.scope == office && seen(titles()).count == workCount }) {
            model.selectSidebar(office.sidebarTag)
        }
        await step(model, "Rename Tag back to work", until: { finished() && tag("work")?.count == UInt32(workCount) && tag("Office") == nil }) {
            model.renameTag("Office/Work", to: "work")
        }
        guard let personal = model.screen.vaults.first(where: { $0.name == "Personal" }) else { fail(model, "no Personal vault") }
        await step(model, "vault Personal", until: { model.screen.selected == personal.id && !model.screen.items.isEmpty }) { model.selectSidebar(personal.id) }
        guard let scratch = model.screen.items.first(where: { $0.editable && !$0.hasPasskey }) else { fail(model, "Personal lacks an item") }
        await step(model, "bulk: add a nested tag", until: { finished() && tag("Scratch/Temp")?.count == 1 }) { model.runBulk([scratch], .addTag(tag: "Scratch/Temp")) }
        await step(model, "Delete Tag: confirmation", until: { model.deletingTag == "Scratch" }) { model.deletingTag = "Scratch" }
        await step(model, "Delete Tag Scratch and its nested tag", until: { finished() && tag("Scratch") == nil && tag("Scratch/Temp") == nil && model.notice?.hasPrefix("Tag “Scratch” removed") == true }) {
            model.deleteTag("Scratch")
            model.deletingTag = nil
        }
        await step(model, "open an item", until: { model.screen.item?.id == scratch.id && model.screen.recent.first?.id == scratch.id }) {
            model.engine.openItem(vault: scratch.vault, item: scratch.id)
        }
        await step(model, "All Items", until: { model.screen.scope == .all }) { model.selectSidebar(ItemScope.all.sidebarTag) }
        let recent = ItemSort(by: .recent, ascending: false)
        await step(model, "sort by Recently Opened", until: { model.sort == recent && titles().first == scratch.title }) { model.setSort(recent) }
        let title = ItemSort(by: .title, ascending: true)
        await step(model, "sort by Title again", until: { model.sort == title }) { model.setSort(title) }
    }

    private static func unsynced(_ model: AppModel) async {
        let site = "passkeys.example.com"
        await step(model, "a passkey made in AutoFill is not synced yet", until: { model.screen.unsynced.map(\.site) == [site] && model.screen.unsynced.first?.problem == nil }) {
            model.engine.walkthroughPasskey()
        }
        await step(model, "not synced yet: details", until: { model.unsyncedShown }) { model.unsyncedShown = true }
        await step(model, "close the details", until: { !model.unsyncedShown }) { model.unsyncedShown = false }
        await step(model, "upload the passkey", until: { model.screen.unsynced.isEmpty && model.screen.passkeyCount == 1 }) { model.engine.uploadOutbox() }
        await step(model, "Passkeys lists the uploaded login", until: { model.screen.scope == .passkeys && model.screen.items.map(\.title) == [site] }) {
            model.selectSidebar(ItemScope.passkeys.sidebarTag)
        }
        guard let row = model.screen.items.first else { fail(model, "Passkeys lists nothing") }
        await step(model, "the uploaded login's Passkey section", until: { model.screen.item?.id == row.id && model.screen.item?.passkey?.site == site && model.screen.item?.passkey?.userName == "walker" }) {
            model.engine.openItem(vault: row.vault, item: row.id)
        }
    }

    private static func passkeys(_ model: AppModel) async {
        let titles = { model.screen.items.map(\.title) }
        await step(model, "Passkeys", until: { model.screen.scope == .passkeys && titles() == ["GitHub"] && model.screen.passkeyCount == 1 && model.screen.items.first?.hasPasskey == true }) {
            model.selectSidebar(ItemScope.passkeys.sidebarTag)
        }
        guard let github = model.screen.items.first else { fail(model, "Passkeys lists nothing") }
        await step(model, "GitHub's Passkey section", until: { model.screen.item?.id == github.id && model.screen.item?.passkey?.site == "github.com" && model.screen.item?.passkey?.userName == "walker" }) {
            model.engine.openItem(vault: github.vault, item: github.id)
        }
        guard let item = model.screen.item else { fail(model, "GitHub is not open") }
        await step(model, "Delete Passkey: confirmation", until: { model.deletingPasskey != nil }) { model.deletingPasskey = item }
        await step(model, "Delete Passkey", until: { model.deletingPasskey == nil && model.screen.item?.id == github.id && model.screen.item?.passkey == nil && model.screen.item?.hasPassword == true && model.screen.passkeyCount == 0 && titles().isEmpty }) {
            model.deletingPasskey = nil
            model.engine.deletePasskey(vault: item.vault, item: item.id)
        }
        await step(model, "GitHub keeps the passkey in its history", until: { (model.history?.versions.count ?? 0) >= 2 }) {
            model.engine.openHistory(vault: github.vault, item: github.id)
        }
        await step(model, "close item history", until: { model.history == nil }) { model.engine.closeHistory() }
    }

    private static func archive(_ model: AppModel) async {
        let titles = { model.screen.items.map(\.title) }
        await step(model, "Archive", until: { model.screen.scope == .archive && titles() == ["Old Forum"] && model.screen.archiveCount == 1 }) {
            model.selectSidebar(ItemScope.archive.sidebarTag)
        }
        await step(model, "search the Archive", until: { model.screen.query == "forum" && titles() == ["Old Forum"] }) { model.engine.search(query: "forum") }
        await step(model, "clear the Archive search", until: { model.screen.query.isEmpty && titles() == ["Old Forum"] }) { model.engine.search(query: "") }
        guard let forum = model.screen.items.first else { fail(model, "the Archive lists nothing") }
        await step(model, "archived item Old Forum", until: { model.screen.item?.id == forum.id && model.screen.item?.archived == true }) {
            model.engine.openItem(vault: forum.vault, item: forum.id)
        }
        await step(model, "Restore Item", until: { model.screen.item == nil && titles().isEmpty && model.screen.archiveCount == 0 }) {
            model.setArchived(vault: forum.vault, item: forum.id, false)
        }
        await step(model, "All Items with the restored item", until: { model.screen.scope == .all && titles().contains("Old Forum") }) {
            model.selectSidebar(ItemScope.all.sidebarTag)
        }
        guard let restored = model.screen.items.first(where: { $0.id == forum.id }) else { fail(model, "All Items lacks Old Forum") }
        await step(model, "context menu: Archive", until: { !titles().contains("Old Forum") && model.screen.archiveCount == 1 }) { model.toggleArchived(restored) }
        await step(model, "search leaves out the archived item", until: { model.screen.query == "forum" && titles().isEmpty }) { model.engine.search(query: "forum") }
        await step(model, "clear search", until: { model.screen.query.isEmpty }) { model.engine.search(query: "") }
    }

    private static func categories(_ model: AppModel) async {
        let titles = { model.screen.items.map(\.title) }
        let names = model.screen.categories.map(\.name)
        guard names == ["Login", "Secure Note", "Wireless Router", "Bank Account", "Passport"], model.screen.categories.first(where: { $0.name == "Wireless Router" })?.label == "Wi-Fi" else {
            fail(model, "the seeded categories are \(names)")
        }
        for category in model.screen.categories {
            let scope = ItemScope.category(name: category.name)
            await step(model, "category \(category.label)", until: { model.screen.scope == scope && titles().count == Int(category.count) }) {
                model.selectSidebar(scope.sidebarTag)
            }
        }
        await step(model, "new Password item", until: { model.screen.editor?.draft.itemType == "Password" && model.screen.editor?.item == nil }) {
            model.engine.newItemOf(itemType: "Password")
        }
        await step(model, "save the Password item", until: { model.screen.editor == nil && model.screen.item?.category == "Password" }) {
            guard var draft = model.screen.editor?.draft else { return }
            draft.title = "Office Door"
            draft.password = "Vx8-Qm4-Lt7-Pz2"
            chooseNewItemVault(model)
            model.engine.saveItem(draft: draft)
        }
        let passwords = ItemScope.category(name: "Password")
        await step(model, "category Password", until: { model.screen.scope == passwords && titles() == ["Office Door"] }) {
            model.selectSidebar(passwords.sidebarTag)
        }
        await card(model)
        await typedItems(model)
    }

    private static func filled(_ draft: Draft, _ values: [String: String]) -> Draft {
        var draft = draft
        for s in draft.sections.indices {
            for f in draft.sections[s].fields.indices {
                if let value = values[draft.sections[s].fields[f].id] { draft.sections[s].fields[f].value = value }
            }
        }
        return draft
    }

    private static func card(_ model: AppModel) async {
        let ids = { model.screen.editor?.draft.sections.flatMap { $0.fields.map(\.id) } ?? [] }
        await step(model, "new Credit Card", until: { model.screen.editor?.draft.itemType == "Credit Card" && model.screen.editor?.item == nil && ids().contains("ccnum") && ids().contains("pin") }) {
            model.engine.newItemOf(itemType: "Credit Card")
        }
        guard fieldWarning(kind: "cardNumber", value: "4242 4242 4242 4241") != nil, fieldWarning(kind: "cardNumber", value: "4242 4242 4242 4242") == nil,
              fieldWarning(kind: "cvv", value: "12") != nil, fieldWarning(kind: "expiry", value: "8/28") == nil
        else { fail(model, "the card field warnings are wrong") }
        let fields = { model.screen.item?.sections.flatMap(\.fields) ?? [] }
        let number = { fields().first { $0.kind == "cardNumber" } }
        await step(model, "save a card whose number fails the check", until: { model.screen.editor == nil && model.screen.item?.title == "Company Visa" && model.screen.item?.category == "Credit Card" }) {
            guard let draft = model.screen.editor?.draft else { return }
            var card = filled(draft, ["cardholder": "A. Person", "type": "Visa", "ccnum": "4242 4242 4242 4241", "cvv": "123", "expiry": "8/28", "pin": "0000"])
            card.title = "Company Visa"
            chooseNewItemVault(model)
            model.engine.saveItem(draft: card)
        }
        guard number()?.brand == "Visa", number()?.value == nil, fields().first(where: { $0.kind == "expiry" }).map({ fieldDisplay(kind: $0.kind, value: $0.value ?? "") }) == "08/28",
              model.screen.item?.primary == .concealed(section: 0, field: 2)
        else { fail(model, "the card does not show its brand, hidden number and MM/YY expiry") }
        await step(model, "reveal the card number", until: { number()?.value.map { fieldDisplay(kind: "cardNumber", value: $0) } == "4242 4242 4242 4241" }) {
            model.engine.reveal(field: .concealed(section: 0, field: 2), shown: true)
        }
        await step(model, "reveal the verification number", until: { fields().first { $0.kind == "cvv" }?.value == "123" }) {
            model.engine.reveal(field: .concealed(section: 0, field: 3), shown: true)
        }
        await step(model, "reveal the PIN", until: { fields().first { $0.kind == "pin" }?.value == "0000" }) {
            model.engine.reveal(field: .concealed(section: 2, field: 0), shown: true)
        }
        let cards = ItemScope.category(name: "Credit Card")
        let detail = { model.screen.items.first { $0.title == "Company Visa" }?.detail }
        await step(model, "category Credit Card", until: { model.screen.scope == cards && model.screen.items.map(\.title) == ["Company Visa"] && detail() == "Visa •••• 4241" }) {
            model.selectSidebar(cards.sidebarTag)
        }
        guard let item = model.screen.items.first(where: { $0.title == "Company Visa" }) else { fail(model, "the card is not listed") }
        await step(model, "edit the card", until: { model.screen.editor?.item == item.id && model.screen.editor?.draft.sections.first?.fields.first { $0.id == "ccnum" }?.value == "4242424242424241" }) {
            model.engine.editItem(vault: item.vault, item: item.id)
        }
        await step(model, "save the card with a valid number", until: { model.screen.editor == nil && detail() == "Visa •••• 4242" }) {
            guard let draft = model.screen.editor?.draft else { return }
            model.engine.saveItem(draft: filled(draft, ["ccnum": "4242 4242 4242 4242"]))
        }
    }

    private static func typedItems(_ model: AppModel) async {
        let fields = { model.screen.item?.sections.flatMap(\.fields) ?? [] }
        let field = { (id: String) in fields().first { $0.id == id } }
        let items: [(String, String, [String: String], String, UInt32, String)] = [
            ("Server", "Database Server", ["url": "https://db.example.com", "username": "root", "password": "Srv-Pass-2026-x7"], "https://db.example.com", 2, "Srv-Pass-2026-x7"),
            ("API Credential", "Deploy Token", ["credential": "sk-walkthrough-0001", "type": "Bearer", "hostname": "api.example.com"], "api.example.com", 1, "sk-walkthrough-0001"),
            ("Wireless Router", "Office Wi-Fi", ["network_name": "Walker Office", "wireless_security": "WPA3 Personal", "wireless_password": "Office-WiFi-2026"], "Walker Office", 6, "Office-WiFi-2026"),
            ("Database", "Orders Database", ["database_type": "PostgreSQL", "hostname": "db.internal", "username": "app", "password": "Db-Pass-2026-q4"], "db.internal", 5, "Db-Pass-2026-q4"),
            ("Email Account", "Team Mail", ["pop_username": "team@example.com", "pop_server": "imap.example.com", "pop_password": "Mail-Pass-2026-z9"], "team@example.com", 4, "Mail-Pass-2026-z9"),
        ]
        for (type, title, values, detail, at, secret) in items {
            let primary = Field.concealed(section: 0, field: at)
            let ids = { Set(model.screen.editor?.draft.sections.flatMap { $0.fields.map(\.id) } ?? []) }
            await step(model, "new \(type)", until: { model.screen.editor?.draft.itemType == type && model.screen.editor?.item == nil && ids().isSuperset(of: values.keys) }) {
                model.engine.newItemOf(itemType: type)
            }
            await step(model, "save the \(type)", until: { model.screen.editor == nil && model.screen.item?.title == title && model.screen.item?.category == type }) {
                guard let draft = model.screen.editor?.draft else { return }
                var item = filled(draft, values)
                item.title = title
                chooseNewItemVault(model)
                model.engine.saveItem(draft: item)
            }
            guard model.screen.item?.primary == primary, fields().first(where: { $0.index == at })?.value == nil else {
                fail(model, "the \(type) does not hide and copy its primary field")
            }
            await step(model, "reveal the \(type) secret", until: { fields().first { $0.index == at }?.value == secret }) {
                model.engine.reveal(field: primary, shown: true)
            }
            let scope = ItemScope.category(name: type)
            await step(model, "category \(type)", until: { model.screen.scope == scope && model.screen.items.allSatisfy { $0.category == type } && model.screen.items.first { $0.title == title }?.detail == detail }) {
                model.selectSidebar(scope.sidebarTag)
            }
        }
        let servers = ItemScope.category(name: "Server")
        await step(model, "category Server", until: { model.screen.scope == servers && model.screen.items.map(\.title) == ["Database Server"] }) {
            model.selectSidebar(servers.sidebarTag)
        }
        guard let database = model.screen.items.first else { fail(model, "Database Server is not listed") }
        await step(model, "open Database Server", until: { model.screen.item?.id == database.id && field("url")?.value == "https://db.example.com" }) {
            model.engine.openItem(vault: database.vault, item: database.id)
        }
        guard let url = field("url"), url.kind == "url", shown(url.label) == tr("fieldUrl"),
              field("password")?.kind == "password" else {
            fail(model, "the server URL does not show its translated label and link, or its password is not a password")
        }

        let wifis = ItemScope.category(name: "Wireless Router")
        await step(model, "category Wi-Fi with the imported network", until: { model.screen.scope == wifis && model.screen.items.map(\.title).contains("Wi-Fi") }) {
            model.selectSidebar(wifis.sidebarTag)
        }
        guard let imported = model.screen.items.first(where: { $0.title == "Wi-Fi" }), imported.detail == "Walker Home" else { fail(model, "the imported Wi-Fi is not listed by its network name") }
        await step(model, "open the imported Wi-Fi", until: { model.screen.item?.id == imported.id && field("wireless_password") != nil }) {
            model.engine.openItem(vault: imported.vault, item: imported.id)
        }
        guard field("wireless_password")?.kind == "password", field("wireless_security")?.kind == "menu", model.screen.item?.primary == .concealed(section: 0, field: 2) else {
            fail(model, "the imported Wi-Fi fields are not recognised")
        }
        await step(model, "reveal the imported Wi-Fi password", until: { field("wireless_password")?.value == "q8Lr-Wd2t-Zp6v" }) {
            model.engine.reveal(field: .concealed(section: 0, field: 2), shown: true)
        }
        await moreTypes(model)
    }

    private static func make(_ model: AppModel, _ type: String, _ title: String, _ values: [String: String]) async {
        let ids = { Set(model.screen.editor?.draft.sections.flatMap { $0.fields.map(\.id) } ?? []) }
        await step(model, "new \(type)", until: { model.screen.editor?.draft.itemType == type && model.screen.editor?.item == nil && ids().isSuperset(of: values.keys) }) {
            model.engine.newItemOf(itemType: type)
        }
        await step(model, "save the \(type)", until: { model.screen.editor == nil && model.screen.item?.title == title && model.screen.item?.category == type }) {
            guard let draft = model.screen.editor?.draft else { return }
            var item = filled(draft, values)
            item.title = title
            chooseNewItemVault(model)
            model.engine.saveItem(draft: item)
        }
    }

    private static func chooseNewItemVault(_ model: AppModel) {
        guard model.screen.editor?.item == nil, model.screen.editor?.vault == "" else { return }
        guard let personal = model.screen.vaults.first(where: { $0.name == "Personal" && $0.editable }) else {
            fail(model, "no writable Personal vault for the new item")
        }
        model.engine.chooseItemVault(vault: personal.id)
    }

    private static func moreTypes(_ model: AppModel) async {
        let fields = { model.screen.item?.sections.flatMap(\.fields) ?? [] }
        let field = { (id: String) in fields().first { $0.id == id } }
        let detail = { (title: String) in model.screen.items.first { $0.title == title }?.detail }

        let banks = ItemScope.category(name: "Bank Account")
        await step(model, "category Bank Account with the imported account", until: { model.screen.scope == banks && detail("Household Account") == "Northwind" }) {
            model.selectSidebar(banks.sidebarTag)
        }
        guard let household = model.screen.items.first(where: { $0.title == "Household Account" }) else { fail(model, "the imported bank account is not listed") }
        await step(model, "open the imported bank account", until: { model.screen.item?.id == household.id && field("iban") != nil }) {
            model.engine.openItem(vault: household.vault, item: household.id)
        }
        guard let iban = field("iban"), iban.kind == "iban", fieldDisplay(kind: iban.kind, value: iban.value ?? "") == "DE89 3704 0044 0532 0130 00",
              field("telephonePin")?.kind == "pin", field("telephonePin")?.value == nil, field("bankName") != nil, model.screen.item?.primary == .concealed(section: 0, field: 2)
        else { fail(model, "the imported bank account fields are not recognised") }
        guard fieldWarning(kind: "iban", value: "DE89 3704 0044 0532 0130 01") != nil, fieldWarning(kind: "iban", value: "DE89 3704 0044 0532 0130 00") == nil,
              fieldWarning(kind: "date", value: "2023-02-29") != nil, fieldWarning(kind: "email", value: "walker@example") != nil, fieldWarning(kind: "phone", value: "+48 600 100 200") == nil
        else { fail(model, "the IBAN, date, email or phone warnings are wrong") }

        await make(model, "Identity", "Walker", ["firstname": "Walker", "birthdate": "1990-05-17", "email": "walker@example.com", "cellphone": "+48 600 100 200"])
        guard field("birthdate")?.kind == "date", field("birthdate")?.value == "1990-05-17", IsoDay.shown("1990-05-17") != "1990-05-17",
              field("email")?.kind == "email", contactLink(kind: "email", value: field("email")?.value ?? "") != nil,
              field("cellphone")?.kind == "phone", contactLink(kind: "phone", value: field("cellphone")?.value ?? "")?.absoluteString == "tel:+48600100200",
              model.screen.item?.primary == nil
        else { fail(model, "the identity does not show its date, email and phone") }
        let identities = ItemScope.category(name: "Identity")
        await step(model, "category Identity", until: { model.screen.scope == identities && detail("Walker") == "walker@example.com" }) {
            model.selectSidebar(identities.sidebarTag)
        }

        await make(model, "SSH Key", "Walkthrough SSH deployment", ["private_key": "-----BEGIN KEY-----\nwalkthrough\n-----END KEY-----", "public_key": "ssh-ed25519 AAAAwalkthrough walker", "key_type": "ed25519"])
        guard field("private_key")?.kind == "multiline", field("private_key")?.value == nil, field("public_key")?.value == "ssh-ed25519 AAAAwalkthrough walker",
              model.screen.item?.primary == .concealed(section: 0, field: 1)
        else { fail(model, "the SSH key does not hide its private key and copy its public key") }
        await step(model, "reveal the SSH private key", until: { field("private_key")?.value?.hasPrefix("-----BEGIN KEY") == true }) {
            model.engine.reveal(field: .concealed(section: 0, field: 0), shown: true)
        }
        let keys = ItemScope.category(name: "SSH Key")
        await step(model, "category SSH Key", until: { model.screen.scope == keys && detail("Walkthrough SSH deployment") == "ed25519" }) {
            model.selectSidebar(keys.sidebarTag)
        }
        await documents(model)
    }

    private static func documents(_ model: AppModel) async {
        let fields = { model.screen.item?.sections.flatMap(\.fields) ?? [] }
        let field = { (id: String) in fields().first { $0.id == id } }
        let detail = { (title: String) in model.screen.items.first { $0.title == title }?.detail }

        await make(model, "Software License", "Editor License", ["product_version": "2.1", "reg_code": "EDIT-2026-WALK-0001", "reg_name": "Walker", "order_date": "2026-01-15"])
        guard field("reg_code")?.kind == "multiline", field("order_date")?.kind == "date", model.screen.item?.primary == .concealed(section: 0, field: 1) else {
            fail(model, "the software license does not show its key and purchase date")
        }
        await make(model, "Passport", "Travel Passport", ["fullname": "Walker Example", "number": "P7654321", "issue_date": "2021-04-01", "expiry_date": "2031-03-31"])
        guard field("expiry_date")?.kind == "date", field("issue_date")?.kind == "date", field("number")?.value == "P7654321",
              model.screen.item?.primary == .concealed(section: 0, field: 2)
        else { fail(model, "the passport does not show its dates and number") }
        let passports = ItemScope.category(name: "Passport")
        await step(model, "category Passport", until: { model.screen.scope == passports && detail("Travel Passport") == "Walker Example" }) {
            model.selectSidebar(passports.sidebarTag)
        }
        await make(model, "Driver License", "Driving Licence", ["fullname": "Walker Example", "number": "B072WALK", "state": "Berlin", "expiry_date": "8/30"])
        guard let expiry = field("expiry_date"), expiry.kind == "expiry", fieldDisplay(kind: expiry.kind, value: expiry.value ?? "") == "08/30",
              model.screen.item?.primary == .concealed(section: 0, field: 5)
        else { fail(model, "the driver license does not show its MM/YY expiry and number") }
        await make(model, "Membership", "Climbing Club", ["org_name": "Climbing Club", "membership_no": "M-42", "pin": "2468"])
        guard field("pin")?.kind == "pin", field("pin")?.value == nil, field("membership_no")?.value == "M-42", model.screen.item?.primary == .concealed(section: 0, field: 6) else {
            fail(model, "the membership does not hide its PIN and copy its member ID")
        }
        await step(model, "reveal the membership PIN", until: { field("pin")?.value == "2468" }) {
            model.engine.reveal(field: .concealed(section: 0, field: 7), shown: true)
        }
        let memberships = ItemScope.category(name: "Membership")
        await step(model, "category Membership", until: { model.screen.scope == memberships && detail("Climbing Club") == "Climbing Club" }) {
            model.selectSidebar(memberships.sidebarTag)
        }
    }
}
#endif
