import SwiftUI

/// Where the call stands, in a line: under the title of the call bar and while waiting.
func callState(_ m: MeetingView) -> String {
    switch m.phase {
    case .prejoin: return L("Ready to join")
    case .joining, .connecting: return L("Connecting …")
    case .asking, .waiting: return L("Waiting for a host to let you in …")
    case .reconnecting: return L("Connection lost – connecting again …")
    case .declined: return m.ended ?? L("A host did not let you in.")
    case .ended: return m.ended ?? L("The meeting ended.")
    case .live: return L("In the call: %@", m.people.count.formatted())
    }
}

/// While a call runs and its screen is closed: a bar above the app with the meeting, the
/// microphone and leaving; a tap opens the call again.
struct CallBar: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        HStack(spacing: 10) {
            Button { model.showsCall = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "video.fill").foregroundStyle(.green)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(meeting.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(callState(meeting)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(L("Opens the call"))
            Button { model.engine.meetingMicrophone(on: !meeting.microphone) } label: {
                Image(systemName: meeting.microphone ? "mic.fill" : "mic.slash.fill")
                    .frame(width: 36, height: 36)
                    .background(meeting.microphone ? Color.secondary.opacity(0.18) : Color.red.opacity(0.9), in: Circle())
                    .foregroundStyle(meeting.microphone ? Color.primary : Color.white)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(meeting.microphone ? L("Mute") : L("Unmute"))
            Button { model.engine.leaveMeeting() } label: {
                Image(systemName: "phone.down.fill")
                    .frame(width: 36, height: 36)
                    .background(Color.red, in: Circle())
                    .foregroundStyle(.white)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("Leave"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
    }
}

/// Before going in: the person picks microphone and camera.
struct Prejoin: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView
    @State private var microphone = true
    @State private var camera = true

    var body: some View {
        VStack(spacing: 22) {
            Spacer()
            Image(systemName: "video.circle.fill").font(.system(size: 72)).foregroundStyle(.green)
            Text(meeting.title).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
            Text(meeting.workspace).foregroundStyle(.secondary)
            if !meeting.people.isEmpty {
                Text(L("In the call: %@", meeting.people.map(\.name).formatted(.list(type: .and))))
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            VStack(spacing: 0) {
                choice(L("Microphone"), "mic", $microphone)
                Divider()
                choice(L("Camera"), "video", $camera)
            }
            .background(Color.secondary.opacity(0.15), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            Spacer()
            Button {
                model.enterCall(microphone: microphone, camera: camera)
            } label: {
                Text(L("Join now")).font(.headline).frame(maxWidth: .infinity).frame(height: 50)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.roundedRectangle(radius: 14))
            .keyboardShortcut(.defaultAction)
            Button(L("Cancel")) { model.engine.leaveMeeting() }
                .keyboardShortcut(.cancelAction)
        }
        .padding(24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity)
    }

    /// The name at the start and the switch at the end, as the phone draws a toggle; the Mac
    /// would put the switch right after the name.
    private func choice(_ name: String, _ symbol: String, _ on: Binding<Bool>) -> some View {
        HStack {
            Label(name, systemImage: symbol)
            Spacer()
            Toggle(name, isOn: on).labelsHidden().toggleStyle(.switch)
        }
        .padding(14)
    }
}

/// Connecting, waiting to be let in, turned away or ended.
struct Waiting: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            switch meeting.phase {
            case .declined, .ended:
                Image(systemName: meeting.phase == .ended ? "checkmark.circle" : "hand.raised.slash").font(.system(size: 56)).foregroundStyle(.secondary)
            default:
                ProgressView().controlSize(.large)
            }
            Text(callState(meeting)).multilineTextAlignment(.center).foregroundStyle(.secondary)
            Spacer()
            if meeting.phase == .declined {
                Button(L("Ask again")) { model.engine.askMeetingAgain() }.buttonStyle(.borderedProminent)
            }
            Button(meeting.phase == .ended || meeting.phase == .declined ? L("Close") : L("Cancel")) { model.engine.leaveMeeting() }
                .buttonStyle(.bordered)
        }
        .padding(24)
        .frame(maxWidth: .infinity)
    }
}

/// Everyone in the call: a shared screen large on top, then a tile for each person. On the
/// phone the tiles stand upright and scroll; on the Mac they are as wide as a camera and fill the
/// window in as many columns as makes them largest.
struct Stage: View {
    let meeting: MeetingView

    #if os(iOS)
    private static let ratio: CGFloat = 0.75
    private static let strip = CGSize(width: 120, height: 150)
    #else
    private static let ratio: CGFloat = 16 / 9
    private static let strip = CGSize(width: 200, height: 112)
    #endif

    var body: some View {
        let sharing = meeting.people.first { $0.screen != nil }
        VStack(spacing: 8) {
            if let sharing, let screen = sharing.screen {
                VideoTile(key: screen, fill: false)
                    .frame(maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityLabel(L("%@ is sharing the screen", sharing.name))
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(meeting.people, id: \.identity) { Tile(person: $0).frame(width: Self.strip.width, height: Self.strip.height) }
                    }
                }
                .frame(height: Self.strip.height)
            } else {
                grid
            }
        }
        .padding(8)
    }

    #if os(iOS)
    private var grid: some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: meeting.people.count <= 1 ? 1 : 2)
        return ScrollView {
            LazyVGrid(columns: columns, spacing: 8) {
                ForEach(meeting.people, id: \.identity) { Tile(person: $0).aspectRatio(Self.ratio, contentMode: .fit) }
            }
        }
    }
    #else
    private var grid: some View {
        GeometryReader { box in
            let size = Self.tile(count: meeting.people.count, in: box.size)
            let columns = max(1, Int((box.size.width + 8) / (size.width + 8)))
            VStack(spacing: 8) {
                ForEach(Array(stride(from: 0, to: meeting.people.count, by: columns)), id: \.self) { first in
                    HStack(spacing: 8) {
                        ForEach(meeting.people[first..<min(first + columns, meeting.people.count)], id: \.identity) {
                            Tile(person: $0).frame(width: size.width, height: size.height)
                        }
                    }
                }
            }
            .frame(width: box.size.width, height: box.size.height)
        }
    }

    /// The largest tile of the camera's shape with which everyone fits.
    private static func tile(count: Int, in box: CGSize) -> CGSize {
        let count = max(1, count)
        var best = CGSize.zero
        for columns in 1...count {
            let rows = (count + columns - 1) / columns
            let width = min((box.width - CGFloat(columns - 1) * 8) / CGFloat(columns), ((box.height - CGFloat(rows - 1) * 8) / CGFloat(rows)) * ratio)
            if width > best.width { best = CGSize(width: max(0, width), height: max(0, width / ratio)) }
        }
        return best
    }
    #endif
}

