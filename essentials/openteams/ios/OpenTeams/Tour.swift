import SwiftUI
import UIKit

/// `OPENTEAMS_TOUR=DIR` (with `--demo`): walks through the main screens, keeps a picture of each
/// in DIR and writes what it measured (start to first frame, late frames while scrolling) to
/// DIR/tour.txt, then quits. CI runs it in the simulator to show what a change looks like.
@MainActor
enum Tour {
    static var folder: URL? {
        guard let dir = ProcessInfo.processInfo.environment["OPENTEAMS_TOUR"], !dir.isEmpty else { return nil }
        return URL(fileURLWithPath: dir, isDirectory: true)
    }

    static func run(_ model: AppModel) {
        guard let folder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        note("tour start", folder)
        Task { @MainActor in
            while model.account.phase != .ready || !model.sidebar.loaded { try? await Task.sleep(for: .milliseconds(100)) }
            try? await Task.sleep(for: .seconds(1.5))
            if let launch = Metrics.launchToFrame { note(String(format: "start to first frame: %.0f ms", launch), folder) }
            shot("01-start", folder)
            if let ben = model.engine.profile(person: "p-ben")?.person {
                model.ring = RingView(workspace: model.account.current ?? "", workspaceName: "", channel: "d-ben", caller: ben)
                try? await Task.sleep(for: .seconds(1.2))
                shot("01b-ring", folder)
                model.ring = nil
                try? await Task.sleep(for: .seconds(0.6))
            }

            model.catchingUp = true
            try? await Task.sleep(for: .seconds(2))
            shot("01c-catch-up", folder)
            NotificationCenter.default.post(name: .tourCatchUp, object: nil)
            try? await Task.sleep(for: .seconds(2))
            shot("01d-catch-up-next", folder)
            model.catchingUp = false
            try? await Task.sleep(for: .seconds(1))

            model.engine.open(channel: "c-produkt")
            model.show(channel: "c-produkt")
            try? await Task.sleep(for: .seconds(2.5))
            shot("02-channel", folder)
            if let file = ViewerImage.of(model.conversation).last {
                model.viewing = ImageViewing(file: file.id, thread: false)
                try? await Task.sleep(for: .seconds(1.5))
                shot("02e-image", folder)
                model.viewing = nil
                try? await Task.sleep(for: .seconds(1))
            }

            let measured: String = await withCheckedContinuation { cont in
                var resumed = false
                let finish = { (result: String) in
                    guard !resumed else { return }
                    resumed = true
                    cont.resume(returning: result)
                }
                NotificationCenter.default.post(name: .tourScroll, object: finish as (String) -> Void)
                DispatchQueue.main.asyncAfter(deadline: .now() + 15) { finish("no message list in view") }
            }
            note("scroll: \(measured)", folder)
            try? await Task.sleep(for: .seconds(1))

            if let m = model.conversation?.messages.last(where: { $0.replies > 0 }) {
                model.engine.openThread(message: m.id)
                try? await Task.sleep(for: .seconds(2.5))
                shot("03-thread", folder)
                model.engine.closeThread()
                try? await Task.sleep(for: .seconds(1.5))
            }

            if let m = model.conversation?.messages.last(where: { !$0.notice }) { model.engine.save(message: m.id, saved: true) }
            NotificationCenter.default.post(name: .tourList, object: AppModel.threadsRoute)
            try? await Task.sleep(for: .seconds(2.5))
            shot("03c-threads", folder)
            if let row = model.threads.items.first {
                model.engine.openThread(message: row.root.id)
                try? await Task.sleep(for: .seconds(2.5))
                shot("03d-threads-open", folder)
                model.engine.closeThread()
                try? await Task.sleep(for: .seconds(1.5))
            }
            NotificationCenter.default.post(name: .tourList, object: AppModel.savedRoute)
            try? await Task.sleep(for: .seconds(2.5))
            shot("03e-saved", folder)
            model.engine.open(channel: "c-produkt")
            model.show(channel: "c-produkt")
            try? await Task.sleep(for: .seconds(2))

            NotificationCenter.default.post(name: .tourMembers, object: nil)
            try? await Task.sleep(for: .seconds(1.5))
            shot("03b-members", folder)
            NotificationCenter.default.post(name: .tourMembers, object: nil)
            try? await Task.sleep(for: .seconds(1))

            NotificationCenter.default.post(name: .tourCompose, object: "Danke @Be")
            try? await Task.sleep(for: .seconds(2))
            shot("04-mention", folder)
            NotificationCenter.default.post(name: .tourCompose, object: "")
            dismissKeyboard()
            try? await Task.sleep(for: .seconds(1))

            if let m = model.conversation?.messages.last(where: { $0.bot == nil && !$0.mine }) {
                model.showProfile(m.author.id)
                try? await Task.sleep(for: .seconds(1.5))
                shot("04b-profile", folder)
                model.profile = nil
                try? await Task.sleep(for: .seconds(1))
            }

            model.engine.clearStatus()
            try? await Task.sleep(for: .seconds(1))
            model.editingStatus = true
            try? await Task.sleep(for: .seconds(1.5))
            shot("04c-status-new", folder)
            model.editingStatus = false
            try? await Task.sleep(for: .seconds(1))

            let eight = Calendar.current.nextDate(after: Date(), matching: DateComponents(hour: 8, minute: 0), matchingPolicy: .nextTime) ?? Date()
            model.engine.setStatus(text: "Nicht erreichbar", emoji: "", busy: true, end: .at(seconds: Int64(eight.timeIntervalSince1970)))
            try? await Task.sleep(for: .seconds(1))
            model.editingStatus = true
            try? await Task.sleep(for: .seconds(1.5))
            shot("04c-status", folder)
            model.editingStatus = false
            try? await Task.sleep(for: .seconds(1))

            NotificationCenter.default.post(name: .tourSheet, object: Sheet.search.rawValue)
            try? await Task.sleep(for: .seconds(1.2))
            NotificationCenter.default.post(name: .tourSearch, object: "Release")
            try? await Task.sleep(for: .seconds(2))
            shot("05-search", folder)
            NotificationCenter.default.post(name: .tourSheet, object: "")
            try? await Task.sleep(for: .seconds(1.2))

            model.engine.openHuddle(channel: "c-vertrieb", microphoneDevice: nil, speakerDevice: nil)
            try? await Task.sleep(for: .seconds(3))
            shot("05b-huddle", folder)
            model.call.open = false
            try? await Task.sleep(for: .seconds(1.2))
            shot("05c-huddle-bar", folder)
            model.engine.leaveMeeting()
            try? await Task.sleep(for: .seconds(1))

            if model.assistant.available {
                model.engine.toggleAssistantBeside()
                try? await Task.sleep(for: .seconds(1.5))
                NotificationCenter.default.post(name: .tourAssistant, object: "Fass das Wichtigste zusammen")
                try? await Task.sleep(for: .seconds(4))
                shot("05d-assistant-beside", folder)
                model.engine.openAssistant(chat: model.assistant.chat.id)
                try? await Task.sleep(for: .seconds(2.5))
                shot("05e-assistant-chat", folder)
                model.engine.allAssistantChats()
                try? await Task.sleep(for: .seconds(1.5))
                shot("05f-assistant-chats", folder)
                model.engine.closeAssistant()
                try? await Task.sleep(for: .seconds(1.5))
            }

            model.engine.startMeeting()
            try? await Task.sleep(for: .seconds(3))
            shot("05g-meeting-prejoin", folder)
            model.call.join()
            try? await Task.sleep(for: .seconds(4))
            shot("05h-meeting", folder)
            model.engine.meetingHand(raised: true)
            model.engine.meetingReact(emoji: "🎉")
            model.engine.meetingCaptions(on: true)
            try? await Task.sleep(for: .seconds(1.5))
            shot("05i-meeting-hand", folder)
            model.call.layout = .speaker
            try? await Task.sleep(for: .seconds(1.5))
            shot("05j-meeting-speaker", folder)
            model.call.layout = .gallery
            model.call.panel = .chat
            try? await Task.sleep(for: .seconds(1.5))
            shot("05k-meeting-chat", folder)
            model.call.panel = .people
            try? await Task.sleep(for: .seconds(1.5))
            shot("05l-meeting-people", folder)
            model.call.panel = nil
            try? await Task.sleep(for: .seconds(1))
            model.engine.leaveMeeting()
            try? await Task.sleep(for: .seconds(1.5))

            for window in windows { window.overrideUserInterfaceStyle = .dark }
            try? await Task.sleep(for: .seconds(1.5))
            shot("06-dark", folder)

            NotificationCenter.default.post(name: .tourHome, object: nil)
            try? await Task.sleep(for: .seconds(1.5))
            shot("07-home-dark", folder)
            NotificationCenter.default.post(name: .tourActivity, object: nil)
            try? await Task.sleep(for: .seconds(1.5))
            shot("07b-activity", folder)
            NotificationCenter.default.post(name: .tourHome, object: nil)
            try? await Task.sleep(for: .seconds(1))
            NotificationCenter.default.post(name: .tourDrawer, object: nil)
            try? await Task.sleep(for: .seconds(1.2))
            shot("08-workspaces", folder)
            note("tour done", folder)
            exit(0)
        }
    }

