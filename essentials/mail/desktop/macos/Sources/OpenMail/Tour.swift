import AppKit
import SwiftUI

/// `OPENMAIL_TOUR=DIR` (with `--demo`): walks through all inboxes, a mail with its conversation,
/// a booking, an invitation, the sent mail of every account, one account's folder, several picked conversations, a reply in
/// its window and one workspace alone, keeps a picture of each in DIR, lists them in `tour.txt` and quits.
@MainActor
enum Tour {
    static func start(model: AppModel, desk: Desk) {
        guard model.demo, let dir = ProcessInfo.processInfo.environment["OPENMAIL_TOUR"], !dir.isEmpty else { return }
        let folder = URL(fileURLWithPath: dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Task { @MainActor in
            await run(model: model, desk: desk, folder: folder)
            NSApp.terminate(nil)
            // A window still closing can hold the quit back; the tour is over either way.
            try? await Task.sleep(for: .seconds(3))
            exit(0)
        }
    }

    private static func run(model: AppModel, desk: Desk, folder: URL) async {
        var shots: [String] = []
        func shoot(_ name: String, window: NSWindow? = nil) async {
            try? await Task.sleep(for: .milliseconds(1200))
            if let window = window ?? main(), write(window, name, in: folder) { shots.append(name) }
        }
        func pick(_ subject: String) async {
            guard let row = model.list.items.first(where: { $0.subject.hasPrefix(subject) }) else { return }
            desk.picked = [row.id]
            await wait { model.message?.reference == row.reference && model.message?.loading == false }
        }
        await wait { model.account.phase == .ready && !model.list.loading && !model.list.items.isEmpty }
        await shoot("01-inboxes")
        await pick("Budget")
        await shoot("02-mail")
        await pick("Your trip")
        await shoot("03-booking")
        await pick("Invitation")
        await shoot("04-invitation")
        desk.picked = Set(model.list.items.prefix(3).map(\.id))
        await shoot("05-picked")
        desk.picked = []
        model.place = .allOf(role: .sent)
        await wait { !model.list.loading && model.list.role == .sent }
        await shoot("06a-sent")
        model.place = .allInboxes
        await wait { !model.list.loading && model.list.role == nil }
        if let support = model.mailboxes.sections.first?.accounts.first(where: \.shared),
           let inbox = support.folders.first(where: { $0.role == .inbox }) {
            model.place = .folder(workspace: inbox.workspace, folder: inbox.id)
            await wait { !model.list.loading && model.list.role == .inbox }
            await shoot("06-folder")
            model.place = .allInboxes
            await wait { !model.list.loading && model.list.role == nil }
        }
        await pick("Budget")
        model.act(.reply)
        await wait { NSApp.windows.contains { $0.isVisible && $0 !== main() && $0.contentView != nil && $0.frame.width > 300 } }
        if let composer = NSApp.windows.first(where: { $0.isVisible && $0 !== main() && $0.frame.width > 300 }) {
            await shoot("07-reply", window: composer)
        }
        if let one = model.workspaces.last {
            model.engine.selectWorkspace(id: one.id)
            await wait { model.workspace?.id == one.id && !model.list.loading && model.mailboxes.sections.count == 1 }
            await shoot("08-workspace")
        }
        try? (shots.joined(separator: "\n") + "\n").write(to: folder.appendingPathComponent("tour.txt"), atomically: true, encoding: .utf8)
    }

    private static func wait(_ ready: () -> Bool) async {
        for _ in 0..<60 where !ready() {
            try? await Task.sleep(for: .milliseconds(250))
        }
    }

    /// The main window: the largest one on screen that is no sheet or panel.
    private static func main() -> NSWindow? {
        NSApp.windows
            .filter { $0.isVisible && $0.sheetParent == nil && !($0 is NSPanel) }
            .max { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }
    }

    /// The window as it draws, without the screen: `cacheDisplay` needs no screen-recording
    /// permission.
    private static func write(_ window: NSWindow, _ name: String, in folder: URL) -> Bool {
        guard let view = window.contentView?.superview ?? window.contentView,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return false }
        view.cacheDisplay(in: view.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return false }
        return (try? png.write(to: folder.appendingPathComponent(name + ".png"))) != nil
    }
}