/// Someone in the call: their camera or their initials, their name, a muted mark and a raised
/// hand; a ring while they speak.
struct Tile: View {
    let person: MeetingPersonView

    var body: some View {
        ZStack {
            if let camera = person.camera {
                VideoTile(key: camera)
            } else {
                Color(rgb: person.color).opacity(0.35)
                Text(person.initials)
                    .font(.title.weight(.semibold))
                    .frame(width: 72, height: 72)
                    .background(Color(rgb: person.color), in: Circle())
                    .foregroundStyle(.white)
            }
        }
        .overlay(alignment: .bottomLeading) {
            HStack(spacing: 4) {
                if !person.microphone { Image(systemName: "mic.slash.fill").foregroundStyle(.red) }
                Text(person.own ? L("%@ (you)", person.name) : person.name).lineLimit(1)
            }
            .font(.caption)
            .foregroundStyle(.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(.black.opacity(0.55), in: Capsule())
            .padding(6)
        }
        .overlay(alignment: .topTrailing) {
            if person.hand {
                Image(systemName: "hand.raised.fill").foregroundStyle(.yellow).padding(8)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.green, lineWidth: person.speaking ? 3 : 0))
        .accessibilityElement(children: .combine)
        .accessibilityValue(person.hand ? L("Hand raised") : person.speaking ? L("Speaking") : person.microphone ? "" : L("Muted"))
    }
}

/// Reactions float up for a moment.
struct Reactions: View {
    let reactions: [MeetingReactionView]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(reactions, id: \.id) { reaction in
                HStack(spacing: 6) {
                    Text(reaction.emoji).font(.title)
                    Text(reaction.name).font(.caption).foregroundStyle(.secondary)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .padding(.leading, 16)
        .padding(.bottom, 96)
        .animation(.snappy, value: reactions.map(\.id))
        .allowsHitTesting(false)
    }
}

/// Who is in the call and who waits in the lobby; moderators let guests in, mute and remove.
struct PeopleList: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        List {
            if !meeting.lobby.isEmpty {
                Section(L("Waiting to come in")) {
                    ForEach(meeting.lobby, id: \.id) { guest in
                        HStack {
                            Text(guest.name)
                            Spacer()
                            if meeting.moderator {
                                Button(L("Decline")) { model.engine.meetingAdmit(guest: guest.id, admit: false) }.buttonStyle(.bordered)
                                Button(L("Let in")) { model.engine.meetingAdmit(guest: guest.id, admit: true) }.buttonStyle(.borderedProminent)
                            }
                        }
                    }
                }
            }
            Section(L("In the call: %@", meeting.people.count.formatted())) {
                ForEach(meeting.people, id: \.identity) { person in
                    HStack(spacing: 10) {
                        Text(person.initials)
                            .font(.caption.weight(.semibold))
                            .frame(width: 32, height: 32)
                            .background(Color(rgb: person.color), in: Circle())
                            .foregroundStyle(.white)
                        VStack(alignment: .leading) {
                            Text(person.own ? L("%@ (you)", person.name) : person.name)
                            if person.kind == .guest { Text(L("Guest")).font(.caption).foregroundStyle(.secondary) }
                            if person.kind == .phone { Text(L("By phone")).font(.caption).foregroundStyle(.secondary) }
                        }
                        Spacer()
                        if person.hand { Image(systemName: "hand.raised.fill").foregroundStyle(.yellow) }
                        Image(systemName: person.microphone ? "mic" : "mic.slash").foregroundStyle(.secondary)
                    }
                    .swipeActions {
                        if meeting.moderator && !person.own {
                            Button(L("Remove"), role: .destructive) { model.engine.meetingRemove(identity: person.identity) }
                            if person.microphone {
                                Button(L("Mute")) { model.engine.meetingMute(identity: person.identity, source: "microphone") }.tint(.orange)
                            }
                        }
                    }
                    .contextMenu {
                        if meeting.moderator && !person.own {
                            if person.microphone {
                                Button(L("Mute")) { model.engine.meetingMute(identity: person.identity, source: "microphone") }
                            }
                            Button(L("Remove"), role: .destructive) { model.engine.meetingRemove(identity: person.identity) }
                        }
                    }
                }
            }
            Section(L("Invite")) {
                if let link = meeting.link, let url = URL(string: link) {
                    ShareLink(item: url) { Label(L("Share the meeting link"), systemImage: "link") }
                }
                if let link = meeting.guestLink, let url = URL(string: link) {
                    ShareLink(item: url) { Label(L("Share the guest link"), systemImage: "person.badge.plus") }
                } else if meeting.moderator {
                    Button { model.engine.meetingInvite() } label: { Label(L("Create a guest link"), systemImage: "person.badge.plus") }
                }
                if let dialIn = meeting.dialIn {
                    DialInRows(dialIn: dialIn)
                }
            }
        }
    }
}

