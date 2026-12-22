import AppKit
import SwiftUI

/// `OPENTEAMS_TOUR=DIR` (with `--demo`): walks through the main states of the window and keeps a picture
/// of each in DIR, then quits. CI uses it to show what a change looks like.
@MainActor
enum Tour {
    /// An environment variable, not an argument: AppKit takes a path among the arguments for a
    /// document to open, and SwiftUI then leaves the main window closed.
    static var folder: URL? {
        guard let dir = ProcessInfo.processInfo.environment["OPENTEAMS_TOUR"], !dir.isEmpty else { return nil }
        return URL(fileURLWithPath: dir, isDirectory: true)
    }

    static func run(_ model: AppModel) {
        guard let folder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        note("tour start", folder)
        Task { @MainActor in
            while model.account.phase != .ready || !model.sidebar.loaded { try? await Task.sleep(for: .milliseconds(200)) }
            try? await Task.sleep(for: .seconds(2))
            shot("01-start", folder)
            model.engine.open(channel: "c-produkt")
            try? await Task.sleep(for: .seconds(3))
            shot("02-channel", folder)
            if let file = ViewerImage.of(model.conversation).last {
                model.viewing = ImageViewing(file: file.id, thread: false)
                try? await Task.sleep(for: .seconds(1))
                shot("02e-image", folder)
                model.viewing = nil
                try? await Task.sleep(for: .seconds(0.5))
            }
            // Who gave a reaction, on the newest message, which is in view: the tour's own 👍 next to
            // the others', taken back afterwards.
            if let m = model.conversation?.messages.last {
                model.engine.react(message: m.id, emoji: "👍")
                try? await Task.sleep(for: .seconds(1))
                NotificationCenter.default.post(name: .tourReaction, object: "\(m.id) 👍")
                try? await Task.sleep(for: .seconds(1))
                shot("02d-reacted", folder)
                NotificationCenter.default.post(name: .tourReaction, object: "\(m.id) 👍")
                model.engine.react(message: m.id, emoji: "👍")
                try? await Task.sleep(for: .seconds(0.8))
            }
            model.place = .direct
            try? await Task.sleep(for: .seconds(1))
            shot("02a-dms", folder)
            model.place = .activity
            try? await Task.sleep(for: .seconds(1.5))
            shot("02b-activity", folder)
            model.place = .home
            model.notificationsBlocked = true
            try? await Task.sleep(for: .seconds(1))
            shot("02c-notifications-off", folder)
            model.notificationsBlocked = false
            if let m = model.conversation?.messages.last(where: { $0.replies > 0 }) {
                model.engine.openThread(message: m.id)
                try? await Task.sleep(for: .seconds(2.5))
                shot("03-thread", folder)
            }
            model.engine.show(showing: .threads)
            try? await Task.sleep(for: .seconds(2))
            shot("03a-threads", folder)
            if let row = model.threads.items.first {
                model.engine.openThread(message: row.root.id)
                try? await Task.sleep(for: .seconds(2))
                shot("03b-threads-open", folder)
            }
            if let m = model.conversation?.messages.last(where: { !$0.notice }) { model.engine.save(message: m.id, saved: true) }
            model.engine.show(showing: .saved)
            try? await Task.sleep(for: .seconds(2))
            shot("03c-saved", folder)
            model.engine.goBack()
            model.engine.goBack()
            try? await Task.sleep(for: .seconds(1.5))
            NotificationCenter.default.post(name: .tourSearch, object: "Release")
            try? await Task.sleep(for: .seconds(2.5))
            shot("04-search", folder)
            NotificationCenter.default.post(name: .tourSearch, object: "")
            model.engine.closeThread()
            try? await Task.sleep(for: .seconds(1))
            NotificationCenter.default.post(name: .tourPeople, object: nil)
            try? await Task.sleep(for: .seconds(1.5))
            shot("05-people", folder)
            NotificationCenter.default.post(name: .tourPeople, object: nil)
            NotificationCenter.default.post(name: .tourAddPeople, object: nil)
            try? await Task.sleep(for: .seconds(1.5))
            shot("05a-add-people", folder)
            NotificationCenter.default.post(name: .tourAddPeople, object: nil)
            try? await Task.sleep(for: .seconds(0.8))
            if let m = model.conversation?.messages.last(where: { !$0.compact && $0.bot == nil && !$0.mine }) {
                NotificationCenter.default.post(name: .tourProfile, object: m.id)
                try? await Task.sleep(for: .seconds(1.5))
                shot("05b-profile", folder)
                // A click on the picture while its card is up opens the profile, at the first click.
                let clicked = click("profile:\(m.id)")
                try? await Task.sleep(for: .seconds(1.5))
                note("tour click under the card: \(clicked ? "sent" : "no link found"), profile \(model.profileOpen ? "open" : "closed")", folder)
                shot("05c-profile-pane", folder)
                model.closeProfile()
                try? await Task.sleep(for: .seconds(0.8))
            }
            let eight = Calendar.current.nextDate(after: Date(), matching: DateComponents(hour: 8, minute: 0), matchingPolicy: .nextTime) ?? Date()
            model.engine.setStatus(text: "Nicht erreichbar", emoji: "", busy: true, end: .at(seconds: Int64(eight.timeIntervalSince1970)))
            try? await Task.sleep(for: .seconds(1))
            NotificationCenter.default.post(name: .tourStatus, object: false)
            try? await Task.sleep(for: .seconds(1.5))
            shot("05d-account", folder)
            NotificationCenter.default.post(name: .tourStatus, object: true)
            try? await Task.sleep(for: .seconds(1.5))
            shot("05e-status", folder)
            NotificationCenter.default.post(name: .tourStatus, object: nil)
            try? await Task.sleep(for: .seconds(0.8))
            NotificationCenter.default.post(name: .tourCompose, object: "Danke @Be")
            try? await Task.sleep(for: .seconds(2))
            shot("06-mention", folder)
            NotificationCenter.default.post(name: .tourCompose, object: "Kurz an alle @h")
            try? await Task.sleep(for: .seconds(2))
            shot("06a-everyone", folder)
            NotificationCenter.default.post(name: .tourCompose, object: Self.draft)
            NotificationCenter.default.post(name: .tourFormat, object: true)
            if let picture = Self.picture() { model.engine.attachFile(thread: false, path: picture.path) }
            try? await Task.sleep(for: .seconds(2.5))
            shot("06b-composer", folder)
            NotificationCenter.default.post(name: .tourCompose, object: "")
            NotificationCenter.default.post(name: .tourFormat, object: false)
            model.engine.sendMessage(thread: false, text: Self.draft + "\n```\nnpm run release -- --tag 2.4\n```", alsoInChannel: false)
            try? await Task.sleep(for: .seconds(2.5))
            shot("06c-formatted", folder)
            // A mention leads to the person as the author's name does: a card, then the profile.
            if let ben = model.rows.compactMap(\.person).first(where: { $0.name.hasPrefix("Ben") }) {
                model.engine.sendMessage(thread: false, text: "Danke \(mentionText(person: ben))für die Zahlen!", alsoInChannel: false)
                try? await Task.sleep(for: .seconds(2))
                NotificationCenter.default.post(name: .tourProfile, object: "mention:\(ben.id)")
                try? await Task.sleep(for: .seconds(1.5))
                shot("06d-mention-card", folder)
                let clicked = click("profile:mention:\(ben.id)")
                try? await Task.sleep(for: .seconds(1.5))
                note("tour click on the mention: \(clicked ? "sent" : "no link found"), profile \(model.profileOpen ? "open" : "closed") for \(model.profile?.person.name ?? "nobody")", folder)
                shot("06e-mention-profile", folder)
                model.closeProfile()
                try? await Task.sleep(for: .seconds(0.8))
            }
            // A link stands out in the link colour and underlines under the pointer.
            model.engine.sendMessage(thread: false, text: "Die Folien: [Roadmap Q1](\(Self.link)), alles andere unter https://openbase.one/drive", alsoInChannel: false)
            try? await Task.sleep(for: .seconds(2))
            NotificationCenter.default.post(name: .tourLink, object: Self.link)
            try? await Task.sleep(for: .seconds(1))
            shot("06f-link-hover", folder)
            NotificationCenter.default.post(name: .tourLink, object: "")
            withAnimation(.snappy(duration: 0.18)) { model.switcher = true }
            try? await Task.sleep(for: .seconds(1.5))
            shot("07-switcher", folder)
            model.switcher = false
            model.shortcuts = true
            try? await Task.sleep(for: .seconds(1.5))
            shot("08-shortcuts", folder)
            model.shortcuts = false
            try? await Task.sleep(for: .seconds(0.8))
            model.engine.openAssistant(chat: nil)
            try? await Task.sleep(for: .seconds(2))
            shot("10-assistant-chat", folder)
            model.engine.allAssistantChats()
            try? await Task.sleep(for: .seconds(1.5))
            shot("11-assistant-chats", folder)
            model.engine.open(channel: "c-produkt")
            try? await Task.sleep(for: .seconds(1.5))
            model.engine.toggleAssistantBeside()
            try? await Task.sleep(for: .seconds(1.5))
            NotificationCenter.default.post(name: .tourAssistant, object: "Fass das Wichtigste zusammen")
            try? await Task.sleep(for: .seconds(4))
            shot("12-assistant-beside", folder)
            NotificationCenter.default.post(name: .tourAssistant, object: "Entwirf eine Antwort")
            try? await Task.sleep(for: .seconds(4))
            shot("13-assistant-draft", folder)
            model.engine.closeAssistant()
            model.engine.open(channel: "c-produkt")
            try? await Task.sleep(for: .seconds(1))
            model.engine.startMeeting()
            try? await Task.sleep(for: .seconds(2.5))
            shot("14-meeting-prejoin", folder)
            model.meeting.join()
            try? await Task.sleep(for: .seconds(3.5))
            shot("15-meeting", folder)
            model.meeting.toggleScreen()
            try? await Task.sleep(for: .seconds(2.5))
            shot("15a-meeting-share", folder)
            model.meeting.choosingScreen = false
            try? await Task.sleep(for: .seconds(1))
            model.engine.meetingHand(raised: true)
            model.engine.meetingReact(emoji: "🎉")
            model.engine.meetingCaptions(on: true)
            model.engine.meetingCaption(text: "Dann gehen wir die Release-Liste einmal durch.", finalText: true)
            model.meeting.toggle(.chat)
            model.engine.meetingChat(text: "Ich teile gleich die Folien.")
            try? await Task.sleep(for: .seconds(2.5))
            shot("16-meeting-chat", folder)
            model.meeting.toggle(.people)
            try? await Task.sleep(for: .seconds(1.5))
            shot("17-meeting-people", folder)
            model.meeting.panel = nil
            model.meeting.layout = .speaker
            try? await Task.sleep(for: .seconds(1.5))
            shot("18-meeting-speaker", folder)
            model.meeting.layout = .gallery
            model.meeting.showMini()
            try? await Task.sleep(for: .seconds(1.5))
            shot("19-meeting-mini", folder)
            model.meeting.leave()
            try? await Task.sleep(for: .seconds(1))
            model.engine.open(channel: "c-vertrieb")
            try? await Task.sleep(for: .seconds(1.5))
            shot("20-huddle-running", folder)
            model.meeting.huddle(channel: "c-vertrieb")
            try? await Task.sleep(for: .seconds(3))
            shot("21-huddle", folder)
            model.meeting.leave()
            try? await Task.sleep(for: .seconds(1))
            if let ben = model.engine.profile(person: "p-ben")?.person {
                let ring = RingView(workspace: model.account.current ?? "", workspaceName: "", channel: "d-ben", caller: ben)
                Ringer.shared.show(ring, model: model)
                try? await Task.sleep(for: .seconds(1.5))
                shot("22-ring", folder)
                Ringer.shared.show(nil, model: model)
            }
            NSApp.appearance = NSAppearance(named: .darkAqua)
            try? await Task.sleep(for: .seconds(2))
            shot("09-dark", folder)
            NSApp.terminate(nil)
        }
    }

