import AppKit
import SwiftUI

struct MacRoot: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        @Bindable var model = model
        ZStack {
            switch model.account.phase {
            case .starting:
                Platform.background
            case .signedOut, .signingIn:
                SignInView()
            case .ready:
                MainView()
            }
        }
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack(spacing: 14) {
                    Text(notice).multilineTextAlignment(.center)
                    if let removed = model.removed {
                        Button(L("Undo")) {
                            model.engine.restore(key: removed)
                            model.notice = nil
                        }
                        .buttonStyle(.link)
                        .fontWeight(.semibold)
                    }
                }
                    .font(.callout)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .sheet(isPresented: $model.showsNew) { NewMeetingSheet().environment(model) }
        .sheet(isPresented: $model.showsJoin) { JoinSheet().environment(model) }
        .sheet(item: $model.planning) { PlanSheet(planning: $0).environment(model) }
        .sheet(isPresented: entering) {
            if let entering = model.entering { EnteringSheet(entering: entering).environment(model) }
        }
        // The call has a window of its own; the model asks for it as the phone asks for its cover.
        .onChange(of: model.showsCall) { _, shows in
            if shows { openWindow(id: "call") }
        }
        .onChange(of: model.meeting?.phase, initial: true) { board.follow(model) }
        .task { Tour.start(model: model, board: board, openWindow: openWindow) }
    }

    private var entering: Binding<Bool> {
        Binding(get: { !model.showsJoin && model.entering != nil }, set: { if !$0 { model.engine.cancelEnter() } })
    }
}

/// The window in Finder's style: the meetings in a floating sidebar with you and the shown
/// workspaces at its foot, the open meeting beside it, its name in the toolbar and search at the
/// toolbar's end. A running call whose window is closed stays at the top of the sidebar.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        @Bindable var board = board
        let results = MeetingResults(visible: model.live + model.others, events: model.upcoming, query: board.query)
        NavigationSplitView {
            VStack(spacing: 0) {
                if let meeting = model.meeting, !model.showsCall {
                    SidebarCall(meeting: meeting)
                        .padding(.horizontal, 10)
                        .padding(.bottom, 4)
                }
                Sidebar(results: results)
                AccountButton()
                    .padding([.horizontal, .bottom], 8)
            }
            .navigationSplitViewColumnWidth(min: 250, ideal: 280, max: 380)
        } detail: {
            if model.selected != nil {
                RoomScreen()
            } else {
                Agenda(results: results)
                    .navigationTitle("Meet")
                    .navigationSubtitle(model.shownWorkspace.map(model.workspaceName) ?? (model.multipleWorkspaces ? L("All workspaces") : ""))
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.home.loading {
                    ProgressView().controlSize(.small)
                }
                Button { openWindow(id: "recordings") } label: {
                    Label(L("Recordings"), systemImage: "film")
                }
                .help(L("Recordings"))
                .disabled(model.workspaces.isEmpty)
                Button { model.showsJoin = true } label: {
                    Label(L("Join with a code"), systemImage: "keyboard")
                }
                .help(L("Join with a code"))
                .disabled(model.workspaces.isEmpty)
                Button { model.showsNew = true } label: {
                    Label(L("New meeting"), systemImage: "plus")
                }
                .help(L("New meeting"))
                .disabled(model.workspaces.isEmpty)
            }
        }
        .searchable(text: $board.query, placement: .toolbar, prompt: L("Search"))
        .onChange(of: board.query) {
            if let key = model.selected, !results.contains(key) { model.selected = nil }
        }
        .onChange(of: model.selected) { _, key in
            if let key, !results.contains(key) { board.query = "" }
            model.open(key)
        }
        .onChange(of: model.shownWorkspace) {
            if let open = model.room, model.shownWorkspace.map({ $0 != open.workspace }) ?? false { model.selected = nil }
        }
    }
}

/// Keep calendar occurrences distinct, but show their underlying room only once.
struct MeetingResults {
    let live: [MeetingRowView]
    let upcoming: [UpcomingView]
    let others: [MeetingRowView]
    let roomByOccurrence: [String: MeetingRowView]
    let searching: Bool

    init(visible: [MeetingRowView], events: [UpcomingView], query: String) {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        searching = !words.isEmpty
        let entry = words.isEmpty ? nil : meetingEntry(text: words)
        func matches(_ title: String, _ code: String?, _ link: String?) -> Bool {
            words.isEmpty || title.localizedStandardContains(words)
                || (entry != nil && (entry == code || entry == link)) || link == words
        }
        let matching = visible.filter { matches($0.title, $0.code, $0.link) }
        let keys = Set(matching.map(\.key))
        let rooms = Dictionary(uniqueKeysWithValues: visible.map { ($0.key, $0) })
        let now = Int64(Date.now.timeIntervalSince1970)
        upcoming = events.filter { item in
            if let key = item.meeting, rooms[key]?.live == true, item.start <= now, item.end > now, keys.contains(key) {
                return false
            }
            return matches(item.title, item.code, item.url) || item.meeting.map(keys.contains) == true
        }
        var scheduled = Set<String>()
        var linked = [String: MeetingRowView]()
        for item in upcoming {
            if let key = item.meeting, let room = rooms[key], !room.live, scheduled.insert(key).inserted {
                linked[item.key] = room
            }
        }
        roomByOccurrence = linked
        live = matching.filter(\.live)
        others = matching.filter { !$0.live && !scheduled.contains($0.key) }
    }