/// The chat of the call. While it shows, what comes in counts as read.
struct ChatPanel: View {
    @Environment(AppModel.self) private var model
    @State private var text = ""

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { reader in
                List(model.meeting?.chat ?? [], id: \.id) { line in
                    VStack(alignment: line.own ? .trailing : .leading, spacing: 2) {
                        Text(L("%1$@, %2$@", line.own ? L("You") : line.name, line.time)).font(.caption).foregroundStyle(.secondary)
                        Text(line.text).textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: line.own ? .trailing : .leading)
                    .id(line.id)
                    .listRowSeparator(.hidden)
                }
                .listStyle(.plain)
                .overlay {
                    if model.meeting?.chat.isEmpty ?? true {
                        #if os(macOS)
                        // The Mac draws this view's title as large as a window's; the panel is narrow.
                        VStack(spacing: 8) {
                            Image(systemName: "bubble.left.and.bubble.right").font(.title)
                            Text(L("No messages yet")).font(.headline)
                        }
                        .foregroundStyle(.secondary)
                        #else
                        ContentUnavailableView(L("No messages yet"), systemImage: "bubble.left.and.bubble.right")
                        #endif
                    }
                }
                .onChange(of: model.meeting?.chat.last?.id) { _, last in
                    if let last { withAnimation { reader.scrollTo(last, anchor: .bottom) } }
                }
            }
            HStack {
                TextField(L("Message"), text: $text, axis: .vertical)
                    .textFieldStyle(.roundedBorder)
                    .lineLimit(1...4)
                    .onSubmit(send)
                Button(action: send) {
                    Image(systemName: "paperplane.fill")
                }
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel(L("Send"))
            }
            .padding(10)
            .background(.bar)
        }
        .onAppear { model.engine.meetingChatOpen(open: true) }
        .onDisappear { model.engine.meetingChatOpen(open: false) }
    }

    private func send() {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty else { return }
        model.engine.meetingChat(text: message)
        text = ""
    }
}
