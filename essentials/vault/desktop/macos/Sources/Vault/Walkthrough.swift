#if VAULT_WALKTHROUGH
import AppKit
import SwiftUI

@MainActor
enum Walkthrough {
    static let password = "walkthrough-master"
    private static var started = false
    private static var steps = 0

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
        Task { @MainActor in
            await run(model, openSettings)
            log("passed \(steps) steps")
            exit(0)
        }
    }

    private static func log(_ line: String) {
        FileHandle.standardOutput.write(Data("walkthrough: \(line)\n".utf8))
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

    private static func step(_ model: AppModel, _ name: String, until done: () -> Bool, _ action: () -> Void) async {
        steps += 1
        log("\(steps). \(name)")
        action()
        if !(await settled(done)) { fail(model, "\(name) did not finish") }
        try? await Task.sleep(for: .milliseconds(400))
    }

    private static func panels() -> [NSWindow] {
        NSApp.windows.filter { $0 is QuickPanel && $0.isVisible }
    }

    private static func run(_ model: AppModel, _ openSettings: OpenSettingsAction) async {
        let ready = await settled { model.account.phase == .ready && model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 }
        if !ready { fail(model, "the seeded workspace did not open") }
        log("unlocked with \(model.screen.vaults.map(\.name).joined(separator: ", "))")

        for vault in model.screen.vaults {
            await step(model, "vault \(vault.name)", until: { model.screen.selected == vault.id && model.watch == nil && model.trash == nil }) {
                model.selectSidebar(vault.id)
            }
            for row in model.screen.items {
                await step(model, "item \(row.title)", until: { model.screen.item?.id == row.id }) {
                    model.engine.openItem(vault: row.vault, item: row.id)
                }
            }
        }

        if !model.breachCheck { model.setBreachCheck(true) }
        let checked = await settled { model.watchtower.breachCheck && model.watchtower.checking == 0 && !model.watchtower.breached.isEmpty }
        if !checked { fail(model, "the breach check did not finish") }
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
        await step(model, "breach check off", until: { !model.watchtower.breachCheck }) { model.setBreachCheck(false) }
        await step(model, "breach check on", until: { model.watchtower.breachCheck && model.watchtower.checking == 0 }) { model.setBreachCheck(true) }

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
        await step(model, "Large Type", until: { !panels().isEmpty }) { model.largeType() }
        await step(model, "close Large Type", until: { panels().isEmpty }) { panels().forEach { $0.close() } }
        await step(model, "item history", until: { (model.history?.versions.count ?? 0) >= 3 }) {
            model.engine.openHistory(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "close item history", until: { model.history == nil }) { model.engine.closeHistory() }
        await step(model, "edit Issue Tracker", until: { model.screen.editor?.item == tracker.id }) {
            model.engine.editItem(vault: tracker.vault, item: tracker.id)
        }
        await step(model, "save Issue Tracker", until: { model.screen.editor == nil && model.screen.item?.id == tracker.id }) {
            guard var draft = model.screen.editor?.draft else { return }
            draft.notes += "\nChecked by the walkthrough."
            model.engine.saveItem(draft: draft)
        }
        await step(model, "new item", until: { model.screen.editor != nil && model.screen.editor?.item == nil }) { model.engine.newItem() }
        await step(model, "cancel the new item", until: { model.screen.editor == nil }) { model.engine.cancelEdit() }

        await step(model, "vault settings", until: { model.manage?.vault == work.id }) { model.engine.manageVault(vault: work.id) }
        await step(model, "close vault settings", until: { model.manage == nil }) { model.engine.manageVault(vault: nil) }
        await step(model, "new vault sheet", until: { model.creatingVault }) { model.creatingVault = true }
        await step(model, "close new vault sheet", until: { !model.creatingVault }) { model.creatingVault = false }
        await step(model, "import sheet", until: { model.importShown }) { model.importShown = true }
        await step(model, "close import sheet", until: { !model.importShown && model.importing == nil }) {
            model.engine.closeImport()
            model.importShown = false
        }

        await step(model, "search", until: { model.screen.query == "bank" && !model.screen.items.isEmpty }) { model.engine.search(query: "bank") }
        await step(model, "clear search", until: { model.screen.query.isEmpty }) { model.engine.search(query: "") }

        await step(model, "password generator", until: { !panels().isEmpty }) { model.showGenerator() }
        await step(model, "close password generator", until: { panels().isEmpty }) { panels().forEach { $0.close() } }
        await step(model, "Quick Access", until: { !model.quick.items.isEmpty && !panels().isEmpty }) { model.toggleQuickAccess() }
        await step(model, "close Quick Access", until: { model.quick.items.isEmpty }) { model.toggleQuickAccess() }

        let before = Set(NSApp.windows.map(ObjectIdentifier.init))
        let opened = { NSApp.windows.filter { !before.contains(ObjectIdentifier($0)) && $0.isVisible && !($0 is NSPanel) } }
        await step(model, "settings", until: { !opened().isEmpty }) { openSettings() }
        await step(model, "close settings", until: { opened().isEmpty }) { opened().forEach { $0.close() } }

        await step(model, "lock", until: { model.screen.state == .locked }) { model.engine.lock() }
        await step(model, "unlock", until: { model.screen.state == .unlocked && !model.screen.syncing && model.screen.vaults.count == 3 }) {
            model.engine.unlock(password: password)
        }
        await step(model, "watchtower All issues after unlock", until: { model.watch == .all }) { model.selectSidebar(WatchFilter.all.tag) }
    }
}
#endif