    func contains(_ key: String) -> Bool {
        live.contains { $0.key == key } || others.contains { $0.key == key } || upcoming.contains { $0.meeting == key }
    }
}

private struct Agenda: View {
    @Environment(AppModel.self) private var model
    let results: MeetingResults

    var body: some View {
        Form {
            Section {
                HStack {
                    Button(L("New meeting")) { model.showsNew = true }.buttonStyle(.borderedProminent)
                    Button(L("Schedule")) {
                        if let space = model.shownWorkspace ?? model.workspaces.first?.id {
                            model.planning = Planning(workspace: space)
                        }
                    }
                    Button(L("Join with a code")) { model.showsJoin = true }
                }
                .disabled(model.workspaces.isEmpty)
            }
            if !results.live.isEmpty {
                Section(L("Live now")) {
                    ForEach(results.live, id: \.key) { row in
                        MeetingRow(row: row)
                    }
                }
            }
            if !results.upcoming.isEmpty {
                Section(L("Coming up")) {
                    ForEach(results.upcoming.prefix(6), id: \.key) { event in
                        HStack {
                            UpcomingRow(item: event).buttonStyle(.plain)
                            if let key = event.meeting {
                                Button(model.joinLabel(key)) { model.join(key) }
                            }
                        }
                    }
                }
            }
            if results.searching && !results.others.isEmpty {
                Section(L("Your meetings")) {
                    ForEach(results.others, id: \.key) { row in
                        Button { model.selected = row.key } label: { MeetingRow(row: row) }.buttonStyle(.plain)
                    }
                }
            } else if results.live.isEmpty && results.upcoming.isEmpty {
                Text(results.searching ? L("No matching meetings") : L("Start a meeting or join one with its code."))
                    .foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

private struct Sidebar: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let results: MeetingResults

    var body: some View {
        @Bindable var model = model
        let live = results.live
        let upcoming = results.upcoming
        let others = results.others
        List(selection: $model.selected) {
            if !live.isEmpty {
                Section(L("Live now")) {
                    ForEach(live, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
            if !upcoming.isEmpty {
                Section(L("Coming up")) {
                    ForEach(upcoming, id: \.key) { item in
                        if let room = results.roomByOccurrence[item.key] {
                            MeetingRow(row: room, occurrence: item).tag(room.key)
                        } else {
                            UpcomingRow(item: item).buttonStyle(.plain)
                        }
                    }
                }
            }
            if !others.isEmpty {
                Section(L("Your meetings")) {
                    ForEach(others, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
        }
        .listStyle(.sidebar)
        .overlay {
            if live.isEmpty && upcoming.isEmpty && others.isEmpty {
                if !board.query.trimmingCharacters(in: .whitespaces).isEmpty {
                    ContentUnavailableView.search(text: board.query)
                } else if model.home.loading {
                    ProgressView()
                } else if let error = model.home.error {
                    ContentUnavailableView(L("Could not load the meetings."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ContentUnavailableView(L("No meetings yet"), systemImage: "video", description: Text(L("Start a meeting or join one with its code.")))
                }
            }
        }
    }
}

/// A running call whose window is closed, at the top of the sidebar: how long it runs, the
/// microphone and camera, bringing the window back and leaving.
private struct SidebarCall: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let meeting: MeetingView

    var body: some View {
        let live = meeting.phase == .live || meeting.phase == .reconnecting
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Circle()
                    .fill(live ? Color.green : Color.orange)
                    .frame(width: 8, height: 8)
                    .accessibilityHidden(true)
                Text(meeting.title).fontWeight(.semibold).lineLimit(1)
                Spacer(minLength: 4)
                if live, let since = board.inCallSince {
                    Text(since, style: .timer)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            if let capture = meeting.captureLabel {
                Label(capture, systemImage: meeting.recording == .on ? "record.circle" : "waveform")
                    .font(.caption.bold()).foregroundStyle(.red)
            }
            if !live {
                Text(callState(meeting)).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            HStack(spacing: 6) {
                if live {
                    small(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), on: meeting.microphone) {
                        model.engine.meetingMicrophone(on: !meeting.microphone)
                    }
                    small(meeting.camera ? "video.fill" : "video.slash.fill", meeting.camera ? L("Turn camera off") : L("Turn camera on"), on: meeting.camera) {
                        model.engine.meetingCamera(on: !meeting.camera)
                    }
                }
                Button { model.showsCall = true } label: {
                    Text(L("Show the call")).fontWeight(.medium).frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .accessibilityHint(L("Opens the call"))
                Button { model.engine.leaveMeeting() } label: {
                    Image(systemName: "phone.down.fill").frame(width: 22)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(.red)
                .help(L("Leave"))
                .accessibilityLabel(L("Leave"))
            }
            .controlSize(.regular)
        }
        .padding(10)
        .background(.background, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(meeting.title)
    }

    /// A microphone or camera button, red while it is off.
    private func small(_ symbol: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).frame(width: 18)
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .tint(on ? nil : .red)
        .help(label)
        .accessibilityLabel(label)
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 16) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
            Text(L("Welcome to Meet"))
                .font(.largeTitle.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The meetings of all your workspaces in one place."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let problem = model.account.problem {
                Text(problem).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text(L("Signing in …")).foregroundStyle(.secondary)
                }
                .frame(height: 40)
            } else {
                Button(L("Sign in with OpenBase.one")) { model.signIn() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .frame(height: 40)
            }
        }
        .padding(32)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Platform.background)
    }
}
