import AppKit
import SwiftUI

/// `CALENDAR_TOUR=DIR` (with `--demo`): walks through the week, the month, the day, an open event,
/// the editor, one workspace alone, a new event in its popover and an event dragged an
/// hour later, keeps a picture of each in DIR, lists them in `tour.txt` and quits.
@MainActor
enum Tour {
    static func start(model: AppModel, board: Board) {
        guard model.demo, let dir = ProcessInfo.processInfo.environment["CALENDAR_TOUR"], !dir.isEmpty else { return }
        let folder = URL(fileURLWithPath: dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Task { @MainActor in
            await run(model: model, board: board, folder: folder)
            NSApp.terminate(nil)
            // A sheet still closing can hold the quit back; the tour is over either way.
            try? await Task.sleep(for: .seconds(3))
            exit(0)
        }
    }

    private static func run(model: AppModel, board: Board, folder: URL) async {
        var shots: [String] = []
        func shoot(_ name: String, sheet: Bool = false, popover: Bool = false) async {
            try? await Task.sleep(for: .milliseconds(900))
            if save(name, sheet: sheet, in: folder) { shots.append(name) }
            if popover, savePopover(name + "-2", in: folder) { shots.append(name + "-2") }
        }
        await wait { model.account.phase == .ready && !model.events.loading && !model.events.items.isEmpty }
        board.span = .week
        await shoot("01-week")
        board.span = .threeDays
        await shoot("01-three-days")
        board.span = .schedule
        await shoot("01-schedule")
        board.span = .month
        await shoot("02-month")
        board.span = .day
        await shoot("03-day")
        board.span = .week
        let week = board.range(model)
        let pick = model.events.items.first { !$0.allDay && $0.start >= week.from.seconds && $0.start < week.to.seconds && $0.title.count > 3 }
        if let pick {
            model.selected = pick.key
            await wait { model.event?.row.key == pick.key && model.event?.loading == false }
            await shoot("04-event")
            if let event = model.event {
                model.edit(event)
                await shoot("05-editor", sheet: true)
                model.editing = nil
            }
            model.selected = nil
        }
        if let first = model.workspaces.first, model.workspaces.count > 1 {
            model.onlyWorkspace = first.id
            await shoot("07-workspace")
            model.onlyWorkspace = nil
        }
        board.span = .week
        let day = board.days(model)[2]
        if let start = Calendar.current.date(byAdding: .hour, value: 13, to: day) {
            board.newEvent(model, start: start, end: start.addingTimeInterval(3600), anchor: QuickAnchor(day: Days.key(day), top: 13 * TimeGrid.hour, height: TimeGrid.hour))
            await shoot("08-new", popover: true)
            board.quick = nil
            board.anchor = nil
        }
        let shown = board.range(model)
        if let moved = model.events.items.first(where: { !$0.allDay && $0.editable && !$0.recurring && $0.start >= shown.from.seconds && $0.start < shown.to.seconds }) {
            model.selected = moved.key
            await wait { model.event?.row.key == moved.key && model.event?.loading == false }
            board.drag = Drag(key: moved.key, day: Days.key(Date(seconds: moved.start)), minutes: 60)
            board.drop(model)
            await shoot("09-moved")
            model.selected = nil
        }
        try? (shots.joined(separator: "\n") + "\n").write(to: folder.appendingPathComponent("tour.txt"), atomically: true, encoding: .utf8)
    }

    private static func wait(_ ready: () -> Bool) async {
        for _ in 0..<60 where !ready() {
            try? await Task.sleep(for: .milliseconds(250))
        }
    }

    /// The popover open above the window: the second largest window on screen.
    private static func savePopover(_ name: String, in folder: URL) -> Bool {
        let windows = NSApp.windows
            .filter { $0.isVisible && $0.contentView != nil && $0.frame.width > 40 }
            .sorted { $0.frame.width * $0.frame.height > $1.frame.width * $1.frame.height }
        guard windows.count > 1 else { return false }
        return write(windows[1], name, in: folder)
    }

    /// The window as it draws, without the screen: `cacheDisplay` needs no screen-recording
    /// permission.
    private static func save(_ name: String, sheet: Bool, in folder: URL) -> Bool {
        let windows = NSApp.windows.filter { $0.isVisible && $0.sheetParent == nil && !($0 is NSPanel) }
        guard let main = windows.max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }),
              let window = sheet ? main.attachedSheet : main else { return false }
        return write(window, name, in: folder)
    }

    private static func write(_ window: NSWindow, _ name: String, in folder: URL) -> Bool {
        guard let view = window.contentView?.superview ?? window.contentView,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return false }
        view.cacheDisplay(in: view.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return false }
        return (try? png.write(to: folder.appendingPathComponent(name + ".png"))) != nil
    }
}