    /// A click in the middle of the view with this identifier, through the app's own event
    /// queue, as a click of the person arrives.
    private static func click(_ id: String) -> Bool {
        func find(_ view: NSView?) -> NSView? {
            guard let view else { return nil }
            if view.identifier?.rawValue == id { return view }
            return view.subviews.lazy.compactMap(find).first
        }
        let windows = NSApp.windows.filter { $0.isVisible && $0.contentView != nil }
        guard let window = windows.max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }),
              let mark = find(window.contentView?.superview ?? window.contentView) else { return false }
        let at = mark.convert(CGPoint(x: mark.bounds.midX, y: mark.bounds.midY), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            if let event = NSEvent.mouseEvent(
                with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
            ) {
                NSApp.postEvent(event, atStart: false)
            }
        }
        return true
    }

    private static let link = "https://openbase.one/drive/roadmap-q1"

    private static let draft = "Release **morgen** um _10 Uhr_:\n- Changelog ist fertig\n- ~~Demo~~ Video aufnehmen\n> Bitte bis 9 Uhr Bescheid geben"

    private static func picture() -> URL? {
        let image = NSImage(size: NSSize(width: 480, height: 300), flipped: false) { rect in
            NSGradient(colors: [.systemIndigo, .systemTeal])?.draw(in: rect, angle: 30)
            return true
        }
        guard let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
            return nil
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Entwurf.png")
        return (try? png.write(to: url)) == nil ? nil : url
    }

    /// The main window, then each popover or panel open above it as NAME-2, NAME-3, ….
    private static func shot(_ name: String, _ folder: URL) {
        let windows = NSApp.windows
            .filter { $0.isVisible && $0.contentView != nil && $0.frame.width > 40 }
            .sorted { $0.frame.width * $0.frame.height > $1.frame.width * $1.frame.height }
        if windows.isEmpty { note("tour \(name): no window (\(NSApp.windows.count) windows)", folder) }
        for (i, window) in windows.enumerated() {
            capture(window, i == 0 ? name : "\(name)-\(i + 1)", folder)
        }
    }

    private static func capture(_ window: NSWindow, _ name: String, _ folder: URL) {
        guard let view = window.contentView?.superview ?? window.contentView else { return }
        guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else {
            note("tour \(name): no bitmap for \(view.bounds)", folder)
            return
        }
        view.cacheDisplay(in: view.bounds, to: rep)
        do {
            try rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("\(name).png"))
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
    static let tourSearch = Notification.Name("OpenTeamsTourSearch")
    static let tourCompose = Notification.Name("OpenTeamsTourCompose")
    static let tourFormat = Notification.Name("OpenTeamsTourFormat")
    static let tourPeople = Notification.Name("OpenTeamsTourPeople")
    static let tourAddPeople = Notification.Name("OpenTeamsTourAddPeople")
    static let tourProfile = Notification.Name("OpenTeamsTourProfile")
    /// Who gave a reaction: the object is "MESSAGE EMOJI".
    static let tourReaction = Notification.Name("OpenTeamsTourReaction")
    /// Shows the link to this address as under the pointer.
    static let tourLink = Notification.Name("OpenTeamsTourLink")
    /// The account's popover: `false` shows it, `true` with "Set status", `nil` closes it.
    static let tourStatus = Notification.Name("OpenTeamsTourStatus")
}
