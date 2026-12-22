import AppKit
import SwiftUI

@main
struct OpenMeetApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    @State private var board = Board()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        Window("Meet", id: "main") {
            MacRoot()
                .environment(model)
                .environment(board)
                .frame(minWidth: 820, minHeight: 540)
                .onOpenURL { model.engine.openLink(url: $0.absoluteString) }
        }
        .defaultSize(width: 1120, height: 740)
        .onChange(of: phase) { _, new in
            if new == .active { model.cameToFront() }
        }
        .commands {
            let ready = model.account.phase == .ready
            CommandGroup(replacing: .newItem) {
                Button(L("New meeting")) { model.showsNew = true }
                    .keyboardShortcut("n")
                    .disabled(!ready || model.workspaces.isEmpty)
                Button(L("Schedule a meeting")) {
                    if let space = model.shownWorkspace ?? model.workspaces.first?.id { model.planning = Planning(workspace: space) }
                }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                .disabled(!ready || model.workspaces.isEmpty)
                Button(L("Join with a code")) { model.showsJoin = true }
                    .keyboardShortcut("j")
                    .disabled(!ready || model.workspaces.isEmpty)
            }
            CommandGroup(before: .toolbar) {
                Button(L("Refresh")) { model.engine.refresh() }
                    .keyboardShortcut("r")
                    .disabled(!ready)
                Divider()
                // The workspaces of the menu at the sidebar's foot, so the menu bar has every command.
                let spaces = model.workspaces
                if spaces.count > 1 {
                    Toggle(L("All workspaces"), isOn: Binding(
                        get: { model.shownWorkspace == nil },
                        set: { _ in model.onlyWorkspace = nil }
                    ))
                    .keyboardShortcut("0", modifiers: [.control, .command])
                    .disabled(!ready)
                    ForEach(Array(spaces.prefix(9).enumerated()), id: \.element.id) { index, space in
                        Toggle(space.name, isOn: Binding(
                            get: { model.shownWorkspace == space.id },
                            set: { _ in model.onlyWorkspace = space.id }
                        ))
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: [.control, .command])
                        .disabled(!ready)
                    }
                    Divider()
                }
            }
            CommandMenu(L("Meeting")) {
                let inCall = model.meeting.flatMap { $0.phase == .live || $0.phase == .reconnecting ? $0 : nil }
                Button(inCall?.microphone == false ? L("Unmute") : L("Mute")) {
                    if let inCall { model.engine.meetingMicrophone(on: !inCall.microphone) }
                }
                .keyboardShortcut("d")
                .disabled(inCall == nil)
                Button(inCall?.camera == true ? L("Turn camera off") : L("Turn camera on")) {
                    if let inCall { model.engine.meetingCamera(on: !inCall.camera) }
                }
                .keyboardShortcut("e")
                .disabled(inCall == nil)
                Button(inCall?.hand == true ? L("Lower hand") : L("Raise hand")) {
                    if let inCall { model.engine.meetingHand(raised: !inCall.hand) }
                }
                .keyboardShortcut("h", modifiers: [.command, .control])
                .disabled(inCall == nil)
                Button(inCall?.screen == true ? L("Stop sharing") : L("Share screen")) {
                    if inCall?.screen == true {
                        model.engine.meetingStopScreen()
                    } else {
                        CallDesk.shared.front()
                        board.choosesScreen = true
                    }
                }
                .keyboardShortcut("s", modifiers: [.command, .shift])
                .disabled(inCall == nil)
                Button(inCall?.captions == true ? L("Turn off captions") : L("Turn on captions")) {
                    if let inCall { model.engine.meetingCaptions(on: !inCall.captions) }
                }
                .disabled(inCall == nil)
                Toggle(L("Speaker view"), isOn: $board.speakerView)
                    .disabled(inCall == nil)
                Divider()
                Button(L("Show the call")) { model.showsCall = true }
                    .disabled(model.meeting == nil)
                Button(L("Leave")) { model.engine.leaveMeeting() }
                    .disabled(model.meeting == nil)
            }
        }
        Window(L("Meeting"), id: "call") {
            CallWindow()
                .environment(model)
                .environment(board)
                .frame(minWidth: 640, minHeight: 440)
        }
        .defaultSize(width: 1040, height: 680)
        Window(L("Recordings"), id: "recordings") {
            RecordingsWindow()
                .environment(model)
                .frame(minWidth: 460, minHeight: 320)
        }
        .defaultSize(width: 560, height: 480)
        Settings { SettingsView().environment(model) }
    }
}

/// What the windows share beyond the engine's views: the search over the meetings, the call's
/// side panel and screen chooser (kept here so the menu bar and the tour can open them), its
/// layout, and since when the person is in the call.
@Observable
@MainActor
final class Board {
    var query = ""
    var panel: CallPanel?
    var inCallSince: Date?
    /// Whoever speaks large in the call; a call starts in the layout the person prefers.
    var speakerView = false
    var choosesScreen = false
    @ObservationIgnored var session: UInt64?

    /// Whether a meeting's title matches what the search field holds; all do while it is empty.
    func matches(_ title: String) -> Bool {
        let words = query.trimmingCharacters(in: .whitespaces)
        return words.isEmpty || title.localizedStandardContains(words)
    }
}

enum CallPanel {
    case people
    case chat
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    /// Started from a shell (`swift run`, the tour) the program is no app bundle yet; it still
    /// gets a Dock icon and the front.
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
