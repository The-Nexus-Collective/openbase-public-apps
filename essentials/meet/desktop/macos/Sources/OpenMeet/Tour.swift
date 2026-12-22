import AppKit
import SwiftUI

/// `OPENMEET_TOUR=DIR` (with `--demo`): walks through the meetings, an open meeting, the new,
/// join and scheduling sheets, one workspace alone, the recordings, the settings, and a call (before going in,
/// in it, in the speaker view with captions, choosing a screen, with the chat and the people, and
/// at the top of the sidebar and in the small window once its own closed); keeps a picture of each in DIR,
/// lists them in `tour.txt` and quits. The account's menu is the system's, so no picture shows it
/// open.
@MainActor
enum Tour {
    static func start(model: AppModel, board: Board, openWindow: OpenWindowAction) {
        guard model.demo, let dir = ProcessInfo.processInfo.environment["OPENMEET_TOUR"], !dir.isEmpty else { return }
        let folder = URL(fileURLWithPath: dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Task { @MainActor in
            await run(model: model, board: board, openWindow: openWindow, folder: folder)
            NSApp.terminate(nil)
            // A sheet still closing can hold the quit back; the tour is over either way.
            try? await Task.sleep(for: .seconds(3))
            exit(0)
        }
    }

    private static func run(model: AppModel, board: Board, openWindow: OpenWindowAction, folder: URL) async {
        var shots: [String] = []
        func shoot(_ name: String, window: String = "main", sheet: Bool = false) async {
            // In front, so the picture shows the window as the person works in it.
            NSApp.activate()
            Self.window(window)?.makeKeyAndOrderFront(nil)
            try? await Task.sleep(for: .milliseconds(900))
            if let found = Self.window(window), write(sheet ? found.attachedSheet : found, name, in: folder) { shots.append(name) }
        }
        await wait { model.account.phase == .ready && !model.home.loading && !model.home.meetings.isEmpty }
        await shoot("01-meetings")
        if let first = (model.others.first ?? model.live.first)?.key {
            model.selected = first
            await wait { model.room?.key == first && model.room?.loading == false }
            await shoot("02-meeting")
        }
        model.showsNew = true
        await shoot("03-new", sheet: true)
        model.showsNew = false
        try? await Task.sleep(for: .milliseconds(500))
        model.showsJoin = true
        await shoot("04-join", sheet: true)
        model.showsJoin = false
        try? await Task.sleep(for: .milliseconds(500))
        if let space = model.workspaces.first {
            model.planning = Planning(workspace: space.id, title: model.others.first?.title ?? "")
            try? await Task.sleep(for: .seconds(1))
            await shoot("05-schedule", sheet: true)
            model.planning = nil
            try? await Task.sleep(for: .milliseconds(500))
        }
        if let recorded = model.home.meetings.first(where: \.hasRecording)?.key {
            model.selected = recorded
            await wait { model.room?.key == recorded && model.room?.loading == false }
            // As tall as the screen allows, so the picture reaches the people and what is left of earlier calls.
            let before = Self.window("main")?.frame
            if let before { Self.window("main")?.setFrame(NSRect(x: before.minX, y: 0, width: before.width, height: 1200), display: true) }
            await shoot("12-recorded")
            if let before { Self.window("main")?.setFrame(before, display: true) }
            openWindow(id: "recordings")
            await shoot("13-recordings", window: "recordings")
            Self.window("recordings")?.close()
            // Through the menu: reading SwiftUI's `openSettings` in the root view keeps the packaged
            // app's main window from opening at all.
            if let menu = NSApp.mainMenu?.items.first?.submenu, let item = menu.items.firstIndex(where: { $0.keyEquivalent == "," }) {
                menu.performActionForItem(at: item)
            }
            await shoot("17-settings", window: "com_apple_SwiftUI_Settings")
            Self.window("com_apple_SwiftUI_Settings")?.close()
        }
        if let first = model.workspaces.first, model.workspaces.count > 1 {
            model.onlyWorkspace = first.id
            await shoot("06-workspace")
            model.onlyWorkspace = nil
        }
        if let live = model.live.first?.key {
            model.selected = live
            model.join(live)
            await wait { model.meeting?.phase == .prejoin }
            await shoot("07-prejoin", window: "call")
            model.enterCall(microphone: true, camera: false)
            await wait { model.meeting?.phase == .live }
            try? await Task.sleep(for: .seconds(2))
            await shoot("08-call", window: "call")
            board.speakerView = true
            model.engine.meetingCaptions(on: true)
            try? await Task.sleep(for: .seconds(3))
            await shoot("14-speaker", window: "call")
            board.choosesScreen = true
            await shoot("15-screen", window: "call", sheet: true)
            board.choosesScreen = false
            board.speakerView = false
            model.engine.meetingCaptions(on: false)
            try? await Task.sleep(for: .milliseconds(500))
            board.panel = .chat
            model.chatDraft = model.meeting?.title ?? ""
            await shoot("09-chat", window: "call")
            board.panel = .people
            await shoot("10-people", window: "call")
            board.panel = .chat
            await shoot("18-draft", window: "call")
            board.panel = nil
            model.engine.meetingRecord(on: true)
            await wait { model.meeting?.captureLabel != nil }
            model.showsCall = false
            await shoot("11-call-bar")
            await wait { Self.mini != nil }
            if write(Self.mini, "16-mini", in: folder) { shots.append("16-mini") }
            model.engine.leaveMeeting()
        }
        try? (shots.joined(separator: "\n") + "\n").write(to: folder.appendingPathComponent("tour.txt"), atomically: true, encoding: .utf8)
    }

    private static func wait(_ ready: () -> Bool) async {
        for _ in 0..<60 where !ready() {
            try? await Task.sleep(for: .milliseconds(250))
        }
    }

    /// The small window of a call whose own window is closed.
    private static var mini: NSWindow? { NSApp.windows.first { $0.isVisible && $0 is NSPanel && $0.level == .floating } }

    /// The window of a scene, by the id SwiftUI puts at the front of its identifier.
    private static func window(_ id: String) -> NSWindow? {
        NSApp.windows.first { $0.isVisible && $0.identifier?.rawValue.hasPrefix(id) == true }
    }

    /// The window as the screen shows it, glass included, while the system lets the program record
    /// the screen; otherwise as it draws itself (`cacheDisplay`, no permission needed), where the
    /// glass of macOS 26 comes out as plain white.
    private static func write(_ window: NSWindow?, _ name: String, in folder: URL) -> Bool {
        guard let window else { return false }
        let file = folder.appendingPathComponent(name + ".png")
        if CGPreflightScreenCaptureAccess() {
            let shot = Process()
            shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            shot.arguments = ["-x", "-o", "-l\(window.windowNumber)", file.path]
            if (try? shot.run()) != nil {
                shot.waitUntilExit()
                if shot.terminationStatus == 0 && FileManager.default.fileExists(atPath: file.path) { return true }
            }
        }
        guard let view = window.contentView?.superview ?? window.contentView,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return false }
        view.cacheDisplay(in: view.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return false }
        return (try? png.write(to: file)) != nil
    }
}