    private static var windows: [UIWindow] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    }

    private static func dismissKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    private static func shot(_ name: String, _ folder: URL) {
        guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else {
            note("tour \(name): no window", folder)
            return
        }
        let format = UIGraphicsImageRendererFormat(for: window.traitCollection)
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        do {
            try image.pngData()?.write(to: folder.appendingPathComponent("\(name).png"))
            note("tour \(name)", folder)
        } catch {
            note("tour \(name): \(error.localizedDescription)", folder)
        }
    }

    static func note(_ line: String, _ folder: URL) {
        let file = folder.appendingPathComponent("tour.txt")
        let data = Data((line + "\n").utf8)
        if let handle = try? FileHandle(forWritingTo: file) {
            handle.seekToEndOfFile()
            handle.write(data)
            try? handle.close()
        } else {
            try? data.write(to: file)
        }
    }
}

extension Notification.Name {
    static let tourSheet = Notification.Name("OpenTeamsTourSheet")
    static let tourMembers = Notification.Name("OpenTeamsTourMembers")
    static let tourHome = Notification.Name("OpenTeamsTourHome")
    static let tourDrawer = Notification.Name("OpenTeamsTourDrawer")
    static let tourList = Notification.Name("OpenTeamsTourList")
    static let tourActivity = Notification.Name("OpenTeamsTourActivity")
}
